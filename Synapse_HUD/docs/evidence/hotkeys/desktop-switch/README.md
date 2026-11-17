# Hotkeys let go of held modifiers when Windows switches desktop (PR 249 review A, 3ae0d153)

The fix under proof: after Ctrl+Alt+Del, Win+L or a UAC prompt the keys let go on the secure desktop never send their
key-ups to the HUD, so Ctrl and Alt could stay marked as held on a keyboard and a later faked final key would count.
3ae0d153 clears the held modifiers on `EVENT_SYSTEM_DESKTOPSWITCH` (`Hotkeys.switched()` in
`synapse_hud/host/win32.py`).

## Set-up

- VM `synhud-hkdesk`, forked from the stopped base `synhud-win150` with `tests/vm_host/host/fork.sh` (150%, text size
  110), run on 17 November 2026 from 03:00 to 03:25 UK time. It has since been removed. The guest clock in the log lines
  below runs 8 hours behind UK time (19:01 in the log is 03:01 UK).
- Builds, each started hidden with `fresh.sh` after `./g.sh run pip` (requirements changed since the base was baked):
  - **fixed**: 3ae0d153 with two temporary probe log lines added in the VM copy only, never committed: one in
    `switched()` (`probe: desktop switch event, held before [...]`) and one in `key()` for each Ctrl, Alt, Shift or Win
    report (`probe: key NAME down|up device|injected`). Nothing else changed.
  - **pre-fix**: c7a5132a, unchanged.
- Guest changes, in this throwaway fork only: the Docker account's password blanked (password policy relaxed first) so
  a locked session can be unlocked without typing or reading a password; for the UAC probe, UAC switched on (the base has
  `EnableLUA` 0) and the guest rebooted.
- Hide everything's key is Ctrl+Alt+Backspace. Hardware keys go through QEMU's keyboard (`qclick.py --keys`,
  `qkeyseq.py` for keys held across a switch). The attack is `fakekeys.py 11 12 08 --hold 11 12`: SendInput Ctrl down, Alt
  down, Backspace down and up, with the Ctrl and Alt key-ups held back; `fakekeys.py --up 11 12` lets them go afterwards.
- Steps 2 to 5: `tests/vm_host/host/deskswitch.sh VM PREFIX cad winl held real`, which restarts the HUD before each step
  (a refused press is logged once per key until that key is pressed for real). Window rects are device pixels from
  `rects.py`; docks hidden means every dock at -32000,-32000.
- Win+L unlock: the fork's credential screen after Ctrl+Alt+Del draws blank, so `unlock.sh` restarts LogonUI in the
  guest, sends Ctrl+Alt+Del and clicks Switch user, which signs the blank-password account back in.
- UAC: `uacprobe.sh` has a not-elevated task in the signed-in session ask to run Notepad as administrator; Esc answers
  No.

## Results

| Step | What was done | Expected | Seen | Pictures |
|---|---|---|---|---|
| 1a | Ctrl+Alt+Del on QEMU's keyboard, then Esc | event going and coming back | fired both ways, twice (19:01:59 and 19:02:03; 19:04:06 and 19:04:10) | `p1-cad-secure.png`, `p1-cad-back.png` |
| 1b | Win+L on QEMU's keyboard, then unlock | event going and coming back | fired going (19:05:16, 19:09:27, 19:13:43, 19:16:37) and coming back (three events each time: 19:08:51-52, 19:11:35, 19:14:01, 19:16:55) | `p1-winl-locked.png`, `p1-winl-signin.png`, `p1-winl-back.png` |
| 1c | UAC prompt, then Esc (No) | event going and coming back | fired both ways (19:23:01 and 19:23:08) | `uac-prompt.png`, `uac-back.png` |
| 2, fixed | Ctrl+Alt+Del (one quick press), Esc, faked press | ignored, docks unchanged | ignored, docks unchanged | `fix-cad-secure.png`, `fix-cad-fake.png` |
| 2, pre-fix | the same on c7a5132a | the faked press works (the bug) | **ignored, docks unchanged**: this press does not set the bug up (below) | `old-cad-fake.png` |
| 3, fixed | Win+L, unlock, faked press | ignored, docks unchanged | ignored, docks unchanged | `fix-winl-locked.png`, `fix-winl-back.png`, `fix-winl-fake.png` |
| 4, fixed | Ctrl and Alt held on QEMU's keyboard into Ctrl+Alt+Del, let go on the secure desktop, Esc, faked press | ignored, docks unchanged | ignored, docks unchanged; the switch found Ctrl and Alt held and cleared them | `fix-held-fake.png` |
| 4, pre-fix | the same on c7a5132a (added: step 2 could not show the bug) | the faked press works | **the faked press hid every dock** | `old-held-fake.png` |
| 5, fixed | Ctrl+Alt+Backspace on QEMU's keyboard, twice | hides, then shows | hid every dock, then showed them | `fix-real-hide.png`, `fix-real-show.png` |

At rest before each run: `fix-rest.png`, `old-rest.png`.

**Why step 2 cannot show the bug.** QEMU's Ctrl+Alt+Del presses the three keys and lets go of them about 0.1 s later.
The HUD gets the Ctrl and Alt key-ups before Windows switches desktop (step 1a's probe lines below), so nothing is left
held and c7a5132a refuses the faked press too. Step 4 holds Ctrl and Alt for 3 s on the secure desktop and lets go there;
no key-up reaches the HUD, the pre-fix build counts the faked press, and the fixed build does not. Step 3 (Win+L) has the
same limit: Win+L does not press Ctrl or Alt, so the attack after it would be refused without the fix too. Its value is
step 1b, that the switch both ways reaches the hook.

## host.log lines

Step 1a, fixed build (second run, with the key probe):

```
2026-11-16 19:04:06 probe: key Ctrl down device
2026-11-16 19:04:06 probe: key Alt down device
2026-11-16 19:04:06 probe: key Alt up device
2026-11-16 19:04:06 probe: key Ctrl up device
2026-11-16 19:04:06 probe: desktop switch event, held before []
2026-11-16 19:04:10 probe: desktop switch event, held before []
```

Step 1b, fixed build (the first unlock was found by hand; the second used `unlock.sh`'s steps):

```
2026-11-16 19:05:16 probe: key Win down device
2026-11-16 19:05:16 probe: key Win up device
2026-11-16 19:05:16 probe: desktop switch event, held before []
2026-11-16 19:08:51 probe: desktop switch event, held before []
2026-11-16 19:08:51 probe: desktop switch event, held before []
2026-11-16 19:08:52 probe: desktop switch event, held before []
2026-11-16 19:09:27 probe: key Win down device
2026-11-16 19:09:27 probe: key Win up device
2026-11-16 19:09:27 probe: desktop switch event, held before []
2026-11-16 19:11:35 probe: desktop switch event, held before []
2026-11-16 19:11:35 probe: desktop switch event, held before []
2026-11-16 19:11:35 probe: desktop switch event, held before []
```

Step 1c, fixed build, after the reboot with UAC on:

```
2026-11-16 19:23:01 probe: desktop switch event, held before []
2026-11-16 19:23:08 probe: desktop switch event, held before []
```

Steps 2 to 5, fixed build (`deskswitch.sh synhud-hkdesk fix cad winl held real`; the faked Ctrl and Alt reports,
`probe: key Ctrl|Alt down|up injected`, left out):

```
2026-11-16 19:16:07 probe: key Ctrl down device
2026-11-16 19:16:07 probe: key Alt down device
2026-11-16 19:16:07 probe: key Alt up device
2026-11-16 19:16:07 probe: key Ctrl up device
2026-11-16 19:16:07 probe: desktop switch event, held before []
2026-11-16 19:16:11 probe: desktop switch event, held before []
2026-11-16 19:16:15 hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)
2026-11-16 19:16:37 probe: key Win down device
2026-11-16 19:16:37 probe: key Win up device
2026-11-16 19:16:37 probe: desktop switch event, held before []
2026-11-16 19:16:55 probe: desktop switch event, held before []
2026-11-16 19:16:55 probe: desktop switch event, held before []
2026-11-16 19:16:55 probe: desktop switch event, held before []
2026-11-16 19:17:00 hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)
2026-11-16 19:17:23 probe: key Ctrl down device
2026-11-16 19:17:23 probe: key Alt down device
2026-11-16 19:17:23 probe: key Alt down device
2026-11-16 19:17:23 probe: key Alt down device
2026-11-16 19:17:23 probe: desktop switch event, held before ['Alt', 'Ctrl']
2026-11-16 19:17:28 probe: desktop switch event, held before []
2026-11-16 19:17:31 hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)
2026-11-16 19:17:53 probe: key Ctrl down device
2026-11-16 19:17:53 probe: key Alt down device
2026-11-16 19:17:53 probe: key Alt up device
2026-11-16 19:17:53 probe: key Ctrl up device
2026-11-16 19:17:53 hotkey hide: done
2026-11-16 19:17:55 probe: key Ctrl down device
2026-11-16 19:17:55 probe: key Alt down device
2026-11-16 19:17:55 hotkey hide: done
2026-11-16 19:17:55 probe: key Alt up device
2026-11-16 19:17:55 probe: key Ctrl up device
```

Steps 2 and 4, pre-fix build (`deskswitch.sh synhud-hkdesk old cad held`; the 19:20:11 press is the real one that
showed the docks again):

```
2026-11-16 19:19:37 hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)
2026-11-16 19:20:08 hotkey hide: done
2026-11-16 19:20:11 hotkey hide: done
```

Window rects after each faked press were every dock in place (`hud.control: [494, 18, 768, 66]`, ...) except the
pre-fix step 4, where every dock was at -32000,-32000; after step 5's first real press every dock was at -32000,-32000
and after the second every dock was back.

## Not exercised

- A real keyboard on a real PC: QEMU's keyboard is a device in the guest, the same as earlier hotkey proofs.
- The plain Win+L unlock with a password: the fork's credential screen draws blank, so the unlock went through
  `unlock.sh`. The switch back fired with both unlock paths tried.
- Windows 11 (the VM is Windows Server 2022, build 20348).
