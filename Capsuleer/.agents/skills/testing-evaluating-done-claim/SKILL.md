---
name: testing-evaluating-done-claim
description: Use when your reply is about to say something is done, fixed, working, ready, merged or complete, or that all tests pass. Says what must be true first (proven on the live path the owner uses - run it, play it, look at it, listen to it - with the running copy being the one you edited, and every item he asked for finished), with real incidents of each mistake. Not for picking which tests to run (testing-evaluating).
---

Parent: testing-evaluating. Shared: also draws on core.

# Before saying it is done

1. **Prove it where the owner will meet it.** Run the app, play the build, click the control, look at the picture,
   capture the audio. Unit tests passing is not this.
2. **The running copy is the one you edited.** A stale install, an old build or a cached mod is not your change.
3. **Every path the change touches**: each mode, each speaking path, each game, real programs not fakes.
4. **Every item asked for.** Check the whole list, not the one you worked on, and do what you said you would.
5. **Show the evidence with the claim**: the result line, the screenshot, the video. Say what you did not exercise.

## Correct and incorrect

**Said it worked without trying it** (29 bad, 2 good)
- Incorrect: "app ready, all 241 tests passed" while the changed push-to-talk key did nothing; told the
  owner the cameras worked on a child's word without seeing an image; a right-click menu
  shipped with a stray border and no way to close it; handed over a build with one ride and no riders
  without playing it; a tablet view ran a stale installed copy of the mod; quiz replies
  "answer-only" while the automatic acknowledgement still spoke; the programs dock tested only against
  fake windows.
- Correct: the implementor proved each stop condition on scratch projects "using the real fleet.py, installers and
  hook"; kept verified and unverified apart: SSH reachable but login untested.

**Claimed done with requests outstanding** (3 bad)
- Incorrect: left much of the work asked for undone; never built the Pending Orders capsule asked for; said it would do something and did nothing; called the Fleet kit ready with requested
  work outstanding.
- Correct: check every requested item before saying ready.
