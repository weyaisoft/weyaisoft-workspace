<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# PRD tools

Use the configured validation interpreter from the repository root. `validate_traceability.py`, `validate_records.py` and `session_brief.py` are read-only. `map_new_files.py` adds absent mappings; `--dry-run` only reports. `update_trace_hashes.py` explicitly records reviewed content. `merge_trace_map.py` writes only Git's merge-result path. `git_hooks.py pre-commit` reads staged changes but installs nothing. `spec.py render` prints the spec from the records and `spec.py ticket IMP-NNNN` reads back one task, exiting 1 on gaps. `housekeeping.py` reports by default; cleanup/stop/purge need explicit scope authorization. Dependencies are pinned in `requirements.lock`. See `PRD/README.md` for setup and gates.
