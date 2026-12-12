---
name: debugging
description: Find an observed failure's cause before changing behavior or checks.
---

# debugging

Author: gpt-6.1-sol, on behalf of Owner/Author.

Root and explicit project/session rules govern this procedure. Read project-specific additions before acting.

1. Reproduce the smallest failing case at the actual boundary and preserve relevant inputs, source revision and outcome.
2. Separate implementation defects from source/label errors, extraction errors and experiment-design defects.
3. Form a discriminating hypothesis and run the smallest useful check. Inspect current configuration and published answers before repeating guesses.
4. Fix the mechanism and add the relevant fails-before/passes-after regression. Do not relax acceptance or introduce arbitrary caps to hide the cause.
5. Rerun the failure, then affected checks. Keep remaining uncertainty and failed attempts explicit, and clean disposable diagnostics when no longer needed.
