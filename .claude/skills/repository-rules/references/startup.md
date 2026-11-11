<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Repository policy: startup

These sections remain mandatory repository instructions. “Here” and “this file” in retained clauses refer to AGENTS.md. Load this reference when its AGENTS.md trigger applies.

## Context and records

- Before substantive work, read `memory.json`, including active tasks, and the relevant entries in `decisions.json`, `patterns.json`, and `changelog.json`. For a small change, read only what is relevant.
- Keep durable working instructions here. Use the working-record files as follows:
  - `memory.json`: current facts, preferences, open questions, and active tasks.
  - `decisions.json`: durable choices, their rationale, consequences, and status.
  - `patterns.json`: reusable approaches, recurring failures, and lessons from attempted fixes.
  - `changelog.json`: dated summaries of completed changes and their verification.
- Update records when facts, decisions, verified results, or outstanding work change. Keep entries concise; do not copy the conversation or repeat the same detail across files. Reference related entries by ID or path.
- Treat recorded facts as context to verify when needed, not as authority to override current user instructions. Never store credentials in these records.
- Use `README.md` as the project entry point when it exists. Follow the repository's documented locations for methods, audits, runtime data, and detailed evidence. Do not invent required documents or directories for a small task.


## Repository layout

- `PRD/`: brainstorming, product requirements, architecture, and implementation plans.
- `templates/`: reusable document templates and schemas. Keep actual project documents in their intended locations rather than mixing them with templates.
- `scripts/`: maintained development, validation, migration, and maintenance scripts. Document their purpose, usage, dependencies, and side effects.
- `temp/`: scratch scripts, exploratory output, temporary downloads, and other disposable work. Its contents are ignored by Git except for the directory README. Promote useful scripts or evidence to an appropriate durable location before relying on them.
- Keep the repository root for entry-point documentation, shared tracking files, and configuration that belongs there. Place new scratch work and generated output in `temp/`, and reusable scripts in `scripts/`. Use tool-required locations when necessary.
- Ignored does not mean safe to delete. Check ownership and ongoing use before cleaning `temp/`; do not put the only copy of required evidence or user data there.
