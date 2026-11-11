<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Repository instructions

These rules apply to both hosts. The linked repository-rules references retain the detailed policies; they are mandatory, not optional advice. Load the named skill and relevant reference before its trigger applies. Missing skills or tools are a dependency to report, not permission to waive a rule.

## At the start of substantive work

- Use [prd-records](.agents/skills/prd-records/SKILL.md) and [repository-rules: context](.agents/skills/repository-rules/references/startup.md). Read current tasks, decisions and relevant lessons before acting. Keep project bindings and facts in the records, not copied constants.
- Use README.md as the entry point. Put maintained tools in scripts/, planning in PRD/, reusable structures in templates/, and disposable work in temp/. Ignored files are not automatically safe to delete.

## Throughout the work

- Solve the requested problem completely, correctly, securely and with appropriate checks. Preserve agreed scope, product behavior, evidence and unrelated work. Do not relabel a prototype or partial release as the finished product.
- Continue authorized, reversible work and obvious defaults without repeated permission requests. Ask only for a necessary unresolved user choice or authorization beyond the current scope. Necessary task downloads are already authorized.
- Never expose credentials, discard historical data, bypass protections, or change another project merely because this one uses it. Never launch a visible terminal, console or window; every child process starts hidden.
- Before code changes, Git operations, process launches, delegation, skill maintenance or cleanup, load [repository-rules: work and safety](.agents/skills/repository-rules/references/work.md). These details include publishing authorization, ownership, hidden launch flags and recovery.

## When planning or recording changes

- Use [prd-records](.agents/skills/prd-records/SKILL.md) and [repository-rules: planning and records](.agents/skills/repository-rules/references/records.md). Keep stable IDs, revisions, upstream reviews, exact file mappings and evidence. Record substantive requests and unfinished commitments as active tasks.
- Complete accepted PRD and architecture before release implementation. Review impact before changing upstream contracts. A hash refresh or schema pass does not establish semantic acceptance.

## When implementing or checking work

- Use the configured role: [prd-lead](.agents/skills/prd-lead/SKILL.md), [prd-developer](.agents/skills/prd-developer/SKILL.md), [prd-reviewer](.agents/skills/prd-reviewer/SKILL.md), or [prd-qa](.agents/skills/prd-qa/SKILL.md). Do not assume a team, lead role, model permission or integration exists.
- Before research or tests, load [repository-rules: verification](.agents/skills/repository-rules/references/verification.md). Run the cheapest useful check first; fail fast, fix the cause, rerun that failure, then widen. Run required repository gates.
- Before UI work, load [repository-rules: interface](.agents/skills/repository-rules/references/ui.md). Preserve layout conventions and accessibility; verify interactions in a real browser and capture the changed view. A build is not visual proof.
- Use skill-creator for skill changes and [housekeeping](.agents/skills/housekeeping/SKILL.md) for cleanup. Skills do not expand permission; follow configured delegation and resource-booking rules.

## Before sending an update

- Use [unslop](.agents/skills/unslop/SKILL.md) and [repository-rules: evidence](.agents/skills/repository-rules/references/evidence.md). Match concrete facts to this session, calculate derived values from those sources, then check the final wording again. Mark missing evidence as unknown.
- Keep prose plain and specific. Separate observed results from estimates or simulations. Preserve source data, meaningful uncertainty, units, timestamps and the recorded locale.

## At the end of a turn

- Use [turn-completion](.agents/skills/turn-completion/SKILL.md). Finish promised and outstanding authorized actions before ending, or identify the concrete blocker or user decision with evidence. Do not stop at diagnosis when the authorized fix can be completed.
- Compare the request and active tasks with actual results. State what is done, checked and blocked; retain unfinished work and preserve completed evidence in the records. Distinguish local, committed, pushed, merged and deployed states.
- End substantive updates with a concrete recommendation and a brief reason. Do already-authorized work before suggesting further work; if no further action is warranted, say so rather than inventing a task.
- When the completion hook is configured, record its evidence-linked review before the final response. Do not treat a corrective continuation as permission to stop unfinished. Respect explicit cancellation and interruption.
