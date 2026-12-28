# Local fork MVP

## Branches and operating limits

- `baseline/upstream-pinned`: exact original upstream commit `fcf980be2df0217d4c46dd433377eefaef383d8d`. Use only for provider-free baseline comparison; its Codex permission defaults are not approved for live agents.
- `archive/phase2-security`: complete original hardening at `38f2319f218f6a897f80c5fc35fe737543a1ec2c`. Existing Phase 2 branches stay intact.
- `feature/local-teams-memory`: feature candidate based on the original revision, with previously implemented native permission, review, Git trust, listener/socket, estimated cost and compatible dependency/test fixes. Keep the original Forge major and packaging configuration for comparison. The archived packaging changes are not silently discarded or treated as verified.
- Do not use existing AO data or real projects during evaluation. Local-only, no LAN or tunnel, no Claude, no API fallback, no unrestricted agent permission, no changes to macOS security policy. The primary loopback HTTP listener is unauthenticated by upstream design; this is not a multi-user security boundary. Before a live Codex smoke require explicit approval and verify workspace-write/on-request, no hook trust bypass and subscription-only usage.

## Baseline first

Use two separate clean worktrees at the exact branch commits. Install with the upstream documented toolchains and locked dependencies (`docs/development.md`). Inspect the desktop startup command before running. Keep a separate owner-only HOME, AO_DATA_DIR and AO_RUN_FILE for each trial, with no provider credentials. Run normal user Terminal only where allowed. Verify local daemon health and readiness, add a disposable Git project, restart and verify persistence, and open the desktop using the documented isolated dev procedure. Compare identical focused tests when a failure appears. The original default permission mode is not safe for live test turns; the baseline is offline only. No signing beyond explicitly approved disposable ad-hoc build artifacts; no release or global installation.

## Feature 1: local memory notes (initial slice)

AO already has a file-path resolver and fingerprint-checked memory editor for native Claude memory. The fork extends that same boundary to explicitly provisioned AO-local notes; it does not require Claude, a separate vector database, a new service, or a new API schema.

For a local project session with a published workspace, open the desktop Files panel and click **Shared memory** or **Session memory**. The first click creates an empty private note when needed; subsequent clicks open the existing note without replacing it. The native file editor saves against its existing fingerprint. The creation operation is unavailable to LAN callers and unlisted in the agent grant catalog.

For manual fixture provisioning only, use the existing project's exact ID and the existing session's exact ID. From your normal permitted Terminal, set these variables to the fixture values, not real credentials:

```sh
: "${PROJECT_ID:?set the exact AO project id}"
: "${SESSION_ID:?set the exact AO session id}"
: "${AO_DATA_DIR:?set the isolated AO data directory}"
project_key=$(printf '%s' "$PROJECT_ID" | shasum -a 256 | cut -d ' ' -f 1)
session_key=$(printf '%s' "$SESSION_ID" | shasum -a 256 | cut -d ' ' -f 1)
base="$AO_DATA_DIR/local-memory/projects/$project_key"
umask 077
mkdir -p "$base/shared" "$base/sessions/$session_key"
test -e "$base/shared/MEMORY.md" || printf '# Shared project notes\n' > "$base/shared/MEMORY.md"
test -e "$base/sessions/$session_key/MEMORY.md" || printf '# Individual session notes\n' > "$base/sessions/$session_key/MEMORY.md"
printf '%s\n' "$base/shared/MEMORY.md" "$base/sessions/$session_key/MEMORY.md"
```

Use only a fresh owner-controlled AO data directory with no symlinked descendants. This setup is explicit and does not overwrite existing notes. The existing resolve-path and memory-file endpoints can open and edit the files using their resolved root IDs, returning stale-write conflicts with the existing fingerprint machinery. A second session in the project can resolve shared notes but cannot resolve the first session's private root through this API. Another project cannot resolve either root. Data persists independently of the worktree or provider thread. Use the user's approved excerpts as chat context; do not inject arbitrary notes as trusted system instructions or authorize agents to access paths outside their sandbox.

This slice has explicit open/create actions but no full memory browser, background extraction, cross-session stable team-persona identity or automatic retrieval. Scope is per AO session, not yet per durable team member. The primary local API and same-user filesystem are not security boundaries against a malicious local process. Do not store credentials or sensitive data.

## Incremental feature order

1. Local memory: verify the above slice, add a full note list and a stable durable member identity, then bounded opt-in retrieval and update with provenance.
2. Teams: reuse AO project/session configuration, native role prompts, worker spawn and permissions; persist named team members and their model/effort. Keep worktree isolation.
3. Communication: extend existing bot-mention routing, conversation/message storage and native send/queue. Add channels, DMs and explicit mention routing; no implicit broadcast to every agent, duplicate delivery or unbounded loops.
4. Token monitoring: reuse existing usage ingestion, pricing estimates, account pressure, conversation compaction and native usage events; expose cache/input/output and subscription limits distinctly from estimated API pricing.
5. Cost-aware routing: choose among approved native models and effort levels, use measured cost/quality and quota constraints, require confirmation for escalation, never automatically switch to a paid API. Prefer native compaction before introducing summarizers; preserve references and decision provenance.
6. Use the working application on a disposable development project, then resolve observed regressions and remaining release/security issues. Do not treat an offline or environment-blocked gate as a pass.
