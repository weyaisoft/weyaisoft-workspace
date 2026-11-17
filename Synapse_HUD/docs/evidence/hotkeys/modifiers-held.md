# Hotkeys count only while their modifiers are held on a keyboard (PR 249 review A)

VM `synhud-hkmod`, forked from the stopped base `synhud-win150` (150%, text size 110) with `tests/vm_host/host/fork.sh`,
this branch's build (7ef710ba) running hidden through `fresh.sh`, no Synapse_Overlay process (checked with
Get-CimInstance before the run). `tests/vm_host/host/hotkeyreal.sh synhud-hkmod hkmod`: each key pressed twice on QEMU's
keyboard (a device in the guest), then once with SendInput from a program in the guest (`fakekeys.py`). The VM has since
been removed.

| Step | What was pressed | Window rects after (device px) | Screenshot |
|---|---|---|---|
| at rest | nothing | every dock at its place | `modheld/hkmod-rest.png` |
| 1a | Ctrl+Alt+Backspace, QEMU keyboard | every dock at -32000,-32000 (hidden) | `modheld/hkmod-hide1.png` |
| 1b | Ctrl+Alt+Backspace, QEMU keyboard | every dock back at its place | same bytes as `hkmod-rest.png` |
| 2 | Ctrl+Alt+Backspace, SendInput (6 of 6 inputs taken) | unchanged | `modheld/hkmod-hidefake.png` (same bytes as rest) |
| 3a | Ctrl+Alt+Enter, QEMU keyboard | docks grow by their edit title bars (66 to 114 high) | `modheld/hkmod-edit1.png` |
| 3b | Ctrl+Alt+Enter, QEMU keyboard | back to 66 high | same bytes as `hkmod-rest.png` |
| 3c | Ctrl+Alt+Enter, SendInput (6 of 6 inputs taken) | unchanged | `modheld/hkmod-editfake.png` (same bytes as rest) |

host.log, the HUD's hotkey lines in full (guest clock):

```
2026-11-16 17:56:40 hotkey hide: done
2026-11-16 17:56:43 hotkey hide: done
2026-11-16 17:56:46 hotkey hide: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)
2026-11-16 17:56:48 hotkey edit: done
2026-11-16 17:56:51 hotkey edit: done
2026-11-16 17:56:53 hotkey edit: ignored: Ctrl and Alt not held on a keyboard (pressed by a program)
```

No "keyboard cannot be watched" line: Raw Input was registered. The first attempt's evidence (a check on the hotkey
key's own key-down, which refused real presses too) is `raw-input-probe.md`.
