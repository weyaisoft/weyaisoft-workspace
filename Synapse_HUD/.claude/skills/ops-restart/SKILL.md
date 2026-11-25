---
name: ops-restart
description: Use when stopping, killing or restarting a process, service, container or background task - kill, pkill, taskkill, Stop-Process, systemctl, docker stop or restart, TaskStop or T3's task cancel. Says what must hold first (it is yours or the owner said yes; changes are batched so one restart covers them; his config is backed up and only the app's own setting changed) and what to undo afterwards, with real incidents of each mistake. Not for servers started through fleet-server or VMs (fleet-vm).
---

Parent: ops.

# Before stopping or restarting

1. **Is it yours?** Stop only what you started or were asked to stop. Anything else needs the owner's yes, with what
   you want to stop and why. That holds for reviewers too.
   **Synapse HUD itself is the exception:** restart it whenever work needs it (after a merge or a fix it runs), with
   no ask: it is in development and restarting it is harmless (the owner, 25 November 2026). Use `.venv\Scripts\python.exe
   scripts\hud_service.py stop` then `start`, and confirm with `status` showing a port (start's "did not start" can be
   false, issue 324).
2. **One restart.** Finish every change first so a single restart covers them.
3. **Only the app's own setting.** Back up his config first; check the app works afterwards; put the old values back
   yourself if it broke, and undo side effects on his devices.
4. **Moving data a running service uses:** ask, copy, check the copy, then switch.

## Correct and incorrect

**Stopped running work that was not its own** (4 bad, 1 good)
- Incorrect: stopped the owner's trading bots without permission, the second time; stopped the live
  overlay unasked; a review stopped a process that did not belong to it.
- Correct: asked before stopping the Windows VM and benchmark proxy to move Docker storage, and checked the copies
  before switching.

**Changed the owner's settings around a restart** (4 bad)
- Incorrect: set his desktop to 4K to fit a game window; changed the Claude app's gateway setting and
  broke the app; made him restart again and again instead of batching changes; ADB
  changes made his phone show what other devices were casting.
- Correct: the app's own setting, a backup first, one restart, side effects undone.
