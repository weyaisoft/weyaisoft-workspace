# Scene capture, scene snapshot and what the scene withholds

## Decision: scene_capture follows the capture mode (issue 295 item 5)

The lead's decision, as implemented on hud/scene-capture-mode: scene_capture takes a real screen picture of the area
round the docks, including whatever other apps show there, so it is a screen capture under REQ-0046's capture modes.
It runs only while the active mode allows the screen capture or the region capture and that capture is switched on
(either one: each covers a picture of part of the screen). It is checked through the modes code as a capturing service
checks it (`Modes.active`, what `mode_active` answers), under the capture lock right before any window is let into
screen captures. When neither is on, it refuses before any window is let in, naming the active mode and the captures
it needs (config.scene_capture `words.mode_off`; the captures are its `captures` field); an agent can wait on
`mode_active` for a mode that has one on. When the active mode cannot be confirmed (`mode_active` would refuse, the
modes store or the mode list missing, an error, or no modes kept in this service) it refuses too (`words.mode_unknown`),
as REQ-0046 says a service must. The override does not change this: REQ-0046 lets services keep captures while it is
on, not run captures the mode has off. scene_snapshot is not a screen capture and runs in every mode: each window is
pictured by its own WebView2 (DevTools `Page.captureScreenshot` from the page's own surface, host.py `page_png`), which
never reads the screen or another app's content.

Read from `D:\Projects\Synapse_Overlay` at master `885a329`. Paths below are relative to that repo. No button: these are
agent tools (scope `scene`), with the rule on what the scene and a part's self-description never return. REQ-0048 in
this repo; archive REQ-0044, REQ-0049, ARC-0031, ARC-0036 there.

## 1. What the owner sees and does

Nothing, unless he is recording his screen. An agent calls `scene_capture`: for about a quarter of a second plus the
grab, the overlay's windows are let into screen captures, one picture is taken of the area its visible parts cover
(24 px round them, inside the monitors), and they are kept out again. A screen recording running at that moment could
show them. If the agent's service never says it is done, the host keeps them out again by itself after 3 s.
`scene_snapshot` changes nothing on screen at all: each window's own browser draws its picture.

## 2. Behaviour

### scene_capture (service side)

```
CONSTANTS (scene.py:50-53)
  CAPTURE_MARGIN   = 24     # px round the parts
  CAPTURE_SETTLE_S = 0.25   # after the windows are let in, before the grab: the compositor redraws
  CAPTURE_KEEP     = 20     # pictures kept
  CAPTURE_LOCK               # one picture at a time: two would end each other's lift

capture(hub, folder, grab=_grab, clock=time.time):                       # scene.py:274-324
  host = hub.display.host
  if folder is None or host has no capturable: SceneError "pictures are not available in this service"
  drawn = every part on screen now                                       # _now, scene.py:166-174
  if none: SceneError "nothing is on screen"
  for each part: shows[key] = None if the host has not said, else (host.seen(...) == "")   # visible
  where[key] = the window's rect as the host has it, else as drawn     # _on_screen, scene.py:208-214
  rects = [where[k] for k in drawn if shows[k] is not False]            # unknown counts as showing
  if none: SceneError "every part on screen is hidden"
  box = [min x - 24, min y - 24, max right + 24, max bottom + 24]
  box = box cut to the union of the monitors' areas                      # nothing past them is pictured
  if empty: SceneError "the parts are off every monitor"
  with CAPTURE_LOCK:
    failed = host.capturable(True)                                       # keys whose window would not change
    try:
      if failed is None: SceneError "... could not be let into the picture (no host answered)"
      sleep(CAPTURE_SETTLE_S)
      image = grab(box)                                                  # PIL ImageGrab, all_screens (scene.py:269-271)
    finally:
      restored = host.capturable(False)                                  # always, even when the grab failed
    folder.mkdir(parents)
    path = folder / "scene-<UTC %Y%m%d-%H%M%S-%f>Z.png"                  # UTC sorts in time order across clock change
    image.save(path, PNG)
    delete the oldest scene-*.png beyond CAPTURE_KEEP (never the one just saved)
  return {file: absolute path, rect: [x, y, w, h],
          parts: [{key, rect, visible} for every drawn part, sorted by key],
          not_pictured: sorted(failed ∪ hidden keys),
          kept_out_again: restored == []}
```

### The capture switch (host and client)

```
client.capturable(on, wait_s=2.0):                                       # client.py:173-186
  no live host -> None
  seq += 1; send {type: capture, on, seq}; wait for the answer with that seq (client.py:417-419)
  no answer within wait_s -> None; else the failed keys

host: on a "capture" message, capturable(on, seq) on a thread of its own # host.py:1384-1386

CONSTANTS (host.py:82-85)
  WDA_EXCLUDEFROMCAPTURE = 0x11, WDA_NONE = 0
  CAPTURE_MAX_S = 3.0          # a lift ends by itself after this, if the service never says it is done
  CAPTURE_SWITCH = RLock       # one switch at a time

capturable(on, seq):                                                     # host.py:1869-1895
  with CAPTURE_SWITCH:
    capture_gen += 1; gen = capture_gen
    failed = _capture_switch(on)
    if not on and failed:                                                # a window left capturable
      log; failed = _capture_switch(False); if still failed: log "still capturable"
    if on:
      timer(CAPTURE_MAX_S): with CAPTURE_SWITCH: if capture_gen == gen: log; capturable(False)
    send {type: capturable, on, seq, failed}

_capture_switch(on):                                                     # host.py:1898-1915
  for every live panel window and marks window:
    SetWindowDisplayAffinity(hwnd, WDA_NONE if on else WDA_EXCLUDEFROMCAPTURE), on the window's UI thread
    a False return or an exception -> its key in failed
  return failed

Every panel window gets WDA_EXCLUDEFROMCAPTURE when it is built            # host.py:1210-1211
```

### scene_snapshot

```
CONSTANTS: SNAPSHOT_KEEP = 10 (scene.py:328), SNAPSHOT_LOCK (scene.py:329),
           SNAP_WAIT_S = 10 per window (host.py:1922), SNAP_CALL = Page.captureScreenshot
           {format: png, fromSurface: true, captureBeyondViewport: false} (host.py:1924)

snapshot(hub, folder, clock):                                            # scene.py:332-364
  host has no snapshot -> SceneError "snapshots are not available in this service"
  with SNAPSHOT_LOCK:
    here = folder / "snapshot-<UTC time>Z"; mkdir
    windows = host.snapshot(here)
    None -> remove here; SceneError "no overlay host answered ..."
    delete the oldest snapshot-*Z folders beyond SNAPSHOT_KEEP (never here)
  return {folder: here, windows: [front first: {key (part key, else the host's window key), monitor, file (absolute or
          None), rect, dpi, scale = dpi/96, visible, hidden_because ("" while it shows), collapsed, z, size, page_size,
          alpha, error}]}

host snapshot(seq, folder):                                              # host.py:1970-2022
  windows = every live panel (with hidden_why, collapsed), the menu popup while it shows, every marks window
  z = place in Windows' stack, front first (_stack_order, host.py:228-236: GW_HWNDFIRST then GW_HWNDNEXT)
  for each: rect = GetWindowRect, dpi = GetDpiForWindow, shown = IsWindowVisible
            file name "<NNN>-<key, unsafe chars as _>.png" (host.py:1929-1933)
  each shown window pictured on a thread of its own:
    a web part: CallDevToolsProtocolMethodAsync(SNAP_CALL) started on its UI thread, waited SNAP_WAIT_S,
                base64 PNG decoded (host.py:1935-1948)
    a marks window: its own image
    saved cut to the window's size; page_size = what the page drew; alpha = any pixel lets the desktop through
    (host.py:1951-1967); a failure is that window's error, the rest still come
  threads joined SNAP_WAIT_S + 5; one still running -> error "the picture did not finish"
  hidden windows are listed, not pictured
```

### What the scene and a part's self-description withhold

```
Rule (scene.py:13-15): no more than owner can see, and less: never a secret (the cog sends only whether one is set),
never a button's tool, inputs or program (not even the words under a command or program button, which name them: only
what kind of thing it runs), never a camera stream's address.

KIND_DOES (scene.py:42-45): command -> "Runs one of {owner}'s commands (its tool and inputs are not shown to agents)"
                            program -> "Starts a program of owner's (its path and arguments are not shown to agents)"
SAFE_RUNS = event, close, tell_assistant (scene.py:46): the only kinds whose "runs" words are shown

_item(block):                                                            # scene.py:143-163
  never shown: type, src, action; and runs unless the kind is in SAFE_RUNS
  only what the page may draw (protocol.SHAPES)
  a camera block: streaming = bool(src), never src (it carries the window's key)
_does(control):                                                          # scene.py:117-140
  "does" from KIND_DOES; runs added only for SAFE_RUNS
```

### Tool records and where pictures go

- `scene_capture` and `scene_snapshot` are in scope `scene` (service.py:75, 512-533), answered by `scene.capture` and
  `scene.snapshot` with the service's captures folder (service.py:1022-1026), `runtime/captures` (main.py:382). A token
  with scope `scene` calls them without an ask.

## 3. Sources

- Code as cited. The archive records (REQ-0044 r3, ARC-0031 r2, IMP-0025, REQ-0049, ARC-0036, IMP-0030) say the same;
  the overlay's memory records the first live capture (2026-11-10) and the six review fixes (sequence numbers, one
  switch at a time, the failed restore tried again and logged, hidden parts left out of the box).

## 4. What the HUD lacks, and how it is built

The HUD already has: every dock window capture-excluded before it is layered (host.py `Window.prepared`,
`win32.exclude_from_capture`); off-screen renders (REQ-0015, `core/capture.py`, `tool.render`), which already cover
"pictured without touching the screen" for records; `win32.rect`, `win32.monitors`; Pillow pinned.

It lacks, and this change adds:

1. A capture switch on the host (`Host.capturable(on)`): every HUD window but the trusted ask surface let into
   captures or kept out, on the window's own thread, one switch at a time, a lift ended by the host itself after
   `lift_max_s`. Unlike the overlay, "kept out" is read back with `GetWindowDisplayAffinity` rather than taken from
   `SetWindowDisplayAffinity`'s return: the HUD's click-through windows are layered, where Windows refuses the call
   (error 8, docs/evidence/vm-and-window-spikes.md), and a refused lift leaves such a window out of the picture
   (named in not_pictured) but still excluded, which is what kept_out_again means. The host is in the service's
   process, so the service waits on the switch directly (bounded by `answer_wait_s`, as client.py's 2 s).
2. `scene_capture` and `scene_snapshot` tool records, their capabilities, and allow rules for agents and providers on
   `tool:scene_capture` and `tool:scene_snapshot` (the overlay's scope scene, no ask), each checked on every dock it
   pictures, like a render.
3. Every number in one config record, `config.scene_capture` (kind `scene_capture`): margin, settle, lift limit, the
   wait for the switch, the keep counts, the snapshot wait, the folder under the runtime folder, and the words.
4. Which windows are scene parts: the HUD's top-level docks the caller can see (by node id). The tooltip and menu
   windows are let in with the docks (they are HUD windows as the owner sees them) but are not parts. The trusted ask
   surface (`hud.ask`, in the sealed `store.surfaces`, which agents can neither see nor change) is never let in, never
   listed and never pictured: the overlay listed its approvals part, the HUD's sealed store does not allow that.
5. scene_snapshot's `hidden_because`: the HUD has no reason codes per window, so `Host.why_not(dock)` gives the reason
   `wanted()` leaves a dock out for (worded in the config record); a dock never wanted has no window and is not listed.
   `collapsed`: a dock Hide everything shrank to its kept key. The HUD has no marks windows.
6. The withholding rule: the HUD's `describe` returned a behaviour's `inputs` (a program button's program path and
   arguments, a command's tool and inputs) both in its `behaviour` block and in a behaviour node's own fields. The
   behaviour kind now marks `inputs` writeOnly, which `Tools.shown` already leaves out, and the `behaviour` block is
   built from the shown fields, so only the capability (what kind of thing it runs) is given. Secrets are never in
   records (sealed with DPAPI; Settings rows say only whether one is set) and camera stream addresses live only in the
   host's view values, never in a record, so describe returns neither; tests hold both.
