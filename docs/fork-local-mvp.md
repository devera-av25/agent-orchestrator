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

## Feature 2: persistent project teams

On the feature branch only, open a registered local Git project (not Scratch or a remote/Cloud project), then open **Project Settings > General > AI team**. Add an identity, give it a unique name, role and optional instructions, model ID and reasoning effort, and save. Empty model/effort use native Codex defaults. A team is the roster on that project; there is no duplicate global team database. Each member has a stable UUID. Rename or archive instead of deleting: old sessions retain their association and their note, and archived identities cannot start new tasks until restored. Up to 32 identities including archives are supported per project.

The roster uses existing SQLite project configuration, with a revision check on writes. Legacy configuration writes that omit the roster keep it. A launch is an explicit user action from the roster's task brief, not background delegation. It uses native Codex Chat, Accept Edits (workspace-write/on-request), a separate native worktree, the member's selected model and effort, and its name/role/instructions in the normal worker system prompt. The fork does not generate a task title using a separate provider request. No agent grants or LAN team launch/config mutations are added.

A local owner-only assignment file associates the session with the member UUID; it lives under the same AO data directory as the memory notes. Back up AO data together with SQLite; assignments and notes are local and are not carried by Cloud/session export or fork/move. No new SQL migration or dependency is required. In a session launched for a team member, **Files > Agent memory** opens that member's persistent note. It is the same note across its separate sessions; Shared memory and Session memory retain their existing meanings. An unassigned session cannot open a member note. The desktop currently displays the Agent memory action for local sessions even when unassigned; the daemon rejects such requests without creating a note.

Notes are user-readable/writable through the existing native file editor, not automatically injected into the model or exposed to arbitrary agent-token callers. Roles are user-authored standing instructions, not a replacement for the native sandbox. Keep credentials and sensitive information out of notes and prompts. The primary local HTTP listener remains unauthenticated as in upstream. The user must check the selected native account and its configuration before any live launch; the feature does not enforce a subscription spending cap at the provider.

### Consolidated live acceptance (defer to communication milestone)

Do not launch a real provider turn during the team-only offline assessment. Verify roster persistence through a desktop/daemon restart, create/rename/archive/restore two fixture identities, confirm ordinary project setting changes preserve the roster, and confirm the existing Shared/Session memory behavior. Use tests for the binding and same-member note isolation; do not manually promote SQLite seed rows or introduce live credentials just to verify this slice.

With the next communication milestone (DM/group channel/mentions), perform one consolidated macOS run from the pinned feature SHA in the isolated fixture project, in normal permitted Terminal/Electron context:

1. Confirm exact branch SHA, native Codex subscription login and official endpoint; no Claude subscription, no API key, no paid fallback, no unofficial endpoint override. Scope any test-environment overrides to the subprocess. Do not copy secrets or modify global settings. Confirm the macOS sandbox preflight passes and the native Codex account supports the chosen model. If this cannot be confirmed, stop before a provider turn.
2. Confirm the exact live-turn allowance with the user: subscription only, $0 API spending; one initial fixture turn, up to two follow-ups total, and at most one optional interrupt turn (only if explicitly approved). No title generation/background agent turns.
3. Create Engineer and Reviewer, using separate stable roster IDs. Start one native Codex Chat task as Engineer with a disposable, non-sensitive read-only fixture instruction; record native account alias, actual model/effort, role response, sandbox/approval mode, session ID, worktree and usage. Never use default/bypass/auto permissions for this test.
4. Save a harmless agent note through the Files panel, restart and verify it persists along with project shared and session memory. Validate same-member root reuse and different-member rejection using offline tests; if live second-session coverage requires a second initial turn, obtain separate approval instead of exceeding the allowance.
5. When messaging is wired, route one direct message and one explicit @mention to the selected running session; confirm exactly-once delivery and no unintended agent fan-out. Count each actual provider turn against the allowance. Check native token usage and cost estimates if available, keeping subscription usage and estimated API-equivalent cost distinct.
6. Record actual results, any failures and the remaining gates. No release/production claim based on offline tests or a blocked run.
