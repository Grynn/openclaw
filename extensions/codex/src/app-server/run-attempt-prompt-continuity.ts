import type { AgentMessage } from "openclaw/plugin-sdk/agent-core";
import { isSilentReplyText } from "openclaw/plugin-sdk/reply-runtime";
import { asOptionalRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import {
  isCodexDurableCustomMessage,
  renderMessageBody,
  truncateText,
} from "./context-engine-projection.js";
import type { CodexAppServerThreadBinding } from "./session-binding.js";
import { readMirrorIdentity } from "./upstream-prompt-provenance.js";

export function resolveCodexPromptContinuity(params: {
  initialNativeThreadId?: string;
  nativeThreadAction?: "started" | "resumed" | "forked";
  currentNativeThreadId?: string;
  historyIncluded: boolean;
}) {
  const resumed = params.nativeThreadAction
    ? params.nativeThreadAction !== "started"
    : Boolean(params.currentNativeThreadId);
  return {
    state: resumed ? "resumed" : params.initialNativeThreadId ? "invalidated" : "fresh",
    history: params.historyIncluded ? "included" : "none",
  } as const;
}

export function hasCodexContinuity(messages: readonly AgentMessage[], freshThread: boolean) {
  return messages.some(
    (message) =>
      message.role === "user" ||
      isCodexDurableCustomMessage(message) ||
      (freshThread &&
        (message.role === "compactionSummary" ||
          message.role === "branchSummary" ||
          (message.role === "assistant" &&
            message.content.some((part) => part.type === "text" && part.text.trim())))),
  );
}

export function selectFreshHistory(messages: readonly AgentMessage[]): AgentMessage[] {
  const history: AgentMessage[] = [];
  const outputs = new Map<string, number>();
  for (let index = messages.length - 1; index >= 0; index--) {
    const reply = messages[index]!;
    const result = compactSilentExecSuccess(messages[index - 1], reply, index, outputs);
    if (result) {
      history.push(result);
      index--;
    } else {
      history.push(reply);
    }
  }
  return history.toReversed();
}

function compactSilentExecSuccess(
  notice: AgentMessage | undefined,
  reply: AgentMessage,
  number: number,
  outputs: Map<string, number>,
) {
  if (
    notice?.role !== "user" ||
    typeof notice.content !== "string" ||
    reply.role !== "assistant" ||
    reply.stopReason !== "stop" ||
    reply.content.length !== 1 ||
    reply.content[0]?.type !== "text" ||
    !isSilentReplyText(reply.content[0].text) ||
    "openclawDisplayContent" in reply
  ) {
    return undefined;
  }
  const provenance = asOptionalRecord("provenance" in notice ? notice.provenance : undefined);
  const promptId = readMirrorIdentity(notice);
  if (
    provenance?.kind !== "internal_system" ||
    provenance.sourceTool !== "exec" ||
    asOptionalRecord(Reflect.get(notice, "__openclaw"))?.media ||
    asOptionalRecord(Reflect.get(reply, "__openclaw"))?.media ||
    !promptId?.endsWith(":prompt") ||
    readMirrorIdentity(reply) !== `${promptId.slice(0, -":prompt".length)}:assistant` ||
    /\nExec (?:completed|failed) \(/u.test(notice.content)
  ) {
    return undefined;
  }
  const match = /^Exec completed \(([^,()\n]+, code 0(?:, [^()\n]+)?)\)/u.exec(notice.content);
  if (!match) {
    return undefined;
  }
  let output = notice.content.slice(match[0].length);
  const later = outputs.get(output);
  if (later === undefined) {
    outputs.set(output, number);
  } else {
    const reference = `: same output as #${later}`;
    if (reference.length < output.length) {
      output = reference;
    }
  }
  return {
    ...notice,
    content: `Silent exec #${number} (${match[1]})${output}`,
  };
}

const MAX_LATE_ROWS_CHARS = 32_000;
export const MIN_SHORTENED_ROW_CHARS = 200;

export function readRowKey(message: AgentMessage | undefined) {
  return message && "idempotencyKey" in message && typeof message.idempotencyKey === "string"
    ? message.idempotencyKey
    : undefined;
}

export function isCodexToolWork(row: AgentMessage) {
  return (
    row.role === "toolResult" ||
    (row.role === "assistant" && row.content.some(({ type }) => type === "toolCall"))
  );
}

export function shortenCodexRows(rows: AgentMessage[], maxChars: number): AgentMessage[] {
  return rows.map((row) => {
    if (isCodexToolWork(row) || (row.role !== "user" && row.role !== "assistant")) {
      return row;
    }
    const text = renderMessageBody(row, { maxTextPartChars: Infinity, toolPayloadMode: "elide" });
    return text.length > maxChars
      ? { ...row, content: [{ type: "text", text: truncateText(text, maxChars) }] }
      : row;
  });
}

/** Messages people saved while the last successful native turn ran; its end time hides them. */
export function selectLateCodexRows(
  messages: readonly AgentMessage[],
  binding: Pick<CodexAppServerThreadBinding, "threadId" | "historyCoveredThrough" | "lateRows">,
): AgentMessage[] {
  const { lateRows } = binding;
  const cutoff = Date.parse(binding.historyCoveredThrough ?? "");
  if (lateRows?.threadId !== binding.threadId || !Number.isFinite(cutoff)) {
    return [];
  }
  const start = messages.findIndex((message) => readRowKey(message) === lateRows.after) + 1;
  const rows = messages
    .slice(start)
    .filter(
      (message) =>
        message.role === "user" &&
        message.timestamp <= cutoff &&
        !readMirrorIdentity(message) &&
        !asOptionalRecord(Reflect.get(message, "__openclaw"))?.steerTargetRunId,
    );
  return shortenCodexRows(
    rows,
    Math.max(MIN_SHORTENED_ROW_CHARS, Math.floor(MAX_LATE_ROWS_CHARS / rows.length)),
  );
}

export function selectCodexStaleBindingDelta(
  messages: readonly AgentMessage[],
  binding: { threadId: string; historyCoveredThrough?: string },
  /** Whether the caller renders tool payloads; elided results would only take budget. */
  options: { toolResults: boolean },
) {
  const cutoff = Date.parse(binding.historyCoveredThrough ?? "");
  const nativeThreadPrefix = `codex-app-server:${binding.threadId}:`;
  // A missed tool call arrives with its result, even one recorded after later calls. Each result
  // is taken once, so a covered call reusing a consumed id keeps its result out.
  const pendingCallIds = new Set<string>();
  return messages.filter((message) => {
    if (message.role === "toolResult") {
      return options.toolResults && pendingCallIds.delete(message.toolCallId);
    }
    if (
      message.role !== "user" &&
      message.role !== "assistant" &&
      !isCodexDurableCustomMessage(message)
    ) {
      return false;
    }
    const mirrorIdentity = readMirrorIdentity(message);
    const timestamp =
      typeof message.timestamp === "number"
        ? message.timestamp
        : typeof message.timestamp === "string"
          ? Date.parse(message.timestamp)
          : Number.NaN;
    const missed =
      !(
        "idempotencyKey" in message &&
        typeof message.idempotencyKey === "string" &&
        message.idempotencyKey.startsWith(nativeThreadPrefix)
      ) &&
      !mirrorIdentity?.startsWith(nativeThreadPrefix) &&
      Number.isFinite(timestamp) &&
      timestamp > (Number.isFinite(cutoff) ? cutoff : 0);
    if (missed && message.role === "assistant") {
      for (const part of message.content) {
        if (part.type === "toolCall") {
          pendingCallIds.add(part.id);
        }
      }
    }
    return missed;
  });
}
