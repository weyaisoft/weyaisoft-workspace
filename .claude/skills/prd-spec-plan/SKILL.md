---
name: prd-spec-plan
description: Use when your reply proposes a plan, an approach, next steps, a design or an experiment for the owner to agree - before you send it. Says what to do first (read your interpretation back, check recorded decisions, results and earlier tries, start with the smallest check that decides, change only the app's own settings) and what to leave out (cost and call counts, things already tried), with real incidents of each mistake. Not for writing the planning records themselves (prd-spec).
---

Parent: prd-spec. Shared: also draws on testing-evaluating, fleet-memory, ops, debugging and core.

# Before proposing a plan

1. **Read it back.** Restate what you understood the owner to want, in plain numbered points, and wait for a yes
   before building. Chase a read-back that got no answer.
2. **Look it up first.** Check recorded decisions, project memory, docs and earlier projects for results and tries
   that settle the point. Keep a list of what has been tried and ruled out, and read it before proposing.
3. **Smallest deciding check first.** One run per arm on the same items before 120 runs. Check the inputs and that
   the figures are plausible on a few items before the full run; stop once the answer is known.
4. **Test design.** A written plan; every mode the work covers; no answer leaked to the agent under test.
5. **Change only the app's own setting.** Back up the owner's config first, batch changes so one restart covers
   them, and undo side effects yourself.
6. **Leave cost out.** Never raise cost, token use or call counts as a concern, and never decide spending for him.

## Correct and incorrect

**Built on a guess instead of reading back** (9 bad, 4 good)
- Incorrect: asked to make a bar "the same" as the strip, copied only its style; put the visualiser on the
  phone when the owner said the small screen; a 5,449-line starter with new commands nobody asked for,
  closed unmerged; a requested feature read back but never built and the yes never chased.
- Correct: read issue 177 back and waited for a yes; "since I got the visualiser wrong last
  time", settled two points before designing; read the skill-category plan back before mining.

**Proposed again what was already recorded or tried** (10 bad)
- Incorrect: re-ran a day of experiments to rediscover what the project docs recorded; proposed a
  headset rule against the agreed design; planned to re-prove what the DLSS5 project had proven; quoted a limit the owner had lifted the day before; proposed a WebView2 flag it had
  already added.
- Correct: search memory, records and earlier projects before proposing.

**Planned big where small decides** (10 bad)
- Incorrect: 120 runs where one run per header would decide it; a benchmark run without
  checking what the scout fed the agents, and the scout caused the regression; about 16 million tokens
  spent when the first four reports showed the tool unused; a week of experiments on stale readings.
- Correct: the smallest deciding run, inputs checked on a few items, then scale.

**Test designs that proved nothing** (3 bad)
- Incorrect: a pilot that told the agent everything; arms run without a written plan.
- Correct: written plan, every mode, nothing leaked.

**Changed the owner's settings to make the plan work** (4 bad)
- Incorrect: set his desktop to 4K to fit a game window; changed the Claude app's gateway setting and
  broke the app; made him restart an app again and again instead of batching.
- Correct: the app's own setting, a backup first, one restart.

**Raised cost** (3 bad)
- Incorrect: raised the cost of eval model calls as a concern; told other repos what they could
  spend.
- Correct: cost is the owner's call; leave it out of the plan.
