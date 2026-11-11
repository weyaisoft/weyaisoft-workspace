---
name: wwud
description: What Would You Do. Resolve engineering questions within authorized scope using repository evidence, the project's method and sensible defaults. Use before handing the user a choice, leaving a design question open or ending on a menu, and when asked WWUD or what would you do. Preserve decisions that genuinely belong to the user and give a recommendation rather than inventing consent.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Resolve questions without stalling

Check `decisions.json`, `patterns.json`, `memory.json`, relevant code, documentation and live state. Follow an existing decision rather than reopening it. Verify the facts the choice depends on. Unknown facts are marked, not filled in.

When the user invokes wwud, they are asking you to decide: carry out your recommendation rather than handing it back. That covers project data and records (removing obsolete copies included), design read-backs, repository maintenance and the user's own repositories. New spending, a new sign-up, subscription or purchase, actions in other people's systems, and anything the user's own rules reserve (such as force-pushing or rewriting shared history) stay the user's; ask once with your recommendation. Existing durable authorization still applies; do not ask for it again.

Within authorized work, keep a question for the user only when all three hold: it is their decision (taste, product direction, new spend, accounts or hardware); there is no sensible default; and a wrong guess is costly or hard to undo. Ask once in plain text with your recommendation and rationale. Keep doing independent authorized work. Never treat leaving a required behaviour broken as a useful alternative.

For engineering choices, prefer the proper root-cause solution, foreseeable robustness, the smallest complete implementation, actual available tools and reversible decisions. Accuracy, security and scope remain constraints. Do not invent adjacent features, caps or budgets. A naming/default decision needs a sentence; a design contract needs proportionate investigation and a durable decision record.

State the choice and why briefly, act on it, and record durable choices through `prd-records`. Identify an agent-made choice as such; never attribute it to the user. Do not end with a request for permission to do an obvious step already authorized. Say done when the work is done.
