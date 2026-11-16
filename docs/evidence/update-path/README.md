# Update path: HUD before, HUD after, Synapse_Overlay, on the same clicks

## Plan (written before the run)

Question: after the change on `feat/update-path`, does the HUD answer a click as fast as Synapse_Overlay on the same
click, and does every behaviour those clicks prove still hold?

Machine: one disk fork of `synhud-win150` on linux-host (Windows Server 2022, 150% scaling, text size 110), made with
the project's scripts (`pack.sh`, `fork.sh`, `fresh.sh`). The three programs run one at a time in that same VM, each
from a fresh database or runtime folder:

1. HUD before: `main` at 2959cc43.
2. HUD after: `feat/update-path` (the commit named in the results).
3. Synapse_Overlay as it is (D:\Projects\Synapse_Overlay at its HEAD, packed with `git archive`), started as its
   README says (`scripts/overlay_service.py start`), with its own requirements installed in the guest. Nothing that
   touches devices: the VM has no lights, phones, cameras or adb devices, and nothing is configured to reach any.

Measure: press to screen change, black-box. `tests/vm_host/host/qtime.py` sends a hardware click on QEMU's USB tablet
(as `qclick.py`), moves the pointer straight off to a resting point, and dumps QEMU's own framebuffer over and over
for 2.5 s. `first_ms` is the time to the first dump in which a watched region differs from the dump taken before the
click; the region is where the click's effect shows and never the pressed key itself (its hover look is not the
effect). For the program key the region is the key and the figure is `final_ms` (the first dump that matches the
settled screen), as the effect is on the key. Each time is when its dump returned, so it can be up to one dump spacing
late; the spacing is reported. The same tool, regions picked the same way, for all three programs.

Interactions, 10 repeats each, the screen put back between repeats:

| Row | Click | Effect watched | Put back by |
|---|---|---|---|
| Edit | Edit on the control dock | edit-mode title bars on the docks | Edit again |
| Theme menu | Theme on the control dock | the Theme menu (HUD) or Theme panel (overlay) | Theme again |
| Dock key menu | right-click a program key on the Programs dock | its right-click menu | a click on the desktop |
| Hide everything | Hide everything | the control dock going | the same key (Show everything) |
| Settings | the cog | the Settings window | the cog again |
| Program open | a program key (Paint) | the key's open look once Paint runs | Paint ended in the guest, key idle again |

Result: a table of the median `first_ms` (and `final_ms` for the program key) per interaction for HUD before, HUD after
and the overlay, with each run's raw lines kept in `runs/`.

No-regression rows, on HUD after, each with a QEMU screendump: Edit on and off with a hardware drag of a dock in edit
mode (`dockclick.sh`'s rows) and an in-guest injected click ignored; the Theme menu opens and a picked theme is put in
use; a program key's right-click menu idle and open (program-buttons rows 2 and 3) and its Close warning; Hide
everything hides and Show everything brings every dock back; Settings opens, keeps its scroll across a redraw and saves
a change; a program started from its key shows open and the open key's menu offers Bring to front; a still pointer on
a key shows its tooltip once without it coming and going; the host log has a press-to-drawn line per press.

The fork is removed at the end (`cua sb rm -f`), and its folder on linux-host.
