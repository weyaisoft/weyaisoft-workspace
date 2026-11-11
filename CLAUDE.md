<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Claude Code instructions

@AGENTS.md

`AGENTS.md` holds shared repository rules. Keep only Claude-specific instructions here.

- Read the relevant YAML or JSON records before substantive work. `prd-records` maintains them; `wwud` resolves questions within your authorization.
- Read `memory.json` → `project` for the repository, validation interpreter and team bindings. Never assume this session is the lead or that an integration is installed.
- Use the `prd-lead` workflow only when acting as the configured lead. Other roles use their own `prd-*` skill.
- If roadshow-progress is configured, load `roadshow-progress:sub-agents` before delegating and follow the existing `agents.json`. Do not import another project's model configuration.
- `scripts/session_brief.py` can print the records brief. SessionStart integration is optional; preserve existing hooks and use `update-config` when configuring it.
- Use `PRD/README.md` for the planning method and validation commands. Project facts belong in the YAML/JSON records, not a second agent-specific memory store.
