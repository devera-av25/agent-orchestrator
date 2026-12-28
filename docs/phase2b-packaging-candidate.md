# Phase 2B packaging dependency candidate

This branch is stacked on the security-hardening branch, not upstream main. It updates the existing Electron Forge packages to 8.1.2, Electron Fuses to 2.1.3 (required by the Forge plugin), and refreshes the tar/OpenAPI/YAML transitive dependency resolution. No app or provider code is changed. The lockfile records the exact resolved versions. Do not merge or release it until the macOS gate passes.

## Evidence and limits

- Baseline desktop audit: 41 entries, including one critical. Security branch after targeted upgrade: 39 entries, including one critical.
- Candidate: 11 entries (0 critical, 1 high, 7 moderate, 3 low) at the audit snapshot. tar resolved to 7.5.24; other advisories remain. Do not mistake audit counts for a security certification.
- Clean locked install, lifecycle scripts disabled: PASS. Packaging configuration and maker unit tests: 60 PASS. No application bundle was built or installed on macOS in the cloud.
- A major dependency update is still a compatibility risk. The authenticated local HTTP mode remains an independent open gate. Keep the daemon loopback-only and use private disposable state.

## Consolidated acceptance

Run the existing [macOS acceptance plan](phase2b-macos-acceptance.md) on this branch instead of repeating the security-branch run. Read its scope as applying to the current candidate commit. Run the full desktop typecheck, packaging tests, actual arm64 app packaging and dev launch; inspect the bundled daemon/chat host/helper binaries and verify the resulting app. Preserve the existing Phase 1 packaging adaptations where applicable; do not suppress native trust prompts, force dependency resolution or modify global settings. If candidate packaging fails, record the exact failure, do not silently fall back to the old dependency tree or patch source during acceptance. Use the existing bounded Codex-only live authorization gate, and return one Phase 2B acceptance report with candidate commit and package results. Leave both branches untouched during acceptance.
