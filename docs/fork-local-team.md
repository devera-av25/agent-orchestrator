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
