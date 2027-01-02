# Local team conversations (milestone 3)

This fork reuses AO's native SQLite session and conversation store, native Codex Chat, model catalog, Accept Edits and project team roster. Project Settings → AI team is the dedicated entry point. Set name, role, model/effort (or Codex defaults), instructions, then Save identity. Start a Codex task for each identity you want to converse with. The built-in Worker/Orchestrator/Reviewer settings are separate. Named identities are not automatically created or assigned from those settings.

Group chat displays the most recent 100 messages per recent team conversation (up to 32). Choose one explicit @agent conversation and send; its reply appears in this view. Direct messages display tagged direct messages and replies for the selected conversation. Open native chat for complete native history, tools, status and usage. Forward to agent copies a bounded reply excerpt into the editable composer; select a recipient and send explicitly. No automatic agent-to-agent loop or broadcast. Archive preserves identity/history but prevents new team sends. Sessions must be active native Codex Chat, ready, Accept Edits, and Fast mode off. A busy or failed chat is not woken by this UI. Native conversation histories are not independent group-channel transcripts; undo and branching in native Chat can change the projection.

## Persistent macOS profile

From your normal Terminal (no temporary HOME), quit the old dev app and stop its foreground launch using Ctrl+C. From your fork checkout:

```bash
git switch feature/local-teams-memory
git pull --ff-only origin feature/local-teams-memory
cd frontend
npm run dev:warm
cd ..
./scripts/run-fork-local.sh
```

The launcher keeps the same paths every time under `~/.ao/dev/fork-local`: data (projects, SQLite conversations, worktrees and local memory), electron (desktop profile), running.json (daemon discovery), port 3579. Do not delete that directory or create a new temporary HOME between runs. Quit the app normally before restarting. Use your real project directory (e.g. autoshorts); no fixture repo required. It does not uninstall or overwrite AO's normal profile. It unsets common provider API-key and endpoint variables for this launch only; still confirm the native Codex account has your approved ChatGPT login, no API billing, and no unapproved alternate provider configured.

## Previous temporary profile

Do not delete the old temporary profile before backing it up. The launcher starts a separate profile, not an in-place migration. Old SQLite records, Git worktrees and native provider sessions may contain absolute paths; copying the database alone to the new profile can break them. With the old app/daemon stopped, preserve the whole previous root (including hidden files) in an owner-only archive, e.g. on macOS:

```bash
old=/private/tmp/ao-milestone2.WweM6Tgq
archive="$HOME/.ao/dev/fork-local-archive-$(date +%Y%m%d-%H%M%S)"
if [ -d "$old" ]; then
  (umask 077; mkdir -p "$archive"; chmod 700 "$archive"; ditto "$old" "$archive")
fi
```

This preserves evidence/data, not a tested import. Do not share this archive; it can contain sensitive conversation and local configuration data. Register the same real project in the new profile, create identities there, and retain the archive for a future path-aware migration. Do not rename existing worktrees or rewrite databases blindly.

## Acceptance (local Codex only)

1. Verify native Codex account and subscription, no API spend authorized. Add/open an existing personal project. Use read-only prompts first.
2. Open Project Settings → AI team. Confirm two identities, native model/effort picker and save. Verify the native model catalog; defaults are allowed.
3. Start one read-only task per identity, only if the local subscription usage is approved. In each native Chat, verify role/instructions, permissions and Fast mode off.
4. In group chat select one @agent; ask for a one-sentence read-only response. Verify one native turn only and response attribution. Select another identity to forward the reply only if desired. Verify no unsolicited turn.
5. Select Direct messages; send one read-only follow-up and verify it is not in group view. Open native chat to inspect the stored message and provider usage.
6. Quit/relaunch using the same launcher; verify both identities, group/DM history and shared/individual memory notes remain. No API key, global settings, release packaging, or git pushes from test prompts.
7. If an agent is busy, archived or changed to a different permission mode, sending from team view must be blocked. A rejected message must not start the provider; retry unchanged after lost response to recover native idempotent receipt.

## Milestone 4: bounded team collaboration

From the existing project team chat, select three distinct, idle, bound native Codex Chat sessions (Architect, Developer, QA). Leave **Allow implementation** unchecked for the first test; type a small read-only planning goal and start. The daemon sends at most three sequential workflow turns, sharing only the bounded previous response. The first two must end with a standalone `TEAM_HANDOFF_READY` marker to advance. The read-only stages request Codex's read-only sandbox with no shell network access. Implementation is opt-in and limited to the Developer's own worktree; QA reviews the reported local commit independently. Nothing automatically merges or pushes. Completion is not a release approval.

The workflow journal is stored under the same persistent local data directory. Stop prevents further handoffs; it does not interrupt a running native turn. A daemon restart marks unfinished runs interrupted, with no automatic replay. Review native chat history before starting another run.

Use the existing AO native MCP `report` tool, not a shell `ao report` command from inside the Codex sandbox. The workflow follows persisted native turn completion even if a progress report is unavailable. The new read-only MCP `team_knowledge` tool exposes the project roster, caller identity and bounded shared/own-agent/own-session memory notes. It is not an external semantic code graph, and does not expose other agents' private notes. Existing native sessions may need to reconnect/relaunch to discover refreshed MCP tool definitions. Do not disable sandboxing or change global configuration to make reports work.

On macOS, quit AO normally, then from the existing checkout:

```bash
cd ~/personal-workspace/ao-local-mvp
git switch feature/local-teams-memory
git pull --ff-only origin feature/local-teams-memory
./scripts/run-fork-local.sh
```

Open the existing real project and use the existing three identities; retain the data directory. Confirm subscription-only Codex and no paid API calls. Start with a task such as "Plan and review safer export folder naming. Do not modify project files." Verify exactly one native response per role, handoff attribution, read-only native policy, and persisted workflow result after a normal restart. Check `report` and `team_knowledge` using the native MCP tool list. Do not send another workflow just to repeat already successful turns.

## Milestone 4.1: knowledge diagnostics and clean launch

Before pulling, use the macOS menu-bar item **Quit Orchestrator Completely** (ordinary Quit intentionally leaves the tray running). The fork launcher checks the persistent desktop run marker and both loopback listeners on port 3579 before building. If a conflict is reported, wait for complete shutdown; it never kills a process, clears a lock, or deletes data. A stale marker with a dead PID is allowed. A reused live PID is conservatively refused, so inspect the reported process rather than terminating it blindly.

After pulling and launching, open the existing project → AI team → Team workflow. Choose the existing Architect conversation, ensure it is idle (Accept Edits, no Fast/Plan), and click **Refresh and test Architect knowledge (no model turn)**. The fixed probe reloads native Codex MCP, checks whether the provider advertises ao/team_knowledge and requests precisely that read-only tool through native app-server RPC. It displays counts, not note contents, and does not start any model turn. A successful direct call and advertised inventory are distinct from proof the model will choose the tool. If the probe reports missing visibility, stop; don't repeatedly send prompts. For an exited conversation, resume the existing chat, not a new identity.

The graph output schema is explicit; the agent prompt names the qualified tool and directs native tool discovery. Workflows now include a bounded shared roster/notes snapshot (max 2400 bytes) so a discovery failure alone does not prevent shared context. This is labelled data, not an MCP success or instruction. No individual/session note text is attached to automatically forwarded workflow prompts; those notes remain available via the caller-scoped MCP tool. Existing worktrees, workflow history and provider IDs are unchanged. Only after a passing native probe, optionally use a single read-only Codex follow-up to verify model-level discovery; do not rerun the three-stage workflow for this check.

## Milestone 4.2: consolidate communication and persistence acceptance

The team composer now reads readiness independently for the selected session, identifies history and recipient by session ID, shows the blocking condition and API errors, and labels native chat links by agent. A renderer-memory draft and its retry receipt survive closing/reopening project settings and navigating to native chats; unsent drafts are not guaranteed to survive a complete app quit. No permissions are relaxed, no agent is awakened automatically, and no new turn is sent until the user explicitly clicks Send. **Refresh recipient status** requests read-only status/history, not a model turn.

Use the same permanent profile and existing AutoShorts project. Quit Orchestrator Completely before pulling, then run the usual launcher. Confirm the existing subscription-only Codex login; no API spending is authorized.

1. In Project settings → AI team → Team conversations → Group chat, confirm the previous `GROUP-TEST-001` Architect message and reply are present. Do not repeat that already completed turn. If absent, send exactly one message to the Architect: `GROUP-TEST-001: Identify yourself and recommend one improvement in two sentences. Do not edit files, delegate, or start other agents.`
2. On the Architect's response click Forward to agent. Select **@AI Developer**, append `FORWARD-TEST-001: Review the recommendation and suggest an implementation approach. Do not edit files or launch other agents.` Click **Open recipient: AI Developer**, then reopen team settings. The draft and selected recipient should remain. Click **Send group message to AI Developer** once. If disabled, read the reason below the composer; refresh status or inspect the named native conversation. Do not bypass permissions or send in native chat instead.
3. Choose Direct messages, select **AI QA Engineer**, and send once: `DM-TEST-001: Identify one important functional test in one sentence. Do not edit files or launch other agents.` Verify the QA reply in Direct messages and native chat, but not in Group chat. Forwarded Architect and Developer group replies should remain in Group chat. No other agents should respond to either send.
4. With the app running, call the consolidated local acceptance script in the fork checkout:

   ```bash
   python3 scripts/fork-local-acceptance.py autoshorts --seed-memory
   ```

   This explicitly appends three inert markers to the existing Architect shared/agent/session local notes with fingerprint checks; existing text is preserved and a note exceeding the knowledge-read limit is refused. No project files, Git, credentials or model turns are touched. It verifies the completed three-turn workflow, existing identities and ownership, exactly one completed tagged message/reply for each of the three tests, and nine memory scope/isolation checks. It prints only check statuses, not personal note contents. The fixture requires the existing completed team workflow to identify the three sessions; the history window is the same recent 100 messages per chat as the team view. If a check fails, inspect the named condition rather than rerun all turns. Seed is idempotent; it leaves harmless test markers in local memory. The native Files panel also exposes Shared memory, Agent memory and Session memory for inspecting/editing real notes.
5. Quit Orchestrator Completely and relaunch using `./scripts/run-fork-local.sh`. Confirm the same project, identities and conversation attribution, the same group/DM display separation, and the completed workflow. Run the same script **without** seeding:

   ```bash
   python3 scripts/fork-local-acceptance.py autoshorts
   ```

   All 17 checks should pass both before and after restart. This second invocation only reads through loopback HTTP. Keep the output and one group/DM screenshot for acceptance. The previous native model-level MCP discovery check already passed; do not repeat it just to verify local persistence. Actual retrieval of seeded content by the model can be verified separately with a single approved read-only turn if desired, and is not proven by this HTTP-only test.

The remaining communication validation should need at most two new subscription turns when the Architect's original group test is already recorded. This check validates recent tagged native conversation history, not independent group-channel storage, automatic broadcast, autonomous agent-to-agent discussion, or automatic memory extraction.

## Milestone 4.3 / 5 foundation: project team workspace and local usage

Group chat is a project sidebar entry, directly above the existing native conversations when the project is expanded. Choose it to open the main workspace; the board remains available from its header. Project settings → AI team keeps identity management and an Open group chat shortcut. Group, Direct messages, Team workflow and Token usage use the same existing native session IDs, workflow journal and memory paths. The group composer accepts one explicitly selected recipient (the @ picker suggests matching identities); it is not a broadcast channel. Markdown uses the native renderer with image loading and link previews disabled; file links open the originating native session's Files view. Resume recipient requests the existing native resume endpoint only for an eligible stopped chat; it does not submit the draft or authorize another turn. Archived, terminated, hibernated, provisioning or incompatible permission states remain blocked.

Token usage uses the upstream read-only local usage report for the current project over the last seven days, including today, in the desktop time zone. Project totals count recorded input, cache reads/writes and output once. Agent subtotals join conversation IDs to stable team member IDs; other sessions are listed separately. No recorded data is not a measured zero. Estimated API-equivalent cost is not subscription spending; unpriced activity is flagged. Subscription limits opens the existing local Limits view, whose values depend on provider support. The foundation does not make provider calls, route models automatically, enforce a token budget, change subscription settings or compress context.

### Consolidated macOS acceptance (no new model turns)

1. Quit Orchestrator Completely, pull the branch with `git pull --ff-only origin feature/local-teams-memory`, and relaunch with `./scripts/run-fork-local.sh`. Reuse your existing project and permanent profile.
2. Expand AutoShorts in the sidebar and click Group chat. Verify the current group and forwarded responses appear in the central workspace, not inside settings. Open a native conversation and return; verify the draft and recipient remain during navigation. Verify Board still opens the existing project board.
3. Select Direct messages, then QA. Verify `DM-TEST-001` appears here but not in Group chat. In Group chat type `@AI QA`, select the QA suggestion and verify the selected recipient changes; clear the test draft without sending. If an eligible recipient is stopped, use Resume recipient and wait for ready; do not send a message solely for this test. Check the existing workflow remains completed (3/3).
4. Open Token usage. Inspect the project total, agent and conversation rows, and other conversations if present. Use Refresh and check that the report remains scoped to AutoShorts. If no usage has been recorded, that is an explicit unverified collection state, not zero usage. Check that the estimate is labelled separately from actual billing. Subscription limits and Detailed usage open the existing local usage page.
5. With Orchestrator running, in a second Terminal tab in the fork checkout run:

   ```bash
   python3 scripts/fork-local-acceptance.py autoshorts --usage
   ```

   Expected 20/20: the original 17 checks plus three read-only usage-report shape, project scope and reconciliation checks. The script uses UTC buckets, so its total can differ from the desktop's local-time window. Empty reports pass the structural checks but print that collection is unproven. Do not reseed or repeat already completed tagged messages. No model turns or Git writes.
6. Completely quit/relaunch once; verify the sidebar route, existing group/DM history and memory, then rerun the same command. Report both outputs and one screenshot each of Group chat and Token usage. Model recall and actual subscription quota values are separate checks, not proven by this report.

## Milestones 5.1–5.2: model routing and token optimization

The project Team workspace keeps one selected tab at a time, short agent names
(with session IDs when necessary), and the addressed recipient beside the composer.
The stopped state points to **Resume recipient**. Existing messages and memory
stay in the native conversations and permanent profile. Group and direct messages
continue using the same native delivery receipts. No additional group broadcast
is introduced.

For a ready recipient, open **Model routing** beside the composer. The live
Codex conversation supplies model IDs and reasoning efforts; disabled models in
device settings are excluded. No model is assumed cheaper from its name. The
local rules recommend low effort for short, simple requests, medium for
uncertain requests, and high for implementation, review or higher-risk work
when that effort is advertised. The optional simple-task model is a user's
explicit choice, not an automatic switch to another provider. Unknown catalogs
or unsupported choices do not produce a recommendation. Manual selection is
available for any offered combination. Recommendations are heuristic, not
guarantees of output quality.

**Apply settings (no model turn)** changes the selected native conversation's
saved model/effort for subsequent turns. It does not send a prompt or change
credentials. Fresh readiness and settings are checked before the update. The
native settings API is separate from message send, so there is no atomic
per-message override: review the settings after applying and avoid concurrent
native-chat changes. The workflow continues to use each of its three native
sessions' saved settings; it does not auto-apply recommendations or spawn
additional agents. **Request concise reply** explicitly appends a visible
instruction to the draft. It never alters existing messages or memory.
No automatic compaction, summarization, quota consumption predictions, token
budget enforcement or measured savings are claimed.

Token usage now displays project-level uncached input, cache reads, cache
writes, output, cache-hit share and estimated cache savings using the same
ledger as the global Spend screen. Agent rows display share of total project
tokens. The provider ledger supplies agent/session totals, not their individual
input/cache/output or per-turn usage. Native turn model/effort is displayed
when the saved turn reports it. Account limits remain separate from token
counts and estimated API cost.

### Consolidated acceptance for 5.1–5.2

Use the same project and existing tagged messages. Quit and relaunch the
permanent fork profile; in Team workspace verify group/DM history, workflow
3/3, one active tab, short agent choices, and the recipient near the composer.
For each of Architect, Developer and QA, select the existing conversation and
click Resume recipient if stopped; wait for Ready. This does not send a prompt.

1. Select Architect (or Developer) and type `Identify the current model`.
   Expand Model routing; confirm the suggested model and supported low effort
   if available. Change the draft to `Review the architecture for data loss
   risks`; confirm a higher supported effort is recommended. The optional
   model for simple tasks is only offered from the native list. Switch to
   Manual, inspect model and effort choices, then return to Recommend.
2. If you want to validate native settings persistence, optionally click Apply
   settings once and verify the Current line and the agent's native model
   picker match. Restore the original model and effort manually if desired.
   Do not click Send; clear the draft. Check a stopped recipient cannot apply
   settings. Existing permissions and history must remain unchanged.
3. Type another draft and click Request concise reply; verify the instruction
   appears in the draft, then clear without sending. Open Token usage and
   compare totals, cache breakdown and estimates with Detailed usage for the
   same date range.
4. In a second Terminal tab run one command:
   ```bash
   python3 scripts/fork-local-acceptance.py autoshorts --usage --routing
   ```
   Expected 23/23 (the previous 20 plus three live catalog/settings checks).
   If a catalog check fails because a recipient is stopped, resume it and
   rerun the same command. These checks only read the native model catalogs;
   they do not send model turns, change settings, or prove that model
   recommendations improve real-world token usage.
5. Quit/relaunch and repeat after resuming existing recipients; verify saved
   model settings (if applied) and history remain. No repeat of tagged turns,
   memory seeding, or new projects is required.

## Milestones 5.3–5.4: global workforce and automatic routing

Open Settings → AI workforce from the global settings menu or the Group chat
toolbar. The default registry includes 19 reusable specialist identities.
Add, edit or archive global roles here. The daemon keeps the roster in
`~/.ao/dev/fork-local/data/workforce.json` (or the active local data directory).
The file contains identity definitions only. Project bindings and conversations
remain in the existing per-project storage; global edits do not overwrite
existing project bindings. No migration, new worktree or model turn is required
to open the roster.

In a project's Group chat, leave the recipient on **Auto-select agent** and
describe one specific task. The local classifier recommends a matching
specialist, preferring an existing bound conversation. If the request has
multiple conflicting specialties, choose a recipient manually. Only pressing
Send can create a dormant specialist's project binding and native conversation.
A new conversation is opened with an empty initial prompt and the group/DM
message is then delivered with its original tagged receipt. If stopped, an
existing automatic recipient is resumed before delivery. A busy or unsafe
controller blocks delivery.

Automatic routing uses the current native model catalog and selects supported
reasoning effort; it keeps the current model unless its provider default is
needed. Existing manual model/effort controls remain available under Model
routing; choosing a specific recipient pins that conversation and keeps its
native settings. New specialists use a verified Codex subscription account
(default automatically, or manually choose a different signed-in subscription
account). The native team API is currently Codex-only: other providers need
separate team binding, account and MCP compatibility validation before enabling
them. No silent provider substitution or paid API fallback.

### Consolidated local acceptance

After pulling the fork and relaunching using `./scripts/run-fork-local.sh`, use
the existing AutoShorts project; do not reset the profile or rerun old tagged
tests. Resume the original Architect, Developer and QA conversations if stopped
(the catalog check requires ready native controllers).

```sh
python3 scripts/fork-local-acceptance.py autoshorts --usage --routing --workforce
```

Expected: 26/26 with the previously seeded notes, three completed tagged
messages, and all three native catalogs available. It does not consume an AI
turn or change native settings.

Additional UI acceptance (two explicitly authorized model turns at most):

1. Open AI workforce and confirm all specialists, then add an optional distinct
   test role. Quit and relaunch; confirm it persists. Archive the test role
   when finished; do not delete the data directory.
2. In AutoShorts Group chat choose Auto-select agent. Type
   `AUTO-ROUTE-001: Run regression tests. Describe one test only; do not modify files or launch agents.`
   Verify AI QA Engineer is recommended. Check Codex subscription login before
   Send; confirm exactly one tagged user turn and one completion in the existing
   QA chat. Verify the actual model/effort is shown when recorded.
3. Type `Review security and database design` without sending. The app should
   request a manual recipient. Choose the Architect, open Model routing, and
   select an advertised model/effort manually. Apply without sending and check
   the native settings; restore the prior settings if desired.
4. Select the dormant Database Engineer (or type a database-only task with Auto).
   Verify the new-conversation notice and authorized account choice. Send
   `WORKFORCE-001: Identify one database indexing improvement. Read-only; do not modify files or launch agents.`
   Verify precisely one new project-bound conversation, one tagged request, and
   the response in Group chat. Open its native chat and confirm the identity.
5. If you have a second repository project, open its Group chat: the same global
   role must be selectable without exposing AutoShorts history or memory.
   No send is needed to check the dropdown.
6. Restart again, verify role and group replies persist, and rerun the
   no-turn acceptance command. Do not repeat the old marker messages.

## Milestone 5.6: provider discovery and bounded mixed collaboration

An installed or authorized runtime is not necessarily an eligible subscription
account. Group chat → **Provider availability** shows native account status and
installed unsupported harnesses, including DeepSeek when detected. Existing
chats keep their native provider; select an identity's **New provider
conversation**, choose a verified signed-in subscription, then send. Codex,
Claude Code and Antigravity (AGY) are supported for this path. API-key/metered,
unverified and known exhausted accounts are excluded; no automatic paid
fallback. A model catalog belongs to its native conversation. DeepSeek and
other runtimes without validated subscription binding are informational only.
Native authentication status is advisory; real launch and model availability
must be checked locally.

Group chat's **Plan team collaboration** prepares a three-participant workflow
from the draft with recommended existing Architect, Developer and QA identities;
review the plan before pressing Start. Parallel runs remain bounded to two
read-only Codex participants followed by Codex synthesis. A mixed sequential
implementation requires an explicit Developer edit authorization and a
verified Claude Code or AGY native chat; Architect and QA remain on Codex for
enforced read-only turns. Existing native conversations are reused, each handoff
is bounded, and provider switches during execution stop the workflow. No
unbounded delegation, silent account switch, automatic merge or push. The
activity panel displays controller/queue state; queued team messages can be
cancelled or moved earlier past an adjacent queued message in the same channel.
Busy turns are not interrupted. This is not a persistent queue pause or a
hard token-budget enforcement feature.

### Consolidated local acceptance

After pulling and running the local launcher, first resume the existing three
Codex chats as needed. Run against the existing AutoShorts evidence **before**
starting any new workflow since the API stores the latest run:

```sh
python3 scripts/fork-local-acceptance.py autoshorts --usage --routing --workforce --collaboration --provider-inventory
```

Expected 34/34, assuming the existing 32 checks continue to pass. Confirm
Provider availability lists installed DeepSeek if the daemon detects it; verify
that it cannot be selected as a subscription-only team provider. No model turns
are consumed by the command. Check that Plan team collaboration prepares a
preview without sending and the existing Group chat/DM history survives restart.

For optional live mixed execution, use a disposable repository project (without
sensitive data) so the AutoShorts acceptance evidence is retained. Bind three
distinct existing native conversations: Codex Architect, signed-in AGY or Claude
Developer, Codex QA. Verify native login and available quota; do not use a paid
API credential. Resume all three. Turn parallel off, enable Developer edits,
select the non-Codex Developer, and submit a limited fixture goal such as
"Create a harmless milestone-56-fixture.md in the Developer worktree, commit
locally; QA inspect commit, never push or merge." Confirm three completed
turns, then run:

```sh
python3 scripts/fork-local-acceptance.py <disposable-project-id> --mixed-workflow
```

Expected 4/4. This verifies receipts and dependency ordering, not a live bill
or proof of provider sandboxing. If no eligible non-Codex subscription exists,
leave this live check unverified. Restart and repeat the no-turn checks.

### Milestone 5.7 — new-project workflow initialization

In a project with no conversations, open Group chat → Team workflow. Enter a
project-specific goal. The recommendation uses global identity definitions and
the current project's bound conversations, not sessions from another project.
Choose recommended team resets manual role choices. Each stage can be overridden.
A new conversation displays its selected verified subscription account; preview
does not bind identities, create worktrees, or send model messages. Start is the
authorization to initialize blank native conversations and dispatch at most three
turns. Existing eligible chats are reused. If initialization fails, recover the
unchanged request; a retry uses the same launch IDs. No paid account fallback.

Read-only planning and review require Codex. Sequential implementation can use
an explicitly selected Claude Code or Antigravity subscription. Other installed
or authenticated harnesses are shown in provider inventory, not treated as
verified subscription accounts. New chats use the native provider's default
model; use an existing recipient conversation for manual model settings.

Local acceptance (after a fresh project's marked workflow completes):
```sh
python3 scripts/fork-local-acceptance.py autoshorts --usage --routing --workforce --collaboration --provider-inventory --new-project slap-rush
```
Use an empty project with three new conversations and this task:
`NEW-PROJECT-TEST-001: Review the database architecture of this project, propose one improvement and regression tests. Do not modify files.`
Leave implementation unchecked. The script checks real workflow receipts,
project-scoped identities and history, and absence of the old project's test
memory markers. It does not start agents or consume model turns. Repeat after
a clean restart. If slap-rush already has conversations, use another empty
project ID. The original AutoShorts baseline must remain the completed
parallel workflow with the earlier tagged messages.

## Milestone 5.8: one Group chat, task-sized collaboration

Open a project's **Group chat** from the sidebar. The separate Team workflow tab is no
longer needed. The default recipient is automatic; selecting a specific agent or
typing a supported @mention still sends one native turn. A simple request uses
the existing single-recipient path. Local keyword heuristics suggest a team for
cross-specialty or explicitly collaborative requests; **Review recommended team**
opens the approval plan in the same chat, without sending or initializing any agents.
You can also request a team for a simple message with **Plan team collaboration**.

Review the 2–6 participants, add/remove/replace specialists, and choose parallel
read-only or sequential execution. Implementation requires at least three agents,
explicit permission for participant 2, and sequential execution. No API-key fallback,
unbounded agent spawning, automatic retries, push or merge. Existing sessions retain
their provider and settings; account choices for new chats remain subscription-only.
Read-only stages use Codex, while the authorized implementation stage may use a
verified Codex, Claude Code or Antigravity subscription. The recommendation is a
deterministic heuristic, not a model-based planner. Model overrides for existing
individual sessions remain available in Model routing. The approval count bounds
native turns, not the exact token consumption of those turns.

**Approve and send to team** initializes only missing project-local conversations,
resumes stopped eligible participants, and dispatches the approved run. Independent
participants work concurrently before the final synthesis, or sequential stages
forward their preceding result. The native receipts and responses appear directly
in the Group chat feed. After dispatch, other agents remain available for normal
messages; the daemon admits at most one collaboration run per project and will
not silently queue a workflow stage behind unrelated work. Existing legacy records
remain readable. Stopping prevents future handoffs, not the active native turns.

Local acceptance on your current project, no historical fixture or unrelated
recipient resume required:

1. Type a simple read-only request; check the recommended single recipient.
2. Type a cross-specialty request such as "Review database security and frontend
   architecture. Recommend improvements and regression tests. Do not modify files."
   Review the suggested team; optionally add a specialist and select it from the
   global workforce. Keep parallel read-only checked. Approve once and wait until
   the inline run status is completed. Check that messages stay in the Group chat.
3. In the fork checkout run:
   `python3 scripts/fork-local-acceptance.py slap-rush --unified --usage --workforce --provider-inventory`
   (replace slap-rush with the current project ID). The check verifies the latest
   collaboration's distinct project-local sessions, exact group receipts, completed
   responses, stage ordering, provider inventory and reconciled usage without
   sending model turns. Restart and repeat the same command to verify persistence.
   Historic 3-agent fixture checks remain available; stopped controllers are marked
   SKIP for live routing instead of FAIL. A skipped probe is not a passing probe.

### Compact conversation layout

The Group chat and direct-message composer keep the agent selector and Send
together beneath the message field. Auto-select remains the default for group
chat. **Advanced** opens model routing, provider/account overrides, provider
availability, recipient navigation and refresh without taking space from the
conversation. Resume remains directly accessible for stopped eligible recipients.
The workflow status is a compact button: select it to inspect its participants,
native-turn count and result; Stop further handoffs remains visible while running.
An explicit collaboration preview can still be reviewed before approval.

After updating, revisit the existing completed run and open both popovers;
close them and verify the transcript and draft remain. Switch to Direct messages
and back; no model turn is needed. Repeat the unified acceptance command above.

## Milestones 6.0–6.1: desktop execution policy

The global workforce defines identities; the project conversation is still the
native session bound to that identity. Open **Advanced → Execution policy** in
the group/DM composer, or edit a saved identity in **AI workforce**. Provider,
model, and effort each have a Dynamic or Locked choice. A model ID is scoped to
its provider. A lock that cannot be fulfilled is an error, not permission to
pick a different model. Project policies override the global identity default;
Reset / inherit removes the scoped policy. This-message-only preferences are
cleared on successful send. Desktop preferences persist in the renderer's
local storage, not in the daemon workforce registry; they are not synchronized
to headless/mobile clients or a different desktop profile.

Dynamic model/effort uses advertised native catalogs, skips disabled models,
prefers a lightweight advertised family for short tasks, and chooses stronger
default/non-lightweight models for complex tasks. This is a local heuristic,
not a benchmark or a prediction of billed tokens. Models without advertised
reasoning controls keep native defaults. Existing provider bindings remain
unchanged; new conversations select verified eligible subscriptions, ranked by
reported quota headroom. Codex, Claude Code and Antigravity are the verified
team execution adapters. Other installed or advisory-authorized harnesses
(including DeepSeek) remain visible in inventory but are not automatically
routed until account/billing and permission semantics are verified. Read-only
workflow stages remain Codex-only. A locked incompatible provider needs a new
explicitly selected conversation; cross-provider context migration is a later
milestone. No paid fallback. A busy conversation may queue only if its
current route satisfies the request; changing settings while a turn or queue
is active is refused, leaving the draft available.

### Local acceptance (no automatic model turns)

1. Restart the fork with the normal isolated launcher. In an existing project
   with a completed unified workflow, select one existing Codex identity in
   Group chat. Open Advanced → Execution policy and set all three to Dynamic.
2. Send exactly once: `EXEC-DYNAMIC-SIMPLE-001: Say hello in one sentence. Do not modify files.`
   Wait for its completed response; inspect the model and effort on its receipt.
3. With the same identity send exactly once:
   `EXEC-DYNAMIC-COMPLEX-001: Review the architecture and identify one regression risk. Do not modify files.`
   Wait for completion. Differences depend on advertised choices, not a
   guaranteed specific model. Do not reuse the marker on retry.
4. Lock both model and reasoning to supported explicit choices (provider may
   remain Dynamic or be locked to Codex). Send once:
   `EXEC-LOCKED-001: Say hello in one sentence. Do not modify files.`
   Record the actual model ID and effort, then restart and verify both locks
   remain selected. Reset / inherit after validation if desired.
5. Run the consolidated read-only checks with the exact selected values:

```sh
python3 scripts/fork-local-acceptance.py slap-rush --unified --usage --workforce \
  --provider-inventory --execution-routing --locked-harness codex \
  --locked-model 'ACTUAL_MODEL_ID' --locked-effort 'ACTUAL_EFFORT'
```

The script verifies three unique completed receipts, identity continuity for
both Dynamic requests, recorded routes, and exact locked native settings.
It reads at most 100 recent messages per conversation; run promptly after
the markers. For manual multi-provider verification, select an explicit
**New native conversation** of the same identity, lock a verified provider
with an eligible subscription, choose its advertised model and effort, and
confirm that the new chat is attributed to that identity and provider without
moving its prior conversation. For a provider with no effort option, leave
reasoning Dynamic. Do not use metered/API-key credentials in this test.

### Milestone 6.1.1 — global defaults and independent inheritance

Open **Settings → AI workforce**. Global execution defaults are visible above
the agent list, even without selecting an agent. Set Provider, Model and
Reasoning to Dynamic to let the router choose eligible settings. Choices save
as soon as changed. Each individual setting on an agent, project or message
can independently be Inherit, Dynamic (explicitly override any inherited lock),
or Locked. The highest specified value wins: workforce defaults → global
identity → project identity → message. Reset / inherit clears that scope;
Reset to Dynamic clears workforce defaults. Existing V1 settings retain their
previous whole-scope semantics, including explicitly Dynamic missing fields.
Reset an existing scope to opt into inheritance. Changing defaults never edits
native session settings or launches conversations until a task is dispatched.
Existing provider bindings, read-only sandbox and subscription eligibility
remain enforced; incompatible locks fail closed.

Acceptance (no model turns required for this new UI check):

1. Open AI workforce with no identity selected. Verify the three global
   settings are visible and initially Dynamic on a new profile.
2. Lock a supported reasoning effort globally; select an agent with no existing
   overrides (or reset its scope). Its reasoning should show Inherit with the
   locked value. Set that agent's reasoning to Dynamic; provider/model still
   inherit independently. Reset this agent and verify reasoning inherits again.
3. Open Advanced → Execution policy in both projects. Verify inheritance for
   unmodified scopes; a project or message override affects only its chosen
   axis. Clear the message override. Existing locked settings remain unchanged.
4. Restart the local desktop using its existing profile. Verify the global
   setting and individual overrides persist and no new sessions were created.
5. Restore the three global defaults to Dynamic if desired. Re-run the
   consolidated acceptance command from 6.0–6.1 with the existing recorded
   execution markers (or omit --execution-routing and the three --locked-*
   arguments if those markers have not been generated). Do not resend old
   markers. The daemon acceptance script checks receipts, not desktop local
   storage; the UI checks above separately validate preference persistence.

### Milestone 6.2 — bounded provider continuity

A native conversation always retains its runtime, account, history and worktree.
Automatic group routing can now choose another verified subscription for a
request explicitly marked read-only (use the English phrase `Do not modify files`).
The router checks the provider's advertised model and effort choices, existing
locks, disabled models, and reported subscription headroom. When the current
account remains compatible, a headroom advantage of at least 20 percentage
points is required to move automatically; unknown limits alone do not trigger
a move. These are routing heuristics, not benchmark or cost guarantees.

Choose a specific existing native session to pin execution. To explicitly
change providers, select the same workforce identity's **New native conversation**
option, open **Advanced**, and choose a verified provider/account (or a matching
execution lock). For a cross-provider handoff, the source must be idle or stopped
without pending turns. The destination can reuse an idle compatible native session
with the exact account binding, or initialize a new isolated session.
The same agent identity is preserved. Only up to four recent completed exchanges
from the same project, identity and group/DM channel are attached as historical
excerpts (maximum 6 KB of context). The original message remains intact and the
group feed labels the handoff; the destination native transcript retains the
exact payload. Previously transferred envelopes, tool output, native-only messages,
other channels and failed/incomplete turns are not transferred.

This path does not merge worktrees, migrate native session memory, or grant
write permissions. A read-only chat request is a prompt instruction, not a
new per-turn sandbox guarantee for non-Codex runtimes. Continue to use the
existing sandbox-enforced Codex read-only workflow for tasks that require
enforced read-only execution. Provider switching is intentionally not performed
on automatic write/implementation requests or while a native session is busy.
Provider-specific current session locks remain respected. A failed send
retains the chosen account, native destination, receipt and attached context
within the active renderer; do not blindly resubmit after a full app restart.

DeepSeek and other installed harnesses remain visible as inventory only unless
they have a verified supported subscription binding. No API-key, metered, or
unsupported fallback is authorized. A real cross-provider acceptance requires
two eligible signed-in subscriptions; otherwise the new acceptance gate remains
unverified, not a failure of existing single-provider communication.

Local acceptance (use an existing project with a completed unified workflow):

1. Open Group chat, choose an existing verified native Codex conversation for
   one role. Send exactly once:
   `CONTINUITY-SOURCE-001: Remember the test value AO-CONTINUITY-BLUE-62 and reply with it. Do not modify files.`
2. Wait for the completed response. Choose that same role's **New native conversation**,
   open **Advanced**, choose a different verified subscription provider, and send:
   `CONTINUITY-HANDOFF-001: What test value did I ask you to remember? Reply with it. Do not modify files.`
   If a conflicting execution lock exists, set only that role's provider/model
   overrides to Dynamic temporarily, or choose matching locks. Restore preferences
   after testing.
3. Verify the response contains `AO-CONTINUITY-BLUE-62`, the provider changed,
   and the new message shows Context handoff. Verify the original native chat
   remains intact. Do not repeat the tagged prompts after a successful run.
4. Run the consolidated read-only verifier:

   ```sh
   python3 scripts/fork-local-acceptance.py slap-rush --unified --usage --workforce --provider-inventory --continuity
   ```

   Quit and restart the same local profile and run the command again without
   sending additional messages. This checks the recorded native receipts and
   source context, not provider billing or hard sandbox enforcement.

### Milestone 6.2.1 — live provider capabilities and repeatable continuity checks

- Codex uses its conversation model catalog and turn settings. Antigravity and
  Claude Code use the live ACP configuration options instead. Model changes
  are confirmed before selecting a reasoning level from the refreshed options.
  Choices hidden or marked unavailable are excluded. AGY's older combined
  model/level IDs are supported only when actually advertised, or when the
  exact base and corresponding native thinking level can be confirmed.
- Dynamic reasoning does not send a separate effort to a provider that exposes
  none. An incompatible Locked model or effort blocks the message; it is never
  silently unlocked. A pre-dispatch routing error permits correcting the policy
  and resending. An ambiguous submission retains its original receipt.
- A cross-provider read-only handoff takes its context from the most recent
  completed exchange for the same project, identity and channel, not from a
  newly opened empty conversation. Same-provider messages do not get a
  cross-provider envelope. Existing provider sessions can be selected directly.
  No file migration, subscription fallback, or native memory merge occurs.

For a fresh acceptance run use a previously unused suffix, such as `002`.
Do not remove old conversation records. In Group chat, pin the same existing
Codex AI Developer for the first three messages. In Advanced → Execution policy
→ This message, lock an advertised model and reasoning effort for the first
message; use a different advertised model with the same effort for the second,
and the same second model with a different advertised effort for the third.
Wait for completion after each. Choose models that both support the initial
effort. The last send selects the same identity's existing Antigravity session
(or New native conversation → Antigravity); set its message-level model and
reasoning to Dynamic (and its provider to Dynamic or Locked · agy).

1. `CONTINUITY-SOURCE-002: Remember AO-CONTINUITY-BLUE-62-002 and reply with it. Do not modify files.`
2. `MODEL-SWITCH-002: Acknowledge this test. Do not modify files.`
3. `REASONING-SWITCH-002: Acknowledge this test. Do not modify files.`
4. `CONTINUITY-HANDOFF-002: What test value did I ask you to remember? Reply with it. Do not modify files.`

Wait for the AGY reply; confirm the native provider and the Context handoff
label. The destination must recall the value without it appearing in the new
user message. An unavailable AGY subscription or native model/effort selection
is not a successful cross-provider test. Do not substitute another Codex model.

```sh
python3 scripts/fork-local-acceptance.py slap-rush --unified --usage --workforce --provider-inventory --continuity --continuity-run 002 --switches
```

For a two-turn cross-provider run only, omit `--switches` and steps 2–3.
Repeat the same verifier after restarting the local profile; it makes no model
turns or settings changes. The optional switch gates independently verify
recorded model and reasoning changes in the same native session. An old
`001` run is still readable without `--continuity-run`.

### Milestone 6.2.2 — automated isolated acceptance

Run from the fork root after installing the usual frontend and Go dependencies:

```sh
cd frontend && npx playwright install chromium && cd ..
python3 scripts/fork-local-acceptance.py --quick
python3 scripts/fork-local-acceptance.py --full
python3 scripts/fork-local-acceptance.py --live --allow-live
```

`--quick` is the focused regression suite; `--full` runs complete frontend
and backend unit/integration suites, typechecks, design lint and the complete renderer
browser regression (upstream opt-in hardware/performance fixtures remain skipped),
and a no-model-turn daemon restart with a disposable project and roster. Both default to **zero native model turns**. Use
`--full --allow-live` for the consolidated regression and live acceptance run.
Live execution will not start if a preceding regression fails.

Live acceptance builds and starts a separate daemon on an available loopback
port and creates an empty disposable Git project under
`~/.ao/dev/fork-acceptance/run-*`. It never targets a currently open production
project or restarts your normal daemon. It uses only eligible native device
subscription accounts; AO-managed secondary accounts and API keys are not
copied into the fixture. The live test requires explicit authorization for up
to six short native messages (no automatic retries or metered fallback).
It discovers installed providers, checks subscription eligibility, chooses two
advertised Codex models with a shared effort, switches model and effort
independently, then verifies cross-provider context continuity through the
actual group-chat renderer. It also exercises direct-message isolation,
forwarding, and refresh. The runner seeds scoped test memory and compares
receipts, identities, roster, memory and usage after an actual isolated daemon
restart. Antigravity is preferred; if unavailable, a Claude subscription can
exercise separate cross-provider continuity, but Antigravity remains BLOCKED.
Other installed harnesses are inventoried, not automatically authorized.

PASS, FAIL, and BLOCKED are reported separately (exit 0, 1, and 2 respectively;
FAIL takes priority). Fixture data, daemon log and completed live result report
remain in the printed acceptance directory for diagnosis. Native subscription
allowance is consumed only in the explicit live mode. Existing project-specific
read-only verifier commands above still work and remain useful to inspect
historical parallel workflow and queue receipts without new turns.


### Acceptance diagnostic bundles

Every automated run creates a private, uniquely named
`~/Downloads/ao-acceptance-YYYYMMDD-HHMMSS-*` directory before executing tests.
The console remains visible. Each subprocess's combined stdout/stderr is also
recorded in a numbered log, with the command, elapsed time, exit code, and
PASS/FAIL/BLOCKED outcome in `summary.json`. The runner checkpoints after each
stage. A finished run, including a handled user interrupt, also writes
`SUMMARY.md`, `run.log`, browser JSON results (when Playwright produces them),
and a sibling ZIP suitable for review. An abruptly killed process may leave a
partial report folder without a ZIP; no completed stage is relabeled as passed.

The renderer and live Playwright suites write artifacts into the new report,
so subsequent runs do not overwrite the prior run's evidence. Browser JSON
includes failed/flaky tests, errors and retries. The offline disposable daemon
log is copied before its temporary profile is removed. The native live profile
is not archived; its path appears in the run log. Reports never intentionally
collect authentication state, application data directories, or environment
variable values. Raw logs and browser snapshots can contain test text and local
paths; review the ZIP before sharing. No report is automatically uploaded.

For an older run that did not capture console output, recover the surviving
browser error snapshots and Playwright last-run metadata without running a
single test, accessing the daemon, or making a model turn:

```sh
python3 scripts/fork-local-acceptance.py --collect-existing
```

This copies only existing `frontend/test-results/*/error-context.md` files and
`frontend/test-results/.last-run.json` into a new report. Snapshot files may
include retries and stale artifacts. Lost terminal logs cannot be recovered
by this command, and the collected report does not certify prior test outcomes.
An optional `--report-dir /path/to/folder` changes the parent directory for
automated and collection reports.

### Targeted browser recheck (after a failed full run)

The recovered December 30 diagnostic archive contained 66 distinct browser
cases (56 final failures, 10 flaky); 48 showed the startup loader in at least
one failed attempt. It also exposed stale workbench/PR/titlebar fixtures. The
full acceptance renderer command now matches CI's built-preview mode
(`AO_SMOKE_BUILT=1`) and caps local browser workers at two, avoiding parallel
cold Vite transformations. This is an environment correction, not evidence
that all prior UI failures have been reproduced or fixed.

After pulling the fix, **do not run the full suite again** merely to recheck
these failures. From the fork root:

```sh
python3 scripts/fork-local-acceptance.py --recheck-browser
```

The runner reads the prior `frontend/test-results/.last-run.json`, copies it
into a private new report and first asks Playwright to list the selected IDs.
It refuses missing, empty, invalid, duplicated or mismatched IDs rather than
running the entire suite. It then runs exactly the listed failed browser tests,
with no backend suite, Vitest suite, project changes or model turns. The
previous artifacts are untouched. For a repeat after that, point the runner
at the preceding report's browser-artifacts/.last-run.json:

```sh
python3 scripts/fork-local-acceptance.py --recheck-browser \
  --browser-failures-from ~/Downloads/ao-acceptance-.../browser-artifacts/.last-run.json
```

Each run produces a new diagnostic ZIP in Downloads, with discovery and browser
results, stdout/stderr, and a machine-readable summary. A successful targeted
recheck is not a full acceptance PASS and does not authorize live tests.
Earlier non-browser failures cannot be reconstructed from old Playwright
artifacts; identify those from captured stage logs before rerunning them.


### Targeted isolated restart recheck (no model turns)

When a completed live scenario passes every gate except the actual daemon
restart check, reuse its existing isolated run directory rather than starting
another six-message live scenario. Use the basename printed by that run:

```sh
python3 scripts/fork-local-acceptance.py --recheck-restart run-XXXXXXXX
```

This uses the already-built isolated binary, never a production project or the
normal daemon. It accepts only a completed, verified three-conversation
Codex/Antigravity fixture with successful preceding live gates. It checks the
original six native receipts (including DM and forwarding), scoped memory,
continuity and usage, waits for two consecutive unchanged comparisons before
and after a real restart, and fails on any changed snapshot. It does not send,
resume, seed, or replay model messages, use API keys, or rebuild the app.
Do not pass `--allow-live` or delete the original isolated profile.

The new Downloads ZIP contains `restart-diagnostics.json` with per-section
counts, hashes, changed field names and fixture row IDs, plus token/event
counts. It does not copy conversation or memory text. A restart-only PASS
establishes persistence across this new restart, not retroactive equality
with an earlier unrecorded snapshot. If the original fixture was deleted
or prior evidence is incomplete, the mode stops instead of recreating it.

### Milestone 6.3 — DeepSeek setup (first increment)

DeepSeek is a native installed harness, not a managed subscription account.
In Settings → Agents → DeepSeek Harness → Account, enter a DeepSeek API
key using the masked DeepSeek API key method. The UI checks the official
model listing before saving the key to the harness's existing native
credential store. An invalid, unreachable, unverified, or empty listing
does not save a new key through this form. No inference is used by this
check. Native conversations still use the runtime's advertised models and
reasoning options.

Alternatively, Settings → Agents → Claude Code → Account → Custom base
URL offers a DeepSeek preset. It sets the official Anthropic Messages
compatible base URL and discovers models from the official DeepSeek
model listing. This overrides the Claude Code runtime endpoint for new
or restarted sessions on that host; it does not add a Claude subscription
or a separate managed account. Remove the custom endpoint to restore
native sign-in. Codex custom endpoints require the OpenAI Responses
protocol, not merely Chat Completions compatibility.

Team communication rejects configured custom runtime endpoints, including
Codex, to avoid accidentally treating metered API requests as subscription
requests. This is not an account-wide API spending cap; native chats and
environment overrides are outside this specific guard. DeepSeek is not
yet eligible for automatic team routing or group collaboration. A separate
named multi-provider registry, OpenAI Chat Completions adapter, metered
team consent and budget controls remain follow-up scope.

Local acceptance: verify that the native masked key form rejects an invalid
key without saving it, accepts a valid key with a nonempty model list, and
that restarting the app retains the native configuration. If explicitly
approved, start one disposable native DeepSeek chat, inspect its advertised
models and reasoning options, and send one short read-only message. Do not
send credentials or include them in diagnostics. The custom endpoint
alternative is optional and should be tested only if a runtime override
is intended. Check that the preset clears a typed key from another
endpoint and that the subscription-only group send is rejected while a
custom endpoint is configured. No full renderer suite or paid inference
is required for the mocked regression tests.

### Conventional API provider foundation (6.4–6.7)

In **AI workforce → API providers**, add a profile. DeepSeek is prefilled with
`https://api.deepseek.com` using OpenAI Chat Completions. Enter the API key
locally. Spending controls and an output override are optional (collapsed by default).
Blank budget means no app-level daily cap; blank rates mean cost unavailable,
not free inference. Blank maximum output means provider default for OpenAI-style
APIs, or the advertised maximum for Anthropic-style APIs which require max_tokens.
A missing advertised limit for a required parameter blocks inference until
rediscovery or an explicit optional override. Connect discovers models without generating text. For another API,
provide its HTTPS base URL and explicitly choose OpenAI Chat Completions or
Anthropic Messages; the model-list response alone cannot reliably distinguish
these protocols. Discovery requires a compatible authenticated GET /models.
Edit/rediscover requires re-entering the key, and disable clears the stored key
without deleting receipts. No harness or subscription is required for DeepSeek.

In project group chat, select **Metered API** and optionally a specialist,
provider, advertised model and reasoning level. Auto uses only enabled
compatible API profiles within any configured local cap; DeepSeek prefers
flash/none for short tasks and pro/high for recognized complex tasks when
advertised. Explicit model/effort selections fail closed when unavailable.
Clicking **Send via metered API** authorizes one request. API execution is
text advice, not a native terminal/worktree agent: no tools, file changes,
native model changes, team workflow, or automatic subscription-to-paid fallback.
It sends the role instructions plus up to four bounded completed API exchanges
for the same project ID/root and specialist. Arbitrary native chat history is not imported. See the bounded group handoff below.
API receipts remain in the project group feed after restart. A generic
provider's reasoning setting is omitted unless it has a verified adapter.

The daemon persists API profiles and receipts in the local profile
`api-providers.json` (0600, atomic replacement). Starting with the
[6.17B credential candidate](fork-provider-credentials-6.17b.md), direct API
keys live in a separate owner-only file bound to opaque account/endpoint
references. Native harness keys and sign-ins remain separate. This is not an
OS keychain or encrypted vault; protect the local data directory and backups.
Keys and credential references are never returned by the registry endpoint. Local-only endpoints
reject remote/grant callers. Metered requests reserve an estimated maximum when rates and an output bound are known; completed usage is reconciled from reported token counters. A nonzero optional budget fails closed if its estimate or prior same-day charges are unknown. Unknown cost is never treated as zero-cost routing. No budget is applied when the field is blank.
An uncertain/pending receipt retains its reservation and is not retried
automatically. Caps are estimates, per profile and UTC day, not hard provider
billing limits: actual rates/token accounting may differ. Set a provider-side
limit if available. The state is deliberately bounded (32 profiles, 1500
receipts; 100 displayed per project); when full, new sends fail closed.
Discovery and default acceptance never generate paid inference; live acceptance requires explicit opt-in.

Targeted automated acceptance (no API key/inference needed):

```sh
python3 scripts/fork-api-provider-acceptance.py --project slap-rush
```

Omit `--project` for mocked backend and renderer regression only. With a
running local fork, the extra checks read registry and receipt metadata without
logging prompts or credentials. A timestamped ZIP in Downloads contains the
test logs and summary. Live DeepSeek acceptance requires explicit opt-in as described below. Existing nonzero overrides are preserved; use Reset optional overrides to clear them. The provider response still has a bounded transport size (2 MiB), and the state has a 64 MiB safety bound; successful replies are no longer silently truncated at 16,000 characters.


### Milestone 6.8 — isolated live DeepSeek acceptance and group continuity

Metered API mode remains a text-only adviser. For a read-only group follow-up
(e.g. ending with “Do not modify files”), the composer can carry the latest
completed same-specialist group context across native/API boundaries. Going
from a native chat to an API provider includes only completed group exchanges
from the exact project and member; switching back to native uses the latest
completed project-scoped API receipts. The destination provider receives the
bounded excerpt, not the native transcript, direct messages, tool outputs,
other specialists' messages or worktree files. An API context transfer is part
of the explicit metered send, not a background paid fallback. At most four
exchanges and 6,000 UTF-8 bytes of context are appended; the original user
request is preserved and prior context envelopes are not recursively copied.
The native handoff marker is shown in the group feed without displaying the
hidden context block. A delivery retry freezes the original submitted wire text
and ID. Dynamic DeepSeek routing classifies the user's new request only, rather
than historical excerpts, and sends an explicit thinking-mode toggle.

Offline / regression only (no model turns):

```sh
python3 scripts/fork-api-provider-acceptance.py --project slap-rush
```

Consolidated live acceptance (explicitly authorizes **at most two paid DeepSeek
requests and two Codex subscription turns**, no retries):

```sh
python3 scripts/fork-api-provider-acceptance.py --project slap-rush --live --allow-live
```

For a targeted retry after backend and renderer regressions have already passed
and only the acceptance runner changed, use:

```sh
python3 scripts/fork-api-provider-acceptance.py --live-only --allow-live
```

This mode re-runs runner regressions before the live fixture, explicitly reports
backend and renderer checks as skipped, and preserves the same live request
ceilings and secret-handling rules.

In consolidated mode, the script runs the focused regressions and the optional read-only check of the existing
project before any live calls. It then builds and starts an isolated daemon on a
fresh loopback port in a private `~/.ao/dev/fork-acceptance/deepseek-*` fixture.
It uses an eligible Codex device subscription, never a Codex API-key fallback,
and discovers DeepSeek models at the fixed official HTTPS Chat Completions
endpoint. Supply a DeepSeek API key at the hidden terminal prompt (or through
the pre-existing `DEEPSEEK_API_KEY` environment variable). The runner does not
copy the active app's secret store or modify its provider settings. It requires
the advertised Flash/non-thinking and Pro/low capabilities; missing capabilities
or ambiguous deliveries stop the run without retry.

The live part exercises daemon APIs using synthetic nonces and distinct,
canonical UUID-based native group receipt IDs: Codex → dynamic
DeepSeek → manually locked DeepSeek → a fresh Codex conversation of the same
specialist. It verifies positive reported input/output counters, exact receipt
identity, isolation from a second disposable project, and a real daemon process
restart that preserves both native replies and API receipts/registry. No
application max-output override or guessed price is sent; the provider bills
actual usage, so the request-count bound is not a dollar cap. Renderer unit
regressions separately exercise both directions of the actual composer.
The live API fixture does not claim a live browser/Electron test.

The script disables the fixture API profile and clears its stored key after
the restart comparison, including ordinary failure paths. Do not share the raw
fixture daemon log or private data directory. A timestamped Downloads ZIP
contains focused test logs, fixed pass/fail stages, and (when complete)
allowlisted model/effort/token receipt metadata and fixed daemon error codes;
no key, raw provider responses,
native prompts, or raw daemon logs are exported. If interrupted abruptly before
cleanup, the isolated fixture may retain its credential and must be treated as
private. An unsuccessful check does not authorize extra model calls.

### Milestone 6.9 — bounded API repository execution

Direct DeepSeek Chat Completions API sessions can now opt into a tool loop
without launching a native harness. Ordinary API chat remains text-only.
Select the API mode in Group chat, select the specialist and DeepSeek provider,
then explicitly authorize the repository paths in the first line:

```text
/repo {"mode":"read","files":["README.md"]}
Inspect the approved file and explain the architecture.
```

To request an isolated, reviewable replacement proposal:

```text
/repo {"mode":"edit","files":["src/example.ts"]}
Read the file and propose a minimal correction.
```

Only the selected project's committed HEAD is readable: one to four explicitly
named tracked regular UTF-8 files, each at most 8 KiB. The path grant is
per-message; hidden paths, common credential paths, symlinks, untracked files
and traversal are refused. Inspect approved files yourself before sending:
a permitted file can contain sensitive information even if its name is safe.
Contents read by a tool are sent to the selected external API. The provider
cannot discover other files, access the filesystem directly, execute a shell,
run tests, apply proposals, create commits, push, or launch another agent.
An edit is a replacement proposal in memory, not an actual worktree mutation.
The completed receipt includes the exact Git commit, tool audit, provider call
count and proposed contents. No raw provider reasoning is persisted. Reasoning
is replayed only in memory for the current tool exchange when required by
DeepSeek. Prior ordinary chat and implicit continuity are not automatically
attached to repository execution.

An independent reviewer can explicitly receive a completed repository receipt
from a different identity in the same project (obtain the receipt ID from the
project's GET /api/v1/projects/{project}/api-team-messages route):

```text
/repo {"mode":"read","files":["src/example.ts"],"reviewReceipt":"RECEIPT_ID"}
Compare the proposed change against HEAD and report review findings.
```

This is a user-authorized handoff, not autonomous agent spawning. It shares the
selected receipt's bounded response with the reviewer; no cross-project or
same-identity review handoffs are permitted. The review is read-only. Only
official DeepSeek Flash and V4 Pro are enabled for repository tools in this
slice. Other API protocols stay text-only until their tool conventions are
validated. There are at most four completions and eight tool calls per request,
with no automatic retry or provider fallback after dispatch. A local optional
spending budget reserves all four rounds before execution; accounts without a
configured budget remain provider-controlled. Partial usage is retained on an
uncertain receipt, and repeating the same request ID returns the receipt rather
than spending again. Failed or incomplete runs do not publish proposals.

Targeted consolidated acceptance (no manual model switching):

```sh
python3 scripts/fork-api-agent-acceptance.py --live --allow-live
```

Omit both flags for offline API service/controller regressions only. The live
run uses an isolated daemon, temporary repositories, hidden API key entry
(or DEEPSEEK_API_KEY), two agent requests (at most eight paid DeepSeek
completions), zero native model turns, actual restart, and a redacted diagnostic
ZIP under Downloads. No operational project is used. Live tests are withheld
if the targeted regressions fail. Broader native automation, unrestricted
terminal access, applying proposals and automatic mixed-provider delegation
are not enabled by this milestone slice.

### Milestones 6.10–6.14: bounded API repository execution and review

The group-chat API mode now provides an opt-in **Repository access** control.
Chat is the default; read and proposal modes do not write files. Isolated
execution materializes only 1–4 explicitly approved, regular tracked HEAD files
(up to 8 KiB each) in a private standalone Git workspace under the daemon data
directory, not a complete working checkout. The real repository and its Git
metadata are never changed. Completed receipts include the relative workspace
path, changed content, actual check status and review/base receipt references.

Git diff whitespace checking runs on the isolated copy. Optional Python
unittest discovery is restricted to a read-only OS sandbox and a fixed command;
no arbitrary terminal commands, network, installation, Git push or automatic
merge. Unsupported or failed sandbox setup is blocked, not silently bypassed.
A model's review verdict cannot override an actual failed or blocked check.
These checks are narrow acceptance evidence, not a full project test suite.

An explicitly selected independent workforce reviewer can use the same
DeepSeek account or a different configured compatible API provider. Non-DeepSeek
reviewers receive bounded receipt evidence, not tools. At most four stages
(implementation, review, one correction, final review), four provider rounds per
stage, no automatic retry. Each stage applies existing account budget controls;
the workflow is not a prepaid atomic budget reservation. No native/API automatic
mixed workflow or general-purpose shell is enabled by this feature. Existing
native workflows remain separate. The final review is not a merge approval.

From the fork root, with the normal Go and frontend dependencies installed:

```sh
python3 scripts/fork-api-agent-acceptance.py --workflow
python3 scripts/fork-api-agent-acceptance.py --workflow --live --allow-live
```

The first command is credential-free and runs targeted backend/controller and
repository composer checks. The second adds the explicitly authorized isolated
live DeepSeek workflow (maximum 16 completions, no native turns), real Git
failure/correction, project isolation, actual daemon restart and idempotent
replay, then removes the disposable credential/profile. Supply the API key
at the hidden prompt or via the environment; no production project is used.
A diagnostic ZIP is saved in Downloads. The existing legacy proposal acceptance
remains available without `--workflow`. A sandbox-dependent skip is reported
separately; a green mock-provider test does not prove live mixed-provider execution.

#### Targeted review acceptance retry

Following a live review-evidence failure, rerun only the affected API repository
review regressions and diagnostic-report tests, then the disposable DeepSeek
workflow:

```sh
python3 scripts/fork-api-agent-acceptance.py --workflow --review-retry --live --allow-live
```

Execution-review read tools return the explicitly shared implementation snapshot
for approved files, not the unchanged checkout. A recorded failed check always
requires correction; a final approval still requires an explicit reviewer PASS
and all recorded checks passing. The runner saves a redacted
`workflow-evidence.json` before acceptance assertions, with individual check,
review gate and receipt-link results. It omits file content, model prose, paths
and credentials. No extra live requests are authorized.

## Milestone 6.15 — upstream alignment and consolidation audit

The [upstream alignment and revised roadmap](fork-upstream-alignment.md)
supersedes future duplicate implementations. Reuse native functionality first,
adapt an existing boundary second, and build only an evidenced missing
capability. The [full changed-path inventory](fork-upstream-inventory.md)
records the audited fork delta and proposed disposition; it is not a deletion
list. This audit changes documentation only. Refresh the complete upstream
delta in an isolated integration branch (6.16) before migrating any working
runtime path. Preserve DeepSeek's conventional API, accepted local behavior
and existing data.
