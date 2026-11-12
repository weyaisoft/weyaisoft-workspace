<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0002 REQ-0002 ARC-0002 IMP-0002 BRN-0006 REQ-0006 ARC-0006 IMP-0006 -->
# Capsuleer

CAS is owner's app shell, built from capsules: schemas and capsule documents make the UI.

## Rules

- Starting fresh? Read `HANDOVER.md` first: where the work stands and what to check before anything else.

- Features first: every change advances a requirement in `PRD/goals.md` order, or is critical (blocks a goal,
  breaks main, loses data). Everything else goes on `PRD/triage.md`. How: skill `capsuleer-build`.
- One builder (this session) does all the work; internal sub-agents review and check it, at most 3 running at once
  in total, never more (owner, 2026-11-10), and never one for building, scouting or lookups. No other agents and no
  InterChat.
  How: skills `capsuleer-build` and `capsuleer-review`.
- Change the UI through schemas and capsule documents, not product code; capc is the one rule checker.
- UI follows the existing look and stays accessible: modals fit, scroll and close with Escape, focus returns where
  it was, help icons are real buttons, and nothing relies on colour alone.
- Records and the file map stay true and current: skill `capsuleer-records`. Evidence is what actually ran; never
  invent or backfill an observation, and keep historical data and audit records.
- History lives in Git and the tracking records. Delete files, documents and images that are no longer needed
  rather than keeping copies or archive folders; the record names the commit to restore from. Skill `housekeeping`.
- No cap, limit or timeout without evidence that it's needed, and check every default for whether it holds back,
  chokes or harms the part it's for. Say what the evidence is.
- Decide what you can; only taste, direction, accounts and hardware are owner's: skill `wwud`.
- A change merges once its local gates pass (`scripts/ci.py --event pr` and the traceability validator). No
  force-push, no `--no-verify`, hooks on. Clean up after: skill `housekeeping`.
- Create or change skills with skill-creator, in this repository, never in a plugin cache.
- Never change another project's code, services or builds.

## Hard rules

- Never open a visible window: every child process starts hidden.
- Never print or store credentials.
- Never change owner's own store; live checks use a fresh copy.
- Times in UK time. Prose for owner goes through skill `unslop`.
