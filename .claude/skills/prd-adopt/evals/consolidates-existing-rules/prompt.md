---
tags: [skill-creator]
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001 -->
Adopt the supplied Fleet PRD kit into a disposable existing repo. It has AGENTS.md requiring explicit approval before deployment, CLAUDE.md importing it plus a Claude-only test instruction, a scoped rule that forbids editing generated code, and an existing wwud skill with useful local guidance. Keep those constraints, consolidate equivalent rules and preserve its existing planning IDs and revision history. Do not replace the files wholesale or enable new permissions. Save the rule decisions and an adoption-summary.md. The runner supplies the fixture and kit paths.
