# IMP-0015: links between capsules on the canvas, the plan of ideas, live

Run on the Ubuntu PC through fleet-server: CAS started with `python3 -B scripts/cas.py --port 3811 --app-port 5811`
from a copy of `feat/imp-0015-canvas-links` (d89fab09; the From/To fix below was copied in after shot 10), on a freshly
seeded CAS world, with the pinned Node from README Setup in the copy's `temp/node` (nodejs.org, v26.13.0, checksum
checked) since the host's Node has no npm. Every screenshot is `app/shots.mjs` at 1440x900, run on the host against
127.0.0.1:5811, from the step files in `steps/` (written by `steps/gen.py`). Every name was typed with press steps, one
key each; nothing was filled. Each "after the image" shot waits 15 s for the store's image (issue 897). The agent's
calls went to the cas agent tool's own MCP server (`scripts/agent-tool/server.ts`, `CAS_WORLD=cas`) over stdio with no
model.

On Tea's canvas a Plans group was made (revision 2, `02-plans-after-image.png`, its side card showing the Shown switch),
and inside it three ideas, text capsules: Customers order cakes, Order form and Slot calendar (revisions 3 to 5,
`04-ideas-after-image.png`).

| Done check | Result | Evidence |
|---|---|---|
| Three idea text capsules in a group linked with depends on and part of show as labelled curves | Pass. Link in the toolbar, Order form pressed (tagged From), then Slot calendar: the relation card "Link Order form to Slot calendar" offers depends on and part of; depends on drew the curve at once, selected, with its side card (From, To, Relation, Open, Delete). A drag from Order form's top edge drew a dashed line to Customers order cakes and made a part of link; a drag from Slot calendar's edge made another. All three after the image (revision 8) and after a fresh load | `05-link-tool-from.png`, `06-relation-card.png`, `07-depends-at-once.png`, `08-edge-drag.png`, `09-three-links-at-once.png`, `10-links-after-image.png`, `11-links-reloaded.png` |
| A changed relation changes its label | Pass. The depends on link selected, its Relation set to part of: the label and the curve's dash changed at once and stayed after the image (revision 9) | `12-link-selected.png`, `13-relation-changed-at-once.png`, `14-relation-after-image.png` |
| History lists each change | Pass. Revisions 2 to 12, one entry each: the person's creates, links, the relation change ("Set Link relation of Order form depends on Slot calendar to "part_of"") and Shown by owner; the agent's two creates by claude (agent) | `22-history.png` |
| The agent's tree on that group gives the same ideas, positions and links | Pass. `tree` with root tea.plans: the three ideas with their placement.map_position (60,59; 60,329; 560,329), and the three links with structure.link_from, structure.link_to and structure.link_relation as the canvas draws them (the changed one part_of) | `15-agent-calls-1.out` (ids 2 and 5) |
| A link the agent makes appears on the canvas | Pass. The agent's `create` of the idea Pick-up slots by the hour (revision 10) and of a part of link from it to Slot calendar (revision 11): a fresh canvas draws the new box and its labelled curve | `16-agent-calls-2.out`, `17-agent-link.png` |
| The Shown switch keeps the plan group off the app's pages | Pass. Tea's page drew Plans and its ideas below Brew; Plans selected on Tea's canvas, its side card's Shown switched off ("Kept off the app's pages", revision 12, set_setting placement.shown false); the canvas still draws Plans, and Tea's page no longer shows it | `18-tea-page-before.png`, `19-shown-off.png`, `20-shown-off-after-image.png`, `21-tea-page-after.png` |

Found in the run and fixed on the branch: while a new link was drawn with another link still selected, the From and To
tags marked the selected link's boxes, not the drawn one's (`08-edge-drag.png`, before the fix: To on Slot calendar
while the line goes to Customers order cakes). The tags now follow the link being made, with a unit test.

Seen in the run, not changed:

- The agent's first piped run sent all its calls at once, and the link's create was refused (the store didn't hold the
  idea it names yet: "unknown capsule tea.pick-up-slots-by-the-hour"); sent again on its own it was accepted. That is
  how the calls were sent here; an agent waits for each answer.
- A link's capsule keeps the name it was made with ("Order form depends on Slot calendar") after its relation changes;
  the canvas and side card show the relation, History shows the old name.
- A long idea title is cut with an ellipsis on its box (Customers orde...), as every box title is (IMP-0012).

Not exercised live: deleting an idea with links and its Undo (unit test "a deleted idea takes its link at once, and Undo
brings both back at once"; TST-0004 step 7); Undo of a link or a relation change pressed in the page (unit tests); a
refused link (unit test); the demo world.
