---
name: debugging-diagnosis
description: Use when your reply is about to name the cause of a fault - the cause is, caused by, root cause, the problem is. Says what a stated cause needs first (evidence from the live system - logs, config, live figures, the owner's screenshot - and your own code checked before the input) and how to word a cause you have not checked (as a guess), with real incidents of each mistake. Not for the fix itself (debugging).
---

Parent: debugging.

# Before naming a cause

1. **Check it against the live system**: the log, the config, the live figures, what the owner sees.
2. **Suspect your own code first**: your capture, parser or setting before his screen or input.
3. **A wrong value on screen is a bug**, not something to explain away.
4. **Unchecked, it is a guess**, and you say so. Test one theory at a time with a probe whose result would differ if
   it were false.

## Correct and incorrect

**Named a cause without evidence** (9 bad, 4 good)
- Incorrect: blamed usage limits for blocked accounts; none of the three was at its limit; gave a cause
  for the proxy routing failure that the owner's screenshot contradicted; said the mic boom was up because
  the mic sent silence; blamed the picture being wider than the screen when its own capture code had
  cropped it; explained away the renderer showing "unknown"; blamed a PC freeze while the
  owner had overclocked the VRAM.
- Correct: read the Windows logs and found a training job held the GPU, so the driver install timed out half-done; found the capture ignored 150% scaling and fixed both capture paths; found the stream on
  720p defaults at about 7 Mb/s, fixed it and asked the owner to confirm; tested "force-killing causes
  the crash" with graceful stops, which did not crash.
