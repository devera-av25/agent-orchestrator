# M6.23 release acceptance

Candidate based on [M6.22](fork-ui-ux-6.22.md), following the [roadmap](fork-upstream-alignment.md#revised-remaining-roadmap).

Run `python3 -B scripts/validate-m6.23.py` from a clean checkout with the M6.22 dependencies. This runs inherited offline tests, restarts a disposable daemon with a fixture project and verifies the OS sandbox test actually passed. A skipped sandbox blocks acceptance. Exit 1 indicates failure, 2 indicates incomplete verification, including local runs without desktop coverage.

The Mac workflow adds `--desktop` on a disposable hosted runner. It packages an unsigned development build, checks a visible window and the daemon identity twice, and compares project membership after relaunch. Never use a personal Mac account for this packaged check. The packaged profile uses the account home. No live turns or paid requests are planned. Dependencies and packaging tools require network access.

The printed ZIP path contains a summary only. Raw logs, credentials and project contents are excluded. The workflow prints the summary without uploading raw artifacts.

A pass covers same-version restart. Historical conversation and usage upgrades, live Codex and direct DeepSeek compatibility, and signed distribution remain unverified separately. Live tests require explicit account, call and spending limits. No release or merge occurs.
