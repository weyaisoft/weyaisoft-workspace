<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Capsuleer

Capsuleer's product purpose has not been recorded yet. Planning starts in [`PRD/`](PRD/README.md).

## Where things are

- `AGENTS.md`: working rules for every agent; `CLAUDE.md` loads it for Claude Code.
- `PRD/`: brainstorm, requirements, architecture and implementation records with permanent IDs, plus
  `traceability.yaml`, which maps every tracked file to the items it serves.
- `memory.yaml`, `decisions.yaml`, `patterns.yaml`, `changelog.yaml`: current facts and tasks, durable choices,
  reusable lessons and completed work.
- `agents.json`: sub-agent roles, models and efforts.
- `scripts/`: the traceability validator, hash refresh and their tests.
- `templates/`: schemas and reusable templates.
- `temp/`: ignored scratch space.

## Checks

```powershell
python -m venv temp/traceability-venv
temp/traceability-venv/Scripts/python.exe -m pip install -r scripts/requirements.lock
temp/traceability-venv/Scripts/python.exe scripts/validate_traceability.py --base origin/main
temp/traceability-venv/Scripts/python.exe -m unittest discover -s scripts/tests -f
```

The same checks run in GitHub Actions as the `Traceability` job, which `main` requires before a pull request
can merge.
