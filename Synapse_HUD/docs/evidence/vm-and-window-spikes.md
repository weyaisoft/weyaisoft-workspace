# Evidence: Windows VM and window-flag spikes (IMP-0002, IMP-0003 first pass)

Both spikes ran on 2026-11-14/15 in Windows VMs on linux-host, never on the owner's PC.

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
