# Hide everything: the eye key stays under the pointer

Overlay-better item 3: after Hide everything the Show everything key moved 155 px, so a second click on the same spot
did nothing. Now the dock still shrinks to its one kept key, but is placed so that key stays on the pixels it had.

## What changed

- The page reports each key's place in its dock with every drawn message (`keys`, page px from the dock's top left,
  `synapse_hud/pages/hud.js`, after the dock's translate so it is measured as drawn).
- The host keeps each key's screen place (device px) whenever a dock is placed whole (`Window.key_at`, with the dock's
  placement, grid, work area, scale, edit bar and the dock it sits beside). When Hide everything has left keys out of
  a dock, the dock is moved so the first key it kept lands on its kept place (`Host._keep_key`, `Host.fit`). Shown
  again, nothing is left out, so the dock is placed by its anchor as before. If the dock's place changed since it was
  last placed whole, it falls back to its anchor and says so in the log.
- Which keys stay is still the behaviour record's `keep` (`data/seed/scene/hud.notifications.hide.press.json`); nothing
  new was added to the data. A hidden dock is still cloaked and moved off-screen (`win32.put_away`).
- The host log says where the kept key went: `hud.notifications: hud.notifications.hide kept at [267, 25]`.

## Machine and builds

One Windows VM on linux-host, `synhud-hkp1`, a disk fork of `synhud-win150` (1280x800 at 150%, text size 110), fresh
database for each build. Main is 3644520f; the branch is `feat/hide-key-place`. Input is hardware input through QEMU's
USB tablet (`tests/vm_host/host/qclick.py`); pictures are QEMU screendumps; window rects come from
`tests/vm_host/rects.py` in the guest (device px, per-monitor DPI aware; a put-away window shows at -32000).

## Four presses on one spot, pointer never moved

`tests/vm_host/host/hidekey.sh VM PREFIX 293 50 4`: the pointer rests on the eye key (guest px 293,50), then four
clicks there, 2 s apart. `shots/hide-key-place.png` has the top of the screen after each step (the red line is x 293).

| Step | Main: Notifications window | Main: result | Branch: Notifications window | Branch: result |
|---|---|---|---|---|
| At rest | 82,18 420x177 (dock 260,18 222x66 with its tooltip) | | 82,18 420x177 (the same) | |
| 1 Hide everything | 416,18 66x66 | every other dock put away; the key moved 156 px right | **260,18 66x66** | every other dock put away; the key at the same place |
| 2 click again | 416,18 66x66 | nothing: no key under the pointer | 260,18 222x66 | every dock back: Control 494,18 768x66, Programs 490,638 300x66, both test docks |
| 3 click again | 416,18 66x66 | nothing | 260,18 66x66 | everything hidden again |
| 4 click again | 416,18 66x66 | nothing | 260,18 222x66 | every dock back, same rects as at rest |

The eye key's own rect on the branch, from the host log and the page's offsets: device px 267,25 at rest and after
each Hide (`kept at [267, 25]` both times), inside the dock at 260,18. On main it went to 423,25 (its dock at 416,18 plus the same 7 px inset).

### An agent's hide

`agent.py alpha act node=hud.notifications.hide,action=press` asked; Approve was clicked on the ask surface with a
hardware click (`shots/agent-ask.png`), and the call made again with the grant. The Notifications window went to
260,18 66x66 and the log said `kept at [267, 25]` (`shots/agent-p1.png`). A hardware click at 293,50 then brought every
dock back to its rect at rest.

## Show everything again, timed

`tests/vm_host/host/hidetime.sh` with `qwatch.py` from `docs/evidence/overlay-better/tools`, as the overlay-better
audit timed it: a hardware click 0.2 s after the pointer arrives, watched on the Control dock's region (guest px 680,15
to 1260,85), "done" the first frame matching the screen 1.5 s after the press. 10 hide and show pairs per build; raw
runs in `runs/main.jsonl` and `runs/branch.jsonl`.

| ms, done (first change was the same frame in every show run) | Main 3644520f | Branch |
|---|---|---|
| Show everything, median [quartiles] | 160 [153-163] | 155 [144-167] |
| Show everything, min to max | 151 to 178 | 137 to 171 |
| Hide everything, median [quartiles] | 145 [138-155] | 152 [143-160] (one first run 378) |
| linux-host load average during the runs | 4.8 to 5.3 | 7.7 to 13.0 |

The audit's 523 ms (and the overlay's 205 ms) was measured on cb3a44d3, before the update path merged, in another VM
fork. On main here showing again is already one step at about 160 ms. From the code: a dock whose model did not change is not handed
it again, so it is fitted from its last drawn message and brought back at once (`Host.present`, `Host.fit`). The
branch does not change that path; the two builds are within each other's spread. The overlay was not run in this VM
(not allowed on this lane), so there is no same-VM overlay figure.

## Tests

`tests.test_host.AsksAndEdit.test_the_key_hide_everything_keeps_stays_on_its_pixels_and_every_key_comes_back_in_place`
fits Notifications whole, hides with each of its three keys kept in turn, at 100% and 150%, by the owner and by an agent,
and checks the kept key's device pixels before and while hidden, and the whole dock's rect after showing.

## Not checked

- The hotkey path: the HUD has no Hide everything hotkey.
- the owner's own PC and a live scaling change while hidden (a scaling change makes the dock fall back to its anchor).
- A kept key other than the eye key in the VM: covered by the test only, since the seed keeps the eye key.

## Files

- `shots/hide-key-place.png`: main and branch, each step; the agent's hide.
- `shots/main-p1.png`, `shots/branch-p1.png`, `shots/branch-p2.png`, `shots/agent-ask.png`, `shots/agent-p1.png`:
  full screendumps.
- `runs/*.jsonl`: one line per timed run (qwatch output with frame trace).
