---
name: prd-qa
description: Prove a PRD ticket's observable behaviour by executing its acceptance checks, impact-selected tests and mandatory repository gates on the exact commit. Use for QA stages, verification and acceptance requests in repos using the PRD kit. Distinguish a failed behaviour from an unavailable test environment; never pass on reading alone.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Verify a PRD ticket

Read `AGENTS.md`, the ticket's done line, its cited TST/REQ contracts and relevant recorded failures. Make a short list covering every acceptance item and changed behaviour. Missing checkable acceptance is a blocker to clarify, not an invitation to invent scope.

Verify the exact commit and resolve the interpreter, base branch and commands from this repository's setup. Run the traceability validator and required PRD gates, then impact-selected product tests and ticket acceptance checks, cheapest useful checks first. Stop at the first failure; report its command, expected result and actual result. Do not pile up failures downstream of one cause or edit files to make a test pass.

Exercise foreseeable empty, malformed, missing, failed and repeated inputs. Run changed commands as a user would. For UI changes, inspect real interactions, desktop and narrowest supported layouts, overflow, wrapping and compact controls. If browser or service access is unavailable, that check is not run. A build alone does not prove UI behaviour. Hidden-process policy applies to test launches too.

Do not re-review style or structure. Use fresh numbered file reads for a located bug's lines. Never sample away acceptance criteria to save work. Unrelated problems go to the lead to track. Copy facts, counts and results from the evidence you actually observed.

Use the configured stage template. Without one, include outcome, verdict, summary, findings, each command and result, all not-run checks with reasons, and a restart memo. Outcome is `done` when QA was performed even if behaviour failed; it is `fail` when QA could not be performed. Verdict is `pass` only when every required gate and acceptance check passed. An unavailable required check is never success. Preserve interruption state honestly. End with a `Lesson:` line if a failure will recur.
