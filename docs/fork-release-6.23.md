# M6.23 release acceptance

Candidate based on [M6.22](fork-ui-ux-6.22.md), following the [roadmap](fork-upstream-alignment.md#revised-remaining-roadmap).

Run `python3 -B scripts/validate-m6.23.py` from a clean checkout with the M6.22 dependencies. This runs inherited offline tests, restarts a disposable daemon with a fixture project and verifies the OS sandbox test actually passed. A skipped sandbox blocks acceptance. Exit 1 indicates failure, 2 indicates incomplete verification, including local runs without desktop coverage.

The Mac workflow adds `--desktop` on a disposable hosted runner. It packages an unsigned development build, checks a visible window and the daemon identity twice, and compares project membership after relaunch. Never use a personal Mac account for this packaged check. The packaged profile uses the account home. No live turns or paid requests are planned. Dependencies and packaging tools require network access.

The printed ZIP path contains a summary only. Raw logs, credentials and project contents are excluded. The workflow prints the summary without uploading raw artifacts.

A pass covers same-version restart. Historical conversation and usage upgrades, live Codex and direct DeepSeek compatibility, and signed distribution remain unverified separately. Live tests require explicit account, call and spending limits. No release or merge occurs.

## Targeted sandbox and live acceptance

The macOS Python check now resolves trusted interpreter symlinks before launching and probes interpreter startup inside the unchanged deny-by-default sandbox. Only the startup probe can select another trusted interpreter; repository tests are never retried and never run without the OS sandbox. The fixture must prove read/write containment and reject connections to a host listener. The targeted local recheck records fixed diagnostic reasons rather than dumping repository output.

Optional, explicitly metered acceptance after offline checks: run `python3 -B scripts/fork-api-provider-acceptance.py --live-only --allow-live` locally. Enter the DeepSeek key at the hidden terminal prompt (not in a chat or command); it uses the official endpoint and a disposable project, two paid model requests at most, two verified Codex subscription turns at most, 2,048 maximum output tokens per DeepSeek request, and a $0.25 local estimated cap using conservative test-only rates of $10 per million input/output tokens. These are acceptance settings, not a price quote or exact provider billing guarantee. Use a separately funded or limited DeepSeek key if a hard spending ceiling is required. No automatic retry. The runner tests model routing, cross-transport continuity, token accounting, project isolation, and restart persistence. Share only the runner's redacted evidence, not credentials or raw fixture logs.

### Targeted retry after successful desktop diagnostics

The updated macOS sandbox profile allows executable mapping only under the already trusted Python/system runtime paths, not the repository. It records a fixed startup failure category for each interpreter. The real containment fixture must still deny repository writes, reads outside the granted workspace/runtime paths, and host-loopback connections.

If the isolated packaging/startup/restart diagnostic already passed, run `bash scripts/recheck-m6.23-sandbox-live.sh --allow-live` on the Mac. This reruns the complete provider package and, only on a successful package regression, the separate text-only Codex/DeepSeek acceptance. A skipped sandbox may coexist with a completed text-only acceptance because that fixture never requests repository execution; it still prevents final acceptance and the retry exits 2. Omit `--allow-live` for a zero-cost run. The two logs are under Downloads; the sandbox recheck does not repeat desktop packaging.

The live handoff retry uses only the source session/provider receipt reference accepted by the current daemon. The daemon alone builds the context excerpts; the runner verifies the returned native handoff evidence, waits for native controllers to settle via read-only polling, and reports fixed conflict codes without retrying a submitted message. This addresses the outdated client-supplied context envelope rejected by the daemon. The live request and estimated spending ceilings are unchanged.

### Loader startup regression

The Mac crash report for the system `true` command showed SIGABRT within dyld's cache initialization, before Python or repository code ran. The profile now additionally permits literal root-directory reads (not descendant reads) and read/executable mapping of Apple's alternate OS Cryptex runtime location. No blanket root/Preboot grant, file-write grant, or network grant is added. Abnormal startup now reports the process termination rather than the ambiguous exit code -1. The suspected loader-permission cause remains subject to actual Mac verification; endpoint-security monitoring is not itself evidence of a block.

After the previously successful live handoff and desktop validation, run `bash scripts/recheck-m6.23-sandbox-live.sh` without the live flag. Only an actual PASS of the containment fixture completes the gate. Do not retry paid requests or weaken the host security settings.
