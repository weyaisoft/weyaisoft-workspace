# Evidence: Windows VM and window-flag spikes (IMP-0002, IMP-0003)

All three spikes ran on 2026-11-14/15 in Windows VMs on linux-host, never on the owner's PC.

## IMP-0002: a Windows VM on linux-host

Cua's `windows` image (Windows Server 2022 Standard Evaluation, Node 22.14, Git 2.47, Python 3.12) worked end to end in
VM `synhud-win-1`, driven over ssh:

- (a) it booted to a desktop at 1280x800
- (b) `cua sb exec -i NAME -- powershell.exe ...` returned output and the exit code asked for (7)
- (c) `cua sb cp` in and out kept a 1 MiB file's SHA-256 the same
- (d) `cua sb screenshot` returned screenshots the agent looked at
- (e) `cua do click` and `type` opened Notepad and typed into it, checked by a screenshot after each action
- (f) Node 26.13.1 downloaded, checked against SHASUMS256.txt, ran, and returned exit code 5
- (g) `cua sb rm --force` removed the VM

Measured: 258 s from the first create to desktop-ready, including a 6.99 GB image pull. QEMU used 8.1 GiB of host RAM.
The cached image (5.6 GiB) stays on the host.

Quirks: the plain form of `cua sb exec` fails on Windows. Backslashes are stripped, inline quotes get mangled, a click
that moves focus can exit 1 even when it worked, and the image opens two console windows at boot.

## IMP-0003 first pass: the window flags on Chromium (Electron 45.3.2, koffi 3.3.8)

In VM `synhud-win-3`:

- the window never took focus (the foreground stayed on Notepad and typing kept arriving)
- it was missing from in-guest captures, while a QEMU screendump showed it drawing
- clicks passed through to the window beneath
- it had no Alt+Tab or taskbar tile
- a text field focused only on click, and the previous foreground came back afterwards

What the spike established:

- `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` must be set once, before the window is layered. It fails after
  layering.
- Turning click-through off removes only `WS_EX_TRANSPARENT`.
- Focus has to be controlled by the host's focusable setting, not only by `WS_EX_NOACTIVATE`.
- Software rendering is correct with per-pixel transparency. The GPU path was not tested in the VM.

Plan change: the owner wants the old overlay's stack (Python, pywebview, WebView2), so IMP-0003 re-proves these flags on
WebView2. Synapse_Overlay already runs that stack on his PC's GPU.

## IMP-0003: the window flags on WebView2 (the old overlay's stack)

In VM `synhud-win-6` (Windows Server 2022, 1280x800): CPython 3.12.8 in a venv with the old overlay's exact pins
(pywebview 6.2.1, pythonnet 3.2.1, clr_loader 0.3.1, bottle 0.13.4, proxy_tools 0.1.0), WebView2 runtime
157.0.4341.60 (installed from Microsoft's Evergreen bootstrapper, signature valid), and Synapse_Overlay's
`host/patch.py` copied unchanged (its no-activation build of pywebview). The window is a frameless WinForms form with a
see-through page (black back colour, DWM blur-behind over an empty region, `WEBVIEW2_DEFAULT_BACKGROUND_COLOR=00000000`).

The host's order, through ctypes on the form's handle before it is ever shown:

1. `SetWindowDisplayAffinity(hwnd, 0x11)` while the window is not layered: returned 1, read back `0x11`.
2. `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_TRANSPARENT`: ex style `0x8010000` -> `0x80900a0`.
3. `SetWindowPos(HWND_TOPMOST, SWP_NOACTIVATE)`: ex style `0x80900a8`, affinity still `0x11`.
4. `ShowWindow(SW_SHOWNOACTIVATE)` when the page posts that it is ready.

Scene: ClickTarget (a form that logs every mouse-down) at (40,120), Notepad at (640,120) in front, the spike window at
(150,200) over ClickTarget. Input came from a script inside the guest (`SetCursorPos`, `mouse_event`, `keybd_event`),
never from cua's click, and a guest logger recorded the foreground window and Notepad's text. Each result below is from
the final run (run 5); runs 1 to 4 found the harness problems listed at the end.

| Point | Result | Evidence |
| --- | --- | --- |
| 1. Never takes focus when shown or clicked through | Pass | Foreground `Notepad` before and after the show; typing `r5-created.` landed in Notepad. A click passed through to ClickTarget made ClickTarget the foreground, never the spike window. |
| 2. Missing from a screen capture | Pass | The QEMU screendump shows the card; cua's in-guest screenshot and a GDI `CopyFromScreen` capture show ClickTarget's colour `(255,230,200)` where the card is. Control: affinity set *after* layering returned 0 (error 8) and the capture showed the card's `(194,24,91)`. |
| 3. Flags, topmost, shown without activation | Pass | Ex style `0x80900a8` (NOACTIVATE, TOOLWINDOW, LAYERED, TRANSPARENT, TOPMOST), no `WS_EX_APPWINDOW`, affinity `0x11`. See-through corners and the 50% strip drew correctly while layered, with no `SetLayeredWindowAttributes`. |
| 4. Click-through, and off | Pass | On: a click on the card at (350,330) reached ClickTarget (its click 6). Off (only `WS_EX_TRANSPARENT` removed, ex `0x8090088`): a click on the card at (350,370) reached the page (`mousedown` on `card`, "clicks 1"), ClickTarget logged nothing new, the foreground stayed Notepad and `r5-cardclick.` landed there. Ten on/off toggles with no affinity re-apply left affinity `0x11` and the window still out of captures. |
| 5. No Alt+Tab tile | Pass | With Alt+Tab held, the QEMU screendump shows tiles for Notepad, ClickTarget and three consoles only. No taskbar button either. |
| 6. Text field focus only on hover and click; foreground given back | Pass | Hover alone cleared `WS_EX_NOACTIVATE` with the foreground unchanged; leaving set it again. Hover and click: the window took the foreground and `hello` went into the field, not Notepad. Enter blurred it, the host set `WS_EX_NOACTIVATE` and `SetForegroundWindow(Notepad)` returned true; `r5-back.` landed in Notepad. |

Notepad's text at the end of the final run: `...r5-created.r5-cardclick.r5-back.`, with no `hello`.

Screenshots and logs are in ignored scratch, not in Git, under `temp/spike-webview2/`. It holds the spike (`spike.py`,
`page.html`, `patch.py`, `ps/`, `host/`) and the paired screenshots `shots/5N-<step>-cua.png` and
`shots/5N-<step>-qemu.png`: 50 created, 51 Alt+Tab, 52 click-through on, 53 click-through off, 54 after the toggles,
55 typing in the field, 56 after the give-back, 57 the affinity-after-layering control. It also holds the GDI captures
`logs/cap50-created.png`, `logs/cap53-ct-off.png` and `logs/cap57-order-after.png`, the logs `logs/main-before.log`,
`logs/main-after.log`, `logs/fg.log` and `logs/clicks.log`, and the run transcripts `run2.out` to `run5.out`.

What WebView2 adds to the Chromium result:

- **A click on a non-field part moves page focus into the text field.** With click-through off, clicking the card gave
  Win32 focus to the WinForms WebView2 control (CBT: `WindowsForms10` -> `Chrome_WidgetWin_0` -> `Chrome_WidgetWin_1`)
  without activating the window. The page then reported focus on the field (`lastDown: card`) while Notepad kept the
  keyboard. Taken at face value the field counted as focused, so leaving it never set `WS_EX_NOACTIVATE` again and the
  window stayed activatable (run 3). The fix that held: the host counts a field as focused only while its window is the
  foreground, and blurs a page focus that arrives without it (`page focus WITHOUT the foreground ... -> blur it`). The
  old overlay's page also decides from `document.activeElement`, so it may have the same fault. This was not checked
  there.
- **A hidden page gets no animation frames.** A first message sent from `requestAnimationFrame` never arrived while the
  window was hidden, so the window was never shown. The page now posts it directly.
- `SetWindowDisplayAffinity` after layering fails on WebView2 too (error 8), so the order in ARC-0011 holds.

Harness problems found on the way (none in the window host):

- Cua's `windows` alias refused to start: with telemetry on, cua passes environment variables into the sandbox, which
  it does not support for Windows guests. `CUA_TELEMETRY_ENABLED=off` fixed it. Creating from the cached image's digest
  instead booted a guest with no network (cua treated it as a Linux image: cloud-init disk, virtio NIC), so cua could
  never reach it.
- Cua's Windows image has no WebView2 runtime; it was installed in the guest.
- `SetForegroundWindow` from a cua exec is refused once another app has taken the foreground, so the harness gives
  Notepad focus with a real in-guest click on its title bar.
