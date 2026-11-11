---
name: turn-completion
description: Before ending a turn, reconcile the user request, active tasks and promised actions with actual execution evidence; finish authorized work, or give a concrete blocker or required user decision. Use after substantive work and whenever a Fleet completion hook rejects stopping. Do not use it to expand scope, override cancellation, or ask permission for an obvious authorized step.
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Finish the turn without dropping the work

Read the latest request and the active task record, including unfinished commitments from earlier turns. A new message normally adds or steers work; it does not silently cancel it. Complete runnable authorized actions before writing the final response. A recommendation is not a substitute for doing work already authorized.

Check every promise made during the turn, not only the final sentence. Match completion to actual tool results after the action was requested or promised. A passing unrelated command, an agent assertion, a heading, or updated tracking files is not proof that the promised action happened. Read the complete result, including all content blocks.

If blocked, establish the specific cause and keep doing independent authorized work. Stop only for an observed blocker, a necessary user decision, completion, or a user instruction to stop. Do not manufacture blockers, reduce agreed scope, or bypass a hook. An interruption must not be turned into automatic continuation.

Before sending the final answer, use unslop, recheck its facts against this run, and state what is done, checked, and blocked. End substantive updates with a concrete recommendation and its reason. If nothing further is warranted, say so instead of inventing a task. Keep this proportionate: a direct question need not become a project report.

When Fleet completion is configured, follow [the review protocol](references/review.md). It validates evidence provenance and catches explicit future commitments, but it is not an independent semantic judge. You remain responsible for covering the whole request, matching evidence to each action, and preserving scope.
