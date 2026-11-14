# Schemas and templates

`mockup.html` is the starting point for `PRD/mockups/REQ-NNNN.html`, with the review bar that gives the user Approve, Reject and a comment.

Planning records use the original versioned PRD contract. Decisions, pitfalls and adoption have separate schemas. A decision has `date`, `text`, `why` and `files`; a pitfall has `date`, `text`, `fix` and `files`; `files` lists repository-relative paths or globs with forward slashes. Decisions in the earlier format (they have an `id`) stay valid as written. Unknown fields are refused. YAML is loaded safely with duplicate-key rejection; dates use quoted ISO calendar dates. `scripts/validate_records.py` checks decisions, pitfalls, adoption readiness and, through `scripts/validate_planning.py`, the planning graph. Progress and history have no record: they come from Git and GitHub.
