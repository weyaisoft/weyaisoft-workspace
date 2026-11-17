# IMP-0013: building on the canvas, live

Run on the Ubuntu PC through fleet-server, CAS started with `scripts/cas.py --port 3699 --app-port 5573` from a copy
of `feat/imp-0013-canvas-build` (the commits up to the side card's placement), on a freshly seeded CAS world. Every
screenshot is `app/shots.mjs` at 1440x900, steps scrolled to the Map's capsule map, in Tea's canvas. The store gave
out each change's image about 9 s after it was saved, so each "after the image" shot waits 15 s. The agent tool's
calls went to the cas server over stdio with no model.

| Done check | Result | Evidence |
|---|---|---|
| New capsule from a double-click on empty space offers the viewed capsule's types | Pass: the card opens under a dashed ghost at the clicked point (880, 249), Group chosen, App, Program, Script, Text and More beside it, the name field, the hint and Create | `1-new-card.png` |
| A group made at a clicked point appears there at once, and stays after the image and a reload | Pass: Bookings drawn at 880, 249 straight after Create (dashed while its image is to come), selected; 15 s later and on a fresh page load it is still there | `2-made-at-once.png`, `3-after-image.png`, `4-reloaded.png` |
| Selected, it shows its bar and side card, with no handles | Pass: Open, Move, Delete above the box; the side card with type, position 880, 249, In and Out (None), its intent and description from the catalogue templates, editable; no move or corner handle on the canvas | `5-selected.png` |
| It moves into another capsule | Pass: Move lists Brew, Tea (the bar) and Guide, the capsules here whose hosts take a group; choosing Guide takes the box away at once, and Guide's canvas then draws it | `6-move-list.png`, `7-moved-away.png`, `8-inside-guide.png` |
| It is deleted | Pass: Delete takes the box away at once | `9-deleted-at-once.png` |
| Undo of the delete brings it back | Pass: Undo pressed after the delete's image had arrived draws Bookings back at once, held until the Undo's image | `10-undo-at-once.png` |
| History lists each as one entry made by the person | Pass: revision 8 Create Bookings (Group) in Tea, 9 Move Bookings into Guide, 10 Delete Bookings, 11 Undo revision 10, each by owner; 12 and 13 the script and its step | `11-history.png` |
| A create the compiler refuses shows its reason and adds nothing | Pass: a group named TODO: "TODO was not made. Nothing was written. Refused before sending: TXT_PLACEHOLDER: its intent is a placeholder."; no box added | `12-create-refused.png` |
| A script and a step a person adds show catalogue-worded names | Pass: script Water reminder made from New capsule, then (inside it) a step that opens Guide: its boxes read Start, Open Guide and Open Guide: value (cas.operation.made.*) | `13-person-script.png` |
| The same operations through the agent tool give the agent's names as before | Pass: add_script and add_step through the cas server: start, open Guide, open Guide value, hide Tea, hide Tea value; its History lines in the agent's words ("Add script \"Agent water reminder\" to Tea") | `14-agent-script.png`, `15-agent-names.txt` |

Found in the run and fixed on the branch before these shots:

- An Undo pressed after the image of the change had arrived waited for the Undo's own image before the box came back.
  The canvas now records each change the person made on it and shows the Undo of the last one at once, from the
  press (`app/src/map-canvas.test.tsx`, "Undo of a delete whose image has arrived").
- The side card, drawn over the canvas's right, covered a box there with its bar and Move list; as a column of its
  own it clipped them instead. It now sits at the top left when the selected box is in the right half of what shows.
- New capsule's type names were cut short (Prog...) and its hint wrapped; the card is wider.

Found, not fixed here:

- Issue 900: a box given a position (made, dropped, moved in) still takes a slot in the canvas's automatic layout, so
  laid-out boxes in its column move down when it is made (Tea's bar and Guide in `4-reloaded.png`, Steeping times in
  `10-undo-at-once.png`); the same family as issue 894.
- Issue 901: the demo world holds Fernhouse only, with no CAS frame and so no Map page (`scripts/dev_store.py`
  WORLDS seeds `packages/demo/` alone; `?page=cas.pages.map` shows Fernhouse's Today page). The create, move in and
  delete on the demo world could not be run, and TST-0004's first step can't be followed as written.

Not exercised live: the N key and the toolbar's New capsule (unit tests cover both), a rule or variable made from the
card, editing the intent or description in the side card (unit test), and the move handles CAS's own frame draws on
its navigation and panels (issue 877, outside the canvas).
