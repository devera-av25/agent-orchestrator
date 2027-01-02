# Milestone 6.20 — Workspace and independent review

This builds on 6.19B. The native harnesses retain their existing session Files,
SCM and review surfaces. Direct API execution remains a separately granted,
bounded isolated artifact, not a native session or a checkout of the full repo.

- User approval names up to four tracked UTF-8 files from the pinned HEAD;
  read, propose and isolated execute tools remain distinct. No arbitrary shell,
  write-back to the source, networked test execution or automatic Git push.
- The daemon records an audit digest only after an accounted repository reply.
  Provider text cannot manufacture an authoritative review or workspace
  receipt. Earlier receipts remain readable and replayable, but their
  unauthenticated execution metadata cannot authorize new review/correction.
- Review uses the exact approved paths and pinned source commit. Execution
  artifacts must still match recorded bytes and have no additional files or
  symlinks; their mutable Git config is never executed during verification.
  Correction needs an independent changes verdict for that exact base and
  retains its check grant. Existing workflow caps and local-check veto remain.
- Git processes use the restricted environment. A bounded native Git patch is
  recorded for isolated execution and rendered using the native chat diff
  row component. Patches over 12 KB or containing the current credential are
  omitted; the recorded approved proposals and check outcomes remain visible.
  The diff is a historical snapshot, not a live editor or apply/merge control.
- The approval and usage UI is unchanged. Native and direct API capabilities
  are not falsely advertised as interchangeable; full arbitrary workspace
  parity is intentionally not enabled.

## Validation

Run `bash scripts/validate-m6.20.sh` on the exact integration revision.
It includes forged-audit and changed-workspace regressions, correction and
independent review tests, native diff rendering and inherited acceptance
(including generated API contracts, renderer typechecks and mocked browser
navigation). No live provider requests or paid model turns.
