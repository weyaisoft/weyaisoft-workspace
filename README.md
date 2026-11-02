<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0042 REQ-0053 ARC-0025 IMP-0029 -->
<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 -->
# Capsuleer

Capsuleer's product purpose has not been recorded yet. Planning starts in [`PRD/`](PRD/README.md).

Start CAS and its local store hidden with `temp/traceability-venv/Scripts/python.exe -B scripts/cas.py`; add `--stop` to stop both ([setup](app/README.md#start-against-a-local-store)).

## Where things are

- [`docs/manual/`](docs/manual/README.md): the Capsuleer manual - what it is, what works, how it is built and what is planned, with screenshots.
- `AGENTS.md`: working rules for every agent; `CLAUDE.md` loads it for Claude Code.
- `PRD/`: brainstorm, requirements, architecture and implementation records with permanent IDs, plus
  `traceability.yaml`, which maps every tracked file to the items it serves.
- `memory.yaml`, `decisions.yaml`, `patterns.yaml`, `changelog.yaml`: current facts and tasks, durable choices,
  reusable lessons and completed work.
- `agents.json`: sub-agent roles, models and efforts.
- `scripts/`: the traceability validator, hash refresh and their tests.
- `templates/`: schemas and reusable templates.
- `temp/`: ignored scratch space.

## Project dashboard

Run `temp/traceability-venv/Scripts/python.exe scripts/docs_dashboard.py` and open
<http://127.0.0.1:8766> for the live, read-only [project dashboard](docs/dashboard/README.md).
It brings the plan, active work, verification, documents and project history together, refreshing from source files.

## Checks

```powershell
python -m venv temp/traceability-venv
temp/traceability-venv/Scripts/python.exe -m pip install -r scripts/requirements.lock
temp/traceability-venv/Scripts/python.exe scripts/validate_traceability.py --base origin/main
temp/traceability-venv/Scripts/python.exe -m unittest discover -s scripts/tests -f
```

The same checks run in GitHub Actions as the `Traceability` job, which `main` requires before a pull request
can merge.
