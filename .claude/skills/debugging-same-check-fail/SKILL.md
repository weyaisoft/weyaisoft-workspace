---
name: debugging-same-check-fail
description: Use when the same check, test or symptom fails again after a fix, when a second fix has failed, when a review fails again on the same kind of finding, or when the owner reports the same fault again. Says to stop fixing and establish the cause, take the owner's observation as evidence, rerun only the failures, stop on a regression and report what ran, with real incidents of each mistake. Not for the first look at a new fault (debugging).
---

Parent: debugging. Shared: also draws on testing-evaluating. Until a hook counts repeated failures, these lessons are
also always-on in the parents.

# When the same check fails again

1. **Two failed fixes: stop.** Write the premise they share in one sentence, find an observation that would differ if
   it were false, and make it. No third fix until then.
2. **The owner's observation is evidence.** If he says it is on or tested, look for another cause; look at his
   screenshot before changing anything.
3. **A review failed again on the same kind of finding?** The fixes are closing reported cases one at a time. Find
   what the cases share and change the mechanism so the whole class closes, then say so in the handover.
4. **Rerun only the failures**, stop on a regression and fix it first; stop scaling once the small case fails.
5. **End with a verdict**: what ran, what failed, what did not run.

## Correct and incorrect

**Kept fixing without a cause** (4 bad)
- Incorrect: guessed over five requests at why panels showed in Alt+Tab before finding the WebView2 tabs;
  answered a frozen listener with an auto-restart watchdog; one ghosting fix after another, "0 progress"; left a resolution reset unfixed after three reports.
- Correct: after two failed fixes, test the premise.

**Fixed reported cases one by one while reviews kept failing** (4 bad, 1 good)
- Incorrect: lint boundary rules failed three review rounds, each fix closing only the reported path spellings
  (b-192); a key-file tracked check failed four rounds, each closing one case (symlink, case fold, ignorecase,
  enclosing repo) (b-193); one gap-closing test failed three rounds running, each finding another hiding place
  (b-194); a session sweep failed five rounds on another local name for the same object (b-195).
- Correct: after the third failed round the lead changed the mechanism of the lint boundary instead of adding
  spellings, and the class closed (b-205).

**Overruled the owner's observation** (3 bad)
- Incorrect: insisted USB debugging was off after the owner turned it on; re-checked settings as if his
  tested result were wrong; changed UI scale blind before looking at his screenshot.
- Correct: take it as fact and look elsewhere.

**Did not fail fast** (5 bad)
- Incorrect: fixed one failing test per full-suite run for 2 h 40 min; reran all tests one at a time
  instead of only the failures; kept evaluating after epoch 2 regressed; planned 50,000 and
  100,000 runs after the 10,000 run failed; ended a QA turn without a verdict.
- Correct: rerun only failures, stop on regression, report what ran.
