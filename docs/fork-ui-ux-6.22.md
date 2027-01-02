# Milestone 6.22 — Team workspace usability

This milestone consolidates team chat navigation and review presentation without changing provider authority, routing policy, or workspace write permissions.

- Group and direct-message composer drafts are isolated within a project, including pending handoff context and review receipts. Switching to Usage and back does not discard them. Drafts are held in memory, not persisted across app restarts, and direct-message drafts are channel-level rather than per-agent.
- Native subscription transport is distinguished from explicitly selected metered API execution. The paid route continues to require the existing policy and consent checks.
- Existing and new conversations are grouped in the recipient selector. Loading and error states do not masquerade as empty conversations; a jump-to-latest control restores the newest messages.
- Review evidence prioritizes the recorded diff, with raw audit metadata available in a collapsed disclosure.
- All five new labels are localized in the ten supported catalogs.

## Acceptance

Run `bash scripts/validate-m6.22.sh` from the exact clean integration revision. The runner front-loads renderer and end-to-end TypeScript checks, then exercises team navigation and inherited milestones. Browser fixtures check draft isolation across group, direct and usage views and produce screenshots. All provider fixtures are mocked; no paid API calls or live provider turns are expected.

This milestone is not final production acceptance. Native desktop packaging/startup and the consolidated final acceptance gate remain separate.
