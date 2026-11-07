<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0002 REQ-0002 ARC-0002 IMP-0002 BRN-0006 REQ-0006 ARC-0006 IMP-0006 -->
# Capsuleer

CAS is owner's app shell, built from capsules: schemas and capsule documents make the UI.

## What to work on

- Land features owner can open and use, in `PRD/goals.md` order. Each change advances one requirement in
  `PRD/prd.yaml` towards its acceptance line.
- Fix a bug now only if it blocks a feature, breaks main or loses data. Everything else goes on `PRD/triage.md`.
- Change the UI through schemas and capsule documents, not product code. capc (`crates/capsule-compiler`) is the
  one rule checker.

## How work is done

- One builder (this session) does all the work, and internal sub-agents review it. No other agents, no InterChat.
  Workflow: skill `capsuleer-build`. Reviews: skill `capsuleer-review`.
- Test by impact and stop at the first failure. Run a whole suite only for changes to shared ground: the core
  catalogue, the store, capc's emit, the generated images or test tooling.
- Decide what you can yourself; only taste, direction, accounts and hardware are owner's (skill `wwud`).
- Check changed UI in a real browser at desktop and phone widths, following the existing look and conventions.

## Records and traceability

- `memory.yaml`, `decisions.yaml`, `patterns.yaml` and `changelog.yaml` hold the project's facts, choices, lessons
  and history; `PRD/` holds the planning items. Skill `capsuleer-records`.
- Every tracked file is mapped in `PRD/traceability.yaml`, and `validate_traceability.py --base origin/main`
  passes before a merge.

## Git

- Feature branch, pull request, merge once `Traceability` passes. No force-push, no `--no-verify`, hooks on.
- Clean up after the work: skill `housekeeping`.

## Hard rules

- Never open a visible window: every child process starts hidden.
- Never print or store credentials.
- Never change owner's own store; live checks use a fresh copy.
- Times in UK time. Prose for owner goes through skill `unslop`.
