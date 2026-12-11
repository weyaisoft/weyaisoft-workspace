# IMP-0014: wiring on the canvas, live

Run on the Ubuntu PC through fleet-server, CAS started with `scripts/cas.py --port 3699 --app-port 5573` from a copy
of `feat/imp-0014-canvas-wiring` (the commits up to the drawn line over the boxes), on a freshly seeded CAS world. Every
screenshot is `app/shots.mjs` at 1440x900 on the host, inside Tea's brew script on the Map page's canvas, each drag a
real press on a port, a move and a release (the drag step's new `to` and `hold`, so a shot shows the drag under way).
Nothing was typed. Each "after the image" shot waits 15 s (the store gives out an image about 9 s after a save on
CAS's world, issue 897).

| Done check | Result | Evidence |
|---|---|---|
| A drag from a rule's out port draws a line that follows the pointer | Pass: a dashed line from Yes's out to the pointer, over the boxes; Set not steeping's value port lit; the tip says "Let go to wire out to value" | `01-wire-drawing.png` |
| A rule's out wired to a step's in shows at once, after the image and after a reload | Pass: Yes's out wires into Set not steeping's value at once, in place of No's wire (No's dot empties); revision 2 after the image and on a fresh load; the toolbar's Undo names it "Wire out of Yes into value of Set not steeping" | `02-wire-at-once.png`, `03-wire-after-image.png`, `04-wire-reloaded.png` |
| A drag from a step's exit to another step joins them by a thick line, at once, after the image and a reload | Pass: from Already steeping's then exit to Say it is ready, the step lit with the accent border and the tip "Let go to join then to Say it is ready"; the thick line at once in place of then's line to End; revision 3 after the image and on a fresh load | `05-order-drawing.png`, `06-order-at-once.png`, `08-order-reloaded.png` |
| A wire between ports of different value types is refused with the reason, and nothing changes | Pass: from Now's timestamp out to Set not steeping's bool value the port dims and the tip says "value takes bool, not timestamp"; letting go: "out of Now was not joined to Set not steeping. Nothing was written. Refused before sending: L_WIRE_TYPE: wire cas.pages.tea.brew_script.now → cas.pages.tea.brew_script.set_rested joins different value types or units."; still revision 3 | `09-unlike-drawing.png`, `10-unlike-refused.png` |
| Undo takes back the last join | Pass: the toolbar's Undo took the then line back (revision 4, Undo revision 3); the toolbar's last change is the wire again | `12-undo-after-image.png` |
| History lists each as the person's | Pass: revisions 2 (the wire), 3 (the line), 4 (its Undo) and 5 (the line joined again) each one entry by owner | `16-history.png` |
| Through the agent tool's own server: a step added to the script holding the line the person drew keeps it, and the change is accepted | Pass: add_step (a set step, before Set ready at) accepted as revision 6 by claude (agent); Start the timer's next leads to the new step, which leads on to Set ready at, and the then line to Say it is ready is kept. An open step was refused first by CAS's own tests of the script (an effect step needs a stub), which is not about running order | `14-order-again-after-image.png`, `17-agent-step-in-place.png`, `18-agent-add-step.txt` |

Found in the run and fixed on the branch before these shots:

- The dashed line ran under the boxes it crossed, so it disappeared behind them; it is now drawn over them.
- The tip by the pointer was cut off by the canvas's right edge when the target port sat there; it now sits left of the
  pointer in the right half of what shows.

Found, not fixed here:

- Issue 908: in a script's canvas, wires and running-order lines run behind boxes they don't join (the canvas draws
  each as one curve from port to port, IMP-0012); visible in `02-wire-at-once.png` and `17-agent-step-in-place.png`.
- Joining a wire changes which columns the automatic layout gives the boxes, so laid-out boxes move when it lands
  (`01` to `02`), as the image then draws them; the same family as issues 894 and 900.

Not exercised live: a binding from a program's output to a drawn capsule's input (unit test, "a drag from a program's
output to a drawn capsule's input binds it"); an Undo pressed in the same page as the join (unit test, "Undo of a wire
whose image has arrived"): the Undo above was pressed in a fresh page, which only knows the change from History, so
the line went once the Undo's image arrived; the demo world, which has no Map page (issue 901).
