---
name: repository-rules
description: Load the detailed repository policies linked by AGENTS.md before starting work, changing code or UI, handling evidence, using Git, creating skills, delegating, testing, or maintaining processes and files. Use with the relevant prd role skill; it supplies policy, not permission or a second implementation workflow.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Apply the relevant repository rules

AGENTS.md is the trigger index. Its linked policies remain mandatory; moving a clause does not weaken it. Read only the references needed for the current work, before acting. If a reference or named skill is unavailable, report the missing dependency rather than silently dropping its rules.

| When | Required reference | Companion skill |
|---|---|---|
| At the start of substantive work | [Context and file locations](references/startup.md) | prd-records |
| Before editing, Git operations, process launches, delegation, skill changes, or cleanup | [Work and safety](references/work.md) | Relevant prd role; housekeeping or skill-creator when applicable |
| When planning, changing scope, or updating task and evidence records | [Planning and records](references/records.md) | prd-records |
| Before reporting facts, measurements, or conclusions | [Evidence](references/evidence.md) | unslop for prose; it must not change facts |
| Before UI work | [Interface rules](references/ui.md) | Relevant prd role and the available browser tool |
| Before research, tests, or validation | [Verification](references/verification.md) | prd-qa or the current implementation role |

At the end of a turn use turn-completion. No skill expands authorization or overrides a current user instruction.
