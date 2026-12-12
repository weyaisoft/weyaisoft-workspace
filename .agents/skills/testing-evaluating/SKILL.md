---
name: testing-evaluating
description: Select and run scoped checks, evaluate changes fairly and report evidence through the actual consumer.
---

# testing-evaluating

Author: gpt-6.1-sol, on behalf of Owner/Author.

Root and explicit project/session rules govern this procedure. Read project-specific additions before acting.

1. State the behavior/question, consumer, baseline and acceptance before running. Follow project full-suite restrictions; full runs require an explicit request or an explicitly agreed plan.
2. Pick named tests that assert changed behavior, including affected existing checks. A shared fixture does not automatically put every suite in scope.
3. Fail fast. Fix and rerun the failing case before the affected set. A real bug gets a regression that fails without the fix. Substitute true boundaries rather than faking the subject under test.
4. Exercise actual consumers and the running copy Owner will use. Check every affected mode and the receiving/rendered surface; do not equate schema validity, tool invocation or stored output with success.
5. Validate evaluators on known passing/failing cases. Check populations, settings, generated rows, attribution of cost/time, worker isolation and exact dispatched inputs.
6. For comparisons, vary the proposed change against a comparable baseline with matched inputs/settings. Reuse retained baseline evidence only when still comparable. Do not leak answers or add unrelated arms.
7. Check activation on the first items. To evaluate a tool's effectiveness, establish that it was used; to evaluate natural discovery, report non-use as a discovery result, not an efficacy result.
8. Start with the smallest deciding run and scale only when needed. Preserve failed/mixed outcomes and account for variability and unseen cases before generalizing.
9. Report what ran and did not run, evidence, conditions, correctness, latency, resource/context costs and Owner interventions where relevant. Separate historical/replay/live results. No warning or passing fixture proves untested benefit.
10. Clean owned processes and disposable run resources on success, failure and cancellation while preserving required evidence. Announce visible/audible runs and respect project environment restrictions.
