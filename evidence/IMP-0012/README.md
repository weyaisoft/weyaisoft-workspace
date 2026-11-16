# IMP-0012: the Map's Canvas view, live

Run on the Ubuntu PC through fleet-server, CAS started with `scripts/cas.py` from a copy of
`feat/imp-0012-canvas-view` (e0f1f102; shots 1 to 4 after the row-gap commit on top of it), on a freshly seeded CAS
world. Every screenshot is `app/shots.mjs` at 1440x900, steps scrolled to the Map's capsule map. The agent tool's
calls went to the cas server over stdio with no model.

A small plan was made first through the agent tool, as the agent (revisions 2 to 7): a group Bakery orders in the Tea
app with three text ideas and two link text capsules (part of, depends on).

| Done check | Result | Evidence |
|---|---|---|
| The canvas looks like the approved mockup's first screen | Pass: Structure / Canvas switch beside the map's title; breadcrumb Map / CAS / Wholesale; Undo with the person's last change and History with the revision on the toolbar's right; boxes with type icon, name, type and ports with value types; the selected box's Open bar; no move or corner handles. New capsule, Link, Move, Delete and the side card are later units (IMP-0013 to IMP-0015), so they are not drawn | `0-mockup-first-screen.png` beside `2-canvas-wholesale-selected.png`; `1-canvas-apps.png` (nothing zoomed: the store's apps) |
| Wires, running order and links are drawn as the mockup's second and third screens | Pass: thin value wires port to port, thick running-order lines from each exit, links as labelled curves (depends on solid, part of dotted), the link capsules not drawn as boxes | `3-canvas-script.png`, `4-canvas-plan.png` |
| Drag a box and reload: it is where it was dropped | Pass: Tea's script dragged to 660, 364; a fresh page load draws it there | `5-drag-before.png`, `6-drag-reloaded.png` |
| History lists the move as the person's | Pass: revision 11 "Set Map position of Tea to {"x":660,"y":364}", owner | `7-drag-history.png` |
| The toolbar's Undo puts it back | Pass on a capsule made since the store's log began: Bakery orders dragged to 720, 270 (revision 12), Undo made revision 13 "Undo revision 12" by owner, and a fresh load draws it back at 300, 420 | `8-undo-before.png`, `9-undo-reloaded.png`, `10-undo-history.png` |
| The agent's tree shows the position | Pass: `tree` from tea.app gives cas.pages.tea.brew_script 660, 364 and tea.plan 300, 420, as drawn, and both links' From, To and Relation | `13-agent-tree.txt` |

Found in the run, not fixed here:

- An app's or a page's position can't be kept: core.json's app and page policies lock the placement group, so the
  store refuses `placement.map_position` on them (A_SETTING_POLICY), from the canvas and the agent alike. The canvas
  shows the reason and puts the box back (`11-page-move-refused.png`). Logged as FAIL-0109 (open); the fix is a core
  catalogue release turning `placement.map_position` on for app and page.
- The store can't undo a change to a capsule written before its log began (R_UNDO, by design in undo_change_set):
  Undo of the Tea script's move was refused with that reason (`12-undo-refused-before-log.png`). In the CAS world
  that covers the shipped capsules; the demo world is seeded as a logged change set, so its capsules can be undone.
  The person's undo then keeps choosing that change, as issue 864 says of the agent's.
- The store re-emits its image about 9 s after a change commits on this host (a set_setting committed at
  1794864438340 ms, the new image was first read at 1794864447577 ms). The canvas keeps a dropped box where it was
  dropped until the new image arrives. A page loaded inside that window drew the old place (seen once); that it then
  moves the box when the image arrives was not checked.

Not exercised live: keyboard use of the canvas (Enter, arrows, Escape are covered by `app/src/map-canvas.test.tsx`).
