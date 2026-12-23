---
name: rebase-openclaw
description: Rebase grynn-fixes onto upstream/main, rebuild, and restart this host's OpenClaw using its existing oc-release owner.
---

# Rebase OpenClaw

Plan requests inspect only. An execution request covers rebase, build, restart and recovery; no repeated approval. Keep output brief; read scoped guides only for affected work.

Owner: `~/bin/oc-release`; source: `/home/vishal/src/openclaw`; releases: `~/.local/opt/openclaw/releases`; service: user `openclaw-gateway.service`. Read the small owner script if changed. Do not substitute the older `openclaw-release`.

1. Inspect `git status -sb`, `git worktree list`, `~/bin/oc-release status` and service ExecStart. Preserve unrelated files/worktrees. Save requested instruction edits before rebasing; never auto-stash. Record old SHA, merge-base, current and rollback IDs. Follow the root AGENTS.md snapshot policy: no additional backup copies, archives, or backup worktrees. Fetch `upstream`; pin `upstream/main` SHA; inspect `git log upstream/main..grynn-fixes` and `git cherry upstream/main grynn-fixes`.
2. On clean tracked `grynn-fixes`, retain the recorded old commit SHA (optionally tag it), then `git rebase <pinned-upstream-SHA>`. Resolve by intended behavior, not blanket ours/theirs. Drop patches only with upstream equivalence evidence, or when listed under Parked patches below. Use `git range-diff <old-base>..<old-SHA> <target>..grynn-fixes` to account for every patch. If blocked, preserve evidence and `git rebase --abort`; deployment stays untouched.
3. Run `~/bin/oc-release build <rebased-SHA>`. It installs frozen dependencies in a detached release worktree and runs `pnpm build` (includes UI). Record the emitted release ID. Run affected patch tests and required scoped checks there; verify `dist/build-info.json` matches the SHA. Build failure leaves current running. Never rebuild current in place.
4. Once checks pass, check whether native state migration is pending; account for its 30-minute Doctor budget before using the owner's 180-second startup watchdog. Run `~/bin/oc-release activate <release-id>`: it saves rollback, atomically switches current, restarts systemd and health-checks, automatically rolling back on failed health. Preserve the service's `KillMode=mixed` graceful stop. Do not cancel sessions or clear queues.
5. Check `~/bin/oc-release status`, new PID, serving release identity, authenticated Gateway health, configured channels and UI ingress. A 200 from `/healthz` alone proves liveness. Inspect sanitized startup errors. If post-activation checks fail, use `~/bin/oc-release rollback`; verify recovery and report failure. Reuse the existing prior release for rollback; do not copy it. Do not prune shared caches or unrelated worktrees.
6. Update root `AGENTS.md` with concise new user instructions/evidenced lessons, citing date and commit or incident. Keep procedures here, deduplicate, and stay below its 20,000-character cap. Report old → new SHA, validation and any blocker.

## Verified lessons

- 2026-11-22 inspection at `eab598e8a21`: service `release.conf` selects `oc-release`; the older `openclaw-release activate` does not restart. `oc-release update` also prunes releases/shared pnpm caches and waits for log silence; use explicit build/activate steps above.
- Same inspection: systemd description says v2026.7.2 while deployed build metadata says 2026.11.3. Use build metadata plus running-process evidence, not the description or source HEAD.
- Reflog confirms prior rebases, but supplies no conflict-resolution rationale. Preserve verified lessons from future runs; do not invent historical ones.

- 2026-11-22 rebase onto `390b9942b0b`: rerere resolved memory edits away after upstream `91e9b93bceb` moved the owner to `agent-tools.memory-flush.ts`; port the three CR/CRLF separator checks there. Upstream `b90c5739fa5` removed the broad catalog test file; retain only local native-readiness cases, not the deleted suite.
- Same rebase: upstream `52934fb347d` made catalog refresh nonblocking; test the cached response before the settled diagnostic. Freeze source during compiled-worker tests: concurrent edits invalidate their prepared inputs.
- 2026-11-22 activation of `2b9bd0fbafc`: remove retired `plugins.entries.codex.config.appServer.loopDetectionPreToolUseRelay` through the config owner (upstream `3a3eed8695e`), then validate. Native state migration exceeded the deployer's 180-second health window; stopped only that watcher to preserve migration, then continued manual health verification. Native transactional state copies are owner-managed; do not create extra backups or delete its in-progress copies.
- The same migration's one-row `plugin_state_entries` conservation warning matched Doctor's recorded removal of one orphaned Codex binding in `logs/state-upgrade-2026.11.6.log`; inspect that log before treating a row-count warning as unexplained data loss. Leave owner-pinned recovery generations intact.
- 2026-12-24 rebase of the squashed 8-commit stack onto `b1c90ef11fd`: upstream rewrote `doctor/checks.md`, `config-agents/models.md` and `control-ui/panels.md` in a shorter style, so write our doc lines again in that style. In `view-status.tsx` keep upstream `providerSignInRejected` (`bfca0c11428`) and our native-route helpers. Run `pnpm tsgo:test:src` too: it found test calls that the live build had missed.

- 2026-12-24 (`b1c90ef11fd`, then `e2f1725a351`): run every install, build, type check and test through `~/.local/state/openclaw-loop/heavy.sh`; overlapping jobs ran the host out of memory. Activation took 27 seconds with no migration. After a restart the memory indexer stays idle until the first memory search, so start one before measuring it.

## Parked patches

Drop these from `grynn-fixes` on the next rebase and do not port them. Each lives alone on its `parked/*` branch with the reason in its commit message.

- `visible-dsml-filtering` (`c2b725c64a4`, leaked DSML envelopes in visible text): owner parked 2026-12-05 on `parked/visible-dsml-filtering`, not worth constant rebasing.
- `terminal-paging` (`a6b6589a807`, bounded terminal output paging): owner dropped 2026-12-24, last used 2026-10-19. On `parked/terminal-paging`.
- Bootstrap marker in long sessions (`490eecf2f1f`, PR #198049): owner closed it 2026-12-24; upstream #224200 keeps instructions in the system prompt on every turn.
