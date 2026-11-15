# Evidence: render tool (IMP-0011, ARC-0012, REQ-0015, TST-0009, TST-0016 sheet)

Built in the repo on the owner's PC (code, seed records, unit tests on temp databases; no window and no WebView2 there).
Every render was made in Windows VMs on linux-host (Cua `windows` image, Windows Server 2022, 1280x800, WebView2
runtime 157.0.4341.60 from Microsoft's Evergreen bootstrapper, signature `Valid`; pywebview 6.2.1 and the pinned
requirements in a venv). The VMs (`synhud-imp11`, `synhud-imp11b`) were deleted afterwards. Synapse_Overlay was only
read (its `scene_snapshot` capture call).

## What was built

- **Off-screen capture with WebView2 itself** (`synapse_hud/core/capture.py`). Each render runs
  `python -m synapse_hud.core.capture FOLDER` as a hidden child process (`CREATE_NO_WINDOW`). The child locks the
  foreground (`LockSetForegroundWindow`) only until pywebview's first show of the new window is over (review A), opens one pywebview window created hidden as a tool
  window (`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`), shows it without activation at -32000, -32000, sizes the page to the
  sheet (DevTools `Emulation.setDeviceMetricsOverride`, at the monitor's scale) and captures it with
  `Page.captureScreenshot` from the surface, beyond the window's viewport. The temp folder holds only copies of the
  page files and the job; it is removed after each render.
- **One drawing path.** The render page (`synapse_hud/pages/render.html`, `render.js`, `render.css`) draws every tile
  with `SynapseDraw.draw` from `draw.js`/`draw.css`, handed models from `drawing.model()`, the function the live window
  draws from. `drawing.model()` gained a `theme` argument so a render draws any theme without writing the theme in use.
  A unit test checks a tile's model equals the live model for the same view and theme.
- **The render core** (`synapse_hud/core/renders.py`): plans asset sheets (one tile per subject, state and theme:
  docks, elements drawn in their dock with only their branch, every entry of a store, every icon of an asset store
  drawn on a key of the empty dock template, or the whole scene on a monitor-sized stage placed by each dock's
  placement setting); the wiring of every drawn element (capability, targets, controls and settings feeding inputs)
  and where each setting came from; keeps an unsaved render for its maker; saves, labels and comments.
- **Layers** (REQ-0015 item 5), drawn by the page from its own measurements and the job's data: `ids` (each element's
  id against its dock), `bounds` (outlines, each row's size and gaps once, sizes that differ, alignment guides),
  `storyboard` (arrows from state to state along a row), `wiring`, `sources` (identical rows grouped) and `problems`
  (cut-off and clipped content, overlaps, leaving the tile, missing icons, icon contrast below 3:1 and text below
  4.5:1 over what is really under it). Problems are always reported, drawn when the layer is on. Before and after
  (`compare`) sets two renders side by side and outlines the changed areas on both. Text over a theme's gradient
  header is measured against each of the gradient's colour stops (review A); only text over a picture (`url()`) is
  not measured.
- **Everything that can change is data.** `style.render` (store.styles) holds every colour, size and font the page
  uses, which view each state name stands for (normal, hover, pressed, menu, tooltip, edit; any other name is a
  button state), the problem rules and selectors, how a change is found (cell, threshold, join, pad), the save store,
  the default monitor, columns, capture timeout, the limits (`limits`: 256 tiles and 50,000,000 pixels per render, 20
  unsaved renders kept per caller; review A), the icon dock, the page's words and the time zone shown (Europe/London).
  `render.css` names no colour or size of its own.
- **Records.** `store.renders` holds saved renders and their images (asset records `<render>.image` and, after a
  comparison, `<render>.compare`). `kind.render` gained `tiles` (where each tile and element sits), `problems`,
  `compare_image` and subject `layers`, `compare`, `scene`; `kind.comment`'s element pin takes an optional `tile`.
  Every drawn kind, `asset`, `store` and `render` list `render`; `store` lists `render_save`; `render` lists
  `render_label` and `render_comment`. `kind.config` gained the `render` field the drawing branch requires (merge fix).
- **Tool records on the IMP-0012 service** (`data/seed/tools/`): `render`, `render_save`, `render_label`,
  `render_comment`, each listing every output property. `tools.py` checks the tool's permission on every node a render
  draws or reads (a store's entries, the scene's docks, the themes, the saved render compared with or shown), on the
  store a render is saved in, and on the render labelled or commented. The permission defaults let agents and
  providers use all four at once; the writes are fixed to render, asset and comment records owned by the caller.
  Only a render's maker saves it; only its owner or the owner removes a label (403 `owner_only`).

## Checks run

`.venv/Scripts/python.exe -m unittest discover -s tests -f`: `Ran 64 tests`, `OK` (seed and kind schemas changed, so
the whole suite). `tests/test_render.py` (3 tests): an asset sheet is states by themes from the live models with the
theme in use unchanged, states map to views, an element draws only its branch; render, save, label, comment, compare
and show over real HTTP for the calling agent (only the maker saves, only the owner removes a label, a pin to an
element not drawn is refused); a render is refused where the agent may not render and for a kind that is not drawn.
Two expectations in `tests/test_service.py` were corrected: the manual now lists the four render tools, and a button's
`can` for an agent includes `render`.

`scripts/hud_matrix.py --check`: `matrix.md matches the records` (regenerated).

### TST-0009 in the Windows VM

`tests/visual/render_tool_vm.py` runs a temp store (seed plus `tests/visual/specimen.json`), the tool server and an
agent token (`agent:render-check`), and calls the tools over HTTP. Final run in `synhud-imp11b`
(`render-tool/report.json`). During every call a watcher listed each visible top-level window touching the screen
and the foreground window: no new window appeared and the foreground never changed. (The first run showed the
render window taking the foreground as its handle was made; the foreground lock fixed it, proved in the second run.)

| Image | What it shows |
| --- | --- |
| `render-tool/tst9-sheet.png` | Asset sheet: Control and Scripts docks in normal, hover and edit, in Midnight glass and Daylight, with ids, bounds (row size and gap, guides), problems (Recorder's missing icon outlined and listed), wiring and sources |
| `render-tool/tst9-saved-view.png` | That render saved with labels `before` and `dock v1`, two comments pinned to Recorder (tile 3) and the Theme key |
| `render-tool/tst9-after-compare.png` | Before and after: the Theme key's icon changed and the dock's opacity set to 0.6; 9 changed areas outlined (the key, the title, the settings lists and the tiles below them, which moved down a line) |
| `render-tool/tst9-after.png` | The after render on its own |
| `render-tool/storyboard.png` | T3 Code: normal, hover, pressed, open, menu, with arrows between |
| `render-tool/scene.png` | The whole scene at 1920x1080 with ids and problems; the test docks, whose records set no placement, pile up top right and are flagged as overlaps |
| `render-tool/icons.png` | Every icon in `store.assets`, each on a key |
| `render-tool/content.png` | Every content kind and every mark kind with bounds |

### TST-0016 sheet (for the owner's check)

`render-tool/tst16-sheet.png`: the Control dock in normal, hover and edit across all 21 themes (63 tiles), ids and
bounds on. Review A's rerun, with text over gradients measured, reported two edit-mode titles (Acrylic Night 3.12:1,
Rosé Pine Dawn 4.41:1); review B's fix (`t-title-fg`, below) leaves the sheet with no problems. Saved with labels
`tst-0016` and `control dock` and a comment pinned to the Theme key;
`render-tool/tst16-saved-view.png` is the saved render as the tool shows it, with the labels and the pinned comment.
Made before any record was changed, so it shows the shipped dock.

Impeccable detector on `render.html`, `render.css`, `render.js`: 0 anti-patterns, exit 0; one advisory
(repeating-gradient stripes) is the scanline theme effect in `draw.css` (REQ-0016), linked by the page, not changed here.

## Not done here

- BRN-0018's later layers (tree outline, inputs and outputs, token sources, allowed per agent, hidden elements,
  monitor map) are only noted.
- the owner's own TST-0016 check on his PC waits for IMP-0014.

## Review A (security size, round 1)

Fixes, each with a regression test in `tests/test_render.py` that failed on the old code (all but the capture ones):

- A render checks the tool's permission on every node it draws: the dock and branch an element is drawn in and all a
  dock, element or scene dock holds. A deny on one key no longer leaks through a render of its dock.
- Nodes drawn but not visible to the caller (a sealed store's entries) are refused without naming them.
- A comment pinned to an element needs the commenter's permission on that element too.
- Limits are data (`style.render` options `limits`): tiles per render and a scene's monitor pixels are refused before
  capture; the capture child refuses an image over the pixel limit before WebView2 captures it; each caller keeps its
  newest 20 unsaved renders, and older ones are dropped with their image files unless a record or a kept render still
  uses them.
- The foreground lock is held only until pywebview's first show of the window is over (the form's `Shown` event),
  then released; the unlock in `finally` stays.

Proof in a Cua Windows VM on linux-host (`synhud-imp11-ra`, Windows Server 2022, WebView2 157.0.4341.60 from
Microsoft's bootstrapper, signature `Valid`; deleted afterwards), sampling every 5 ms from another process whether the
system-wide lock was free during a two-tile render:

| | Render | Lock held | Foreground changed |
| --- | --- | --- | --- |
| Before (02cb759 + main) | 3.73 s | 0.09 s to 3.41 s, the whole render | no |
| After | 1.65 s | 0.09 s to 0.57 s, until the window's first show | no |

A process holding the lock and then killed (as a crash or `capture()`'s timeout kills a hung child) no longer holds
it: another process could take the lock straight after. With `limits.pixels` set to 1000 the child refused the
624 x 249 sheet. `tests/visual/render_tool_vm.py` rerun on the fixed code: every call 200, no new window on the screen,
the foreground never changed.

## Review B (security size, round 1)

Fixes, each with a regression test in `tests/test_render.py` that failed on the old code, except the visual one:

- **What is checked is what is drawn.** `Renders.touches()` now plans the render and the tool layer checks the
  tool's permission on every node in that plan, then `make()` draws the same plan. Beyond review A's subtree check
  this covers an open menu's entries (they sit under the default menu records in `store.templates` and menus held by
  ancestors, not under the dock: a deny on `menu.dock.lock` leaked through a render in the `menu` state), every icon
  drawn, the theme's skin, the nodes the wiring and sources layers name, and, for a saved render shown or compared
  with, its images and every node drawn in it that still exists (a saved render no longer shows another agent what
  that agent may not see). The named nodes are checked first, so planning never words a node out of sight.
- **Unsaved renders' images end with the service.** `Store.drop_unused_files()` deletes, at service start, every file
  in the assets folder no asset record names (an unsaved render's image, a deleted asset's file, a cut-short write);
  asset records are what hold files. The per-caller eviction uses the same `files_in_use()`.
- **Edit-mode title contrast (theme data).** The title takes a new token `t-title-fg` in `style.theme`: `t-accent-fg`
  moved further toward the theme's ink until it also reads 4.5:1 over the frame as it can look: `raised` blended 35%
  into `surface` for glass (its sheen and what shows through), `raised` for light themes (the frame dimmed by what
  shows through), else `surface`. Acrylic Night's title goes from #a5b4fc to #e4e6fe, Rosé Pine Dawn's from #91687b to
  #7d607a, Paper's from #b4532a to #a64e29; the other 18 themes keep theirs. Before and after, same tiles:
  `render-tool/l7-title-before-after.png` (left before, right after; Acrylic Night, Paper, Rosé Pine Dawn).

Checked and left as it was: one caller's unsaved renders cannot push out another's (kept per caller); an image still
named by an asset record or another kept render is never deleted; the foreground lock ends at the window's first show,
in `finally`, or when the child dies (review A's VM run), and `capture()` kills a child that outlives the timeout, so
the lock cannot outlive the render; the pixel limit counts device pixels (CSS size times the monitor scale squared)
in planning and in the child.

Proof in a Cua Windows VM on linux-host (`synhud-imp11-rb`, Windows Server 2022, WebView2 157.0.4341.60 from
Microsoft's Evergreen bootstrapper, signature `Valid`, pywebview 6.2.1; deleted afterwards):
`tests/visual/render_tool_vm.py` on 247f2ce, every call 200, no new window on the screen, the foreground never changed.
The TST-0016 sheet and its saved view, the TST-0009 saved view and before-and-after image and `report.json` were
replaced; the other images came out byte for byte the same. TST-0016 now reports no problems; TST-0009 still finds
Recorder's missing icon and the scene the test docks' overlaps, as intended.
