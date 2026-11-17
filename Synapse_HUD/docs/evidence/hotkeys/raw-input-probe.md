# Hotkeys and Raw Input: the hotkey's own key-down never arrives (PR 249 review A)

VM `synhud-hkraw`, forked from `synhud-win150` (150%, text size 110), commit 1a2c78d8's build running hidden through
`fresh.sh`, Synapse_Overlay not running. The VM has since been removed.

## The fix as briefed, in the VM (`tests/vm_host/host/hotkeyreal.sh`)

Ctrl+Alt+Backspace twice and Ctrl+Alt+Enter twice on QEMU's keyboard, each followed by a SendInput copy from inside the
guest (`fakekeys.py`). Nothing hid and edit mode never came on, for the real presses or the faked ones. Window rects
were the same after every step, and the screendumps are byte-identical (`hk-hide1.png` is the one kept). host.log:

```
2026-11-16 17:24:40 hotkey hide: ignored: no key-down of its key came from the keyboard
2026-11-16 17:24:47 hotkey edit: ignored: no key-down of its key came from the keyboard
```

Those are the first real presses being refused. Later refusals were not logged again, by design.

## What Raw Input sees (`tests/vm_host/keyprobe.py`, `keyprobe1.log`)

A separate process holding Ctrl+Alt+F9 and watching the keyboard with the HUD's own `watch_keyboard`, with reports read
the same way as `key_report`. First F9 was pressed on QEMU's keyboard, then the same keys were faked with SendInput:

```
1 input type 1 vk 0x11 flags 0x0 make 0x1d device 65599 ...   Ctrl down, keyboard
2 input type 1 vk 0x12 flags 0x0 make 0x38 device 65599 ...   Alt down, keyboard
3 hotkey id 1 lparam 0x780003 ... input waiting False
4 input type 1 vk 0x78 flags 0x1 make 0x43 device 65599 ...   F9 UP, keyboard (no F9 down)
5,6                                       Alt up, Ctrl up, keyboard
7 hotkey id 1 lparam 0x780003 ... input waiting True          SendInput: WM_HOTKEY taken before its raw input
8 input type 1 vk 0x11 flags 0x0 make 0x0 device None ...     Ctrl down, no device
9 input type 1 vk 0x12 flags 0x0 make 0x0 device None ...     Alt down, no device
10 input type 1 vk 0x78 flags 0x1 make 0x0 device None ...    F9 UP, no device (no F9 down)
11,12                                     Alt up, Ctrl up, no device
```

- Raw Input does tell the two apart: QEMU's keyboard reports carry a device handle and SendInput's carry none.
- Windows never sends a Raw Input report for the key-down that makes a hotkey, real or faked. Only that key's key-up
  arrives, after WM_HOTKEY. A check on the hotkey key's own key-down therefore has nothing to look at.
- Order: for a real press, the modifiers' raw key-downs come before WM_HOTKEY. For SendInput, WM_HOTKEY is taken from
  the queue first and the raw reports wait behind it (the drain before judging reads them).
