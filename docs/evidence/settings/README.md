# Evidence: the Settings window, ported from Synapse_Overlay's cog (feat/settings)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-settings`, a disk fork of `synhud-win150`: 150% scaling,
Windows' text size 110%, 1280x800), removed afterwards. Nothing ran on the owner's PC. Builds: this branch at 8181b496
(build 1), c3af7591 (build 2) and d7b3fa9c (build 3), each packed with `tests/vm_host/pack.sh` and put in with a fresh
database by `fresh.sh`, with the VM-only test records (`tests/vm_host/seed`: the Note field dock, the click-through
dock, and the Test settings group with a text value, a list and a secret). Every picture is a QEMU screendump. Every
click, drag and key is hardware input through QMP (`tests/vm_host/host/qclick.py`), run by `run/cs.sh` (input, then a
screendump and the HUD log's newest lines). The agent is `agent:alpha` calling the tool server with its own token
(`tests/vm_host/agent.py`, or `run/agentjson.py` for a nested record); its asks were approved by hardware clicks.

Overlay references are Synapse_Overlay at master eccb6d3, read only. The behaviour is written out in
`docs/reference/overlay-buttons/settings.md`; the second table below checks each of its steps against the HUD.

## Results

| # | Check | Result | Evidence | Synapse_Overlay |
| --- | --- | --- | --- | --- |
| 1 | Settings opens from its key on the control dock, below the dock, wide layout: groups down the side by icon and name, the chosen one beside them under its name and description, Find in the bar, padlock, ⋯ and × | Pass | `02-opened-by-its-key.png`; log `hud.settings: shown at [12, 102, 1244, 620]` | `cog.py:545-549`; `panel.html:3002-3007`, `3024-3036`; layout `settings-window` (Part 0) |
| 2 | Its key's second click closes it | Pass | `23-closed-by-key.png`; log `pressed hud.control.settings: done` | `cog.py:545`, `551` |
| 3 | Its × closes it, also straight after hovering the key (the key's tooltip goes once the pointer leaves the key) | Pass on build 2 (failed on build 1: see below) | `24-pointer-off-the-key.png`, `25-closed-by-x.png`; log `hud.settings: closed by its x` | `cog.py:700-707` |
| 4 | Each group: Look, Motion, Spacing, Sizes and Test (VM-only), rows of their kind | Pass | `02`, `08-group-motion.png` (build 3), `09-group-spacing.png`, `10-group-sizes.png`, `11-group-test.png` | `cog.py:219-239`; `panel.html:3054-3061` |
| 5 | Find narrows the rows across groups as it is typed, the trail reads "Find: pad", the field keeps its focus and caret through each redraw | Pass | `19-find.png` | `panel.html:3092-3108`, `2870-2900` |
| 6 | Toggle: Overlay on off holds every dock hidden but the control dock and Settings; on again shows them | Pass | `06-toggle-overlay-off.png`, `07-overlay-on-again.png`; log `setting.overlay_on set: saved`, `agent.alpha.dock: shown again` | `layout.py:29`; `hub.py:172-174` |
| 7 | Choice: Docks show → Icons only; the agent's dock is drawn again with its icon only at once | Pass | `03-agent-dock.png`, `04-choice-icons-only.png`; log `setting.dock_shows set: saved` | `settings.py:1007-1013` (a UI key), `cog.py:713-719` (redraw_all) |
| 8 | Number: Agent dock opacity dragged to 25%, the agent's dock fades at once; text size dragged to 125%, every dock's text grows at once | Pass | `05-number-opacity-25.png`, `22-text-size-125.png`; log `setting.dock_opacity set: saved`, `setting.text_size set: saved` | `panel.html:1917-1934` (sent on release); `cog.py:713-719` |
| 9 | Text value: Desk name typed "Study", saved by its check icon | Pass | `12-text-saved.png`; log `setting.vm_name set: saved` | `panel.html:2036-2039` |
| 10 | A refused value says why at the top and stores nothing: "Not saved: Desk name: 'Study!' does not match '^[A-Za-z0-9 ]*$'"; the field shows the stored "Study"; the next change clears it | Pass | `13-refused.png`, `15-list-added.png`; log `setting.vm_name set: refused: ...` | `cog.py:553-565`, `216-217` |
| 11 | List: the add icon opens a form (fields in order Name, Path, On); saved, the row shows its values with edit and remove icons; remove asks once on itself, the second click removes it | Pass | `14-list-form.png`, `15-list-added.png`, `16-remove-asks.png`, `17-removed.png`; log `setting.vm_routes add: saved`, `remove: saved` | `panel.html:2066-2155`; `settings.py:2581-2680` |
| 12 | Secret: typed into the masked field and saved, the row says "Set" with a clear icon, the field empties; the secret is in no log | Pass | `18-secret-set.png`; `grep -c tok123 host.log` = 0 | `panel.html:2040-2051`; `settings.py:1306-1351` |
| 13 | Reset: the group's "Back to the defaults" asks once ("Put every Look setting back to its default? Click again to confirm"), the second click puts opacity and Docks show back; the agent's dock is drawn again with its label | Pass | `20-reset-asks.png`, `21-reset-done.png`; log `settings.look reset: saved` | op reset `cog.py:638-639`; the asking foot `panel.html:2971-2981` |
| 14 | Values kept after a restart (`svc stop`, `svc start`): text size 125%, Desk name "Study", Token "Set"; Settings itself starts shut | Pass (builds 1 and 3) | `26-after-restart.png`, `27-kept-after-restart.png`, `33-build3-after-restart.png` | `store.py:83-89`; `Cog.open` in memory (Part 1, State) |
| 15 | Only the owner's real clicks change a value: a `mouse_event` click and a `SendInput` click on Icons only change nothing | Pass | `28-injected-clicks-ignored.png`; log `setting ignored: not the owner's own mouse click on this dock` (twice) | `cog.py:18-21` (only clicks change values) |
| 16 | An agent's `settings_open` (REQ-0031) asks; after the owner's Approve it opens Settings at Motion; nothing stored | Pass | `29-settings-open-asks.png`, `30-settings-open-at-motion.png`; reply `{"answer": "allow", "node": "hud.settings", "done": "open"}` | `agent_tools.py:182-186`; `cog.py:689-698` |
| 17 | A slider says its value once, on release | Pass on build 2 (failed on build 1: see below) | `31-slider-once.png`; log one `setting.dock_opacity set: saved`, nothing ignored | `panel.html:1929` |
| 18 | The side column keeps its width on every group | Pass on build 3 (failed on builds 1 and 2: see below) | `08-group-motion.png` | `panel.html:634` (`minmax(11em,13em) minmax(0,1fr)`) |
| 19 | Out of edit mode the title bar shows the plain pointer (it does not move the window) | Pass on build 3 | `32-title-bar-cursor.png` | the overlay moves the window any time (difference D4 below) |

### What failed and was fixed on the way

- Build 1, row 17: a drag on a settings slider sent its value on release, then a second message with no value from
  the click after it (the range carries `data-sop`). The host ignored that one, but it should not be sent. Fixed in
  c3af7591 (`hud.js`: a slider's click is left to its change); `tests/test_settings.py`
  `test_a_settings_slider_says_its_value_once_on_release_and_its_click_says_nothing` fails without the fix.
- Build 1, row 3: the cog's tooltip lay over the settings window's × and stayed while the pointer was on it (a HUD
  tooltip went only when the pointer left the whole dock), so the click missed the ×. Fixed in c3af7591 (off its
  key the tooltip goes); `test_a_tooltip_goes_when_the_pointer_leaves_its_key_for_the_tooltip` fails without it.
- Builds 1 and 2, row 18: the side column narrowed on Motion. The window's root also carries
  `data-kind=settings_view`, and that rule set `display: flex` over the grid, so the column took its content's
  width (measured headless at the VM's width: 175 px on Look, 167 px on Motion; with the fix, 208 px on both). Fixed
  in d7b3fa9c, which also gives the title bar the plain pointer out of edit mode (row 19).

## Each pseudocode step against the HUD

Steps from `docs/reference/overlay-buttons/settings.md`.

| Step (overlay) | HUD | Same? |
| --- | --- | --- |
| Cog click flips `open`, clears the notice, draws or closes the panel (`cog.py:545-552`) | The key's behaviour runs `open` with mode toggle (`capabilities.py:133-144`, `hud.control.settings.press`); the host shows the `show.when: opened` dock while it is open (`host.py:537-551`) and clears the notice on each opening (`host.py:685-687`) | Same |
| Values on the key's click are refused "no button open" (`cog.py:541-542`) | The key's press carries no values; the page sends `press` only | Same in effect |
| × sets `open` false until the cog opens it (`cog.py:700-707`) | `host.py:926-928` closes the view | Same |
| Settings and each menu are separate parts (`control.py:11-12`) | Settings is its own window; menus are untouched | Same |
| `open` is memory only: shut after a restart | View state, never stored (row 14) | Same |
| Drawing: header, warnings (registry refused, layout/panels/docks refused, values fell back, last refusal), Find, lead sections, groups with rows, summary, status, description (`cog.py:196-243`) | `settings.py:268-301` page(): groups with rows, summary, status chip, description; warnings: settings records that cannot be drawn ("Settings entry not valid: ...") and the last refusal; Find in the bar | Partly: D1, D2 |
| readOnly settings are not rows; a click naming one is refused (`cog.py:222-224`, `614-615`) | No shipped HUD setting is readOnly in the overlay; the host refuses any setting the window did not draw (`host.py:938-950`) | Same in effect |
| A group with no rows is left out (`cog.py:232`) | `settings.py:284-285` | Same |
| Row kinds toggle, slider, choice, value, object, list, secret (`cog.py:257-287`, `412-466`) | `settings.py:201-266`, `kind_of` `settings.py:469`; drawn by `draw.js:498-579` | Same for these; D3 for the rest |
| Object rows labelled "Setting: Field" unless the group says the name (`cog.py:263-267`) | `settings.py:211-224`; fields in the overlay's order by `fields.<name>.order` | Same |
| Help shared by several rows said once at the group's foot (`panel.html:2949-2986`) | `draw.js:581-604` | Same |
| A change: op and its own keys only, `_apply`, schema check, store, version, on_change (`cog.py:528-566`; `settings.py:2445-2504`) | Page posts `setting` (`hud.js:178-209`); host checks the owner's real click and that the window drew it (`host.py:938-962`); `Registry.apply` checks each op's keys and writes through `Store.update`, which checks the declaring kind's schema (`settings.py:304-361`, `417-449`) | Same, except D5, D6 |
| Refused: "Not saved: <reason>" at the top until the next change or opening (`cog.py:559-565`) | `host.py:951-956`, drawn by `draw.js:629-632` | Same |
| UI and LOOK keys redraw every part (`cog.py:713-719`) | Every store write marks every window dirty and each is drawn again from the cascade (`drawing.py:332-450`) | Same |
| Find filters rows across groups; picking a group clears it and scrolls to the top (`panel.html:3092-3108`, `3055-3062`) | `draw.js:616-660`; `hud.js:181-186` | Same |
| Reset: op reset per setting; the asking foot only on Hotkeys (`cog.py:638-639`; `panel.html:2971-2981`) | op reset per setting and a group reset at each look group's foot, asking once (`settings.py:318-325`; `draw.js:589-597`) | D7 |
| Lists: add, edit, remove by row and shown label; two rows with one name refused (`settings.py:2581-2680`, `1599-1602`) | `settings.py:381-415`; form `draw.js:553-579` | Same, except D8 |
| Secrets: "Set"/"Not set", DPAPI for this user, never returned (`settings.py:1306-1359`, `2506-2545`) | `settings.py:73-128`, `363-379`; `runtime/secrets` next to the database | Same |
| Placement: cog group, at 0 row 1, 1100 x 800, kept inside the work area (`layouts/desk.json`; `layout.py:363-386`) | `hud.settings` placement top_right, offset -16, 68, size from `style.settings` options.window (1100 x 800) cut to the work area | D9 |
| Motion: menus and panels open with the motion settings, close at 70% (`panel.html:997-1031`) | `draw.js:676-699`, `draw.css` keyframes, `hud.js:122-138`, `334-339`, `host.py:608-618` | Not checked by eye (see below) |
| Overlay on off keeps the control dock and Settings (`layout.py:29`) | `host.py:553-558`, keeps from the `overlay_on` record | Same |
| `settings_open(group)` opens at a group, stores nothing (`agent_tools.py:182-186`) | `tools.py:408-422`, `hud.js` view.focus | Same; the HUD asks the owner first (permission data) |

### Differences from the overlay (each is the owner's to confirm)

- D1: No lead sections (Modes and captures, Approvals, Kept items): those features are not built in the HUD.
- D2: No layout, panels or docks file warnings: the HUD has no such files; its registry is records, and an entry
  that cannot be drawn is listed instead.
- D3: No hotkey, item or widget rows (keycaps, cards, tables...): no HUD setting needs them yet.
- D4: The window moves and resizes only in edit mode (the HUD's rule for every dock); the overlay's moves any time.
  Changed in review (L1): it now moves by its title bar and resizes by its corner any time, as the overlay's does
  (`frame.moves_any_time` on `hud.settings`); rows 13 and 19 above show the build before that.
- D5: A text value is saved by its check icon, not on blur, Enter or Tab: keys act as nobody on the HUD, so only a
  click can save it.
- D6: No dry-run draw of every dock before a value is stored (`cog.py:138-159`): values are bounded by their schema.
- D7: Reset is a "Back to the defaults" foot on each look group (Look, Motion, Spacing, Sizes); the overlay has a
  reset foot only on Hotkeys. Changed in review (L2): the shipped groups have no Reset foot; the foot stays as data a
  group record may carry (the VM's Test group), for Hotkeys when the HUD has it.
- D8: A list row's own secret fields are not supported (no such list in the HUD).
- D9: Settings sits at a fixed place under the control dock (top right, 16 in, 68 down) and does not follow the
  control dock if it is moved; the grid placement on fix/dock-placement would place it as the overlay's layout does.
  Closed on fix/settings-under-control: it now opens under the control dock wherever it is, above it in a bottom
  corner (`under-control/README.md`).
- The look settings' defaults are REQ-0031's (menu gap 10, menu padding 6), which changes the HUD's look from
  before this branch (it had gap 6 and padding 4).

### Not checked, and why

- Motion (menu and window open and close): it lasts 160 to 200 ms; a screendump cannot show it. The values reach the
  page (`model.look`), and closing waits for the leave motion (log `shown again` after each reopening).
- The narrow layout (cards under 720 px): the VM's window is 829 px wide; it was looked at headless only.
- List edit (the edit icon): unit tested (`tests/test_settings.py`), not clicked in the VM.
- Secret clear: unit tested, not clicked in the VM.

## The overlay build thread's write-up

`docs/reference/overlay-buttons-by-overlay-thread.md`, Parts 0 and 1. Each Part 1 step was checked against the
overlay's code (ranges in `docs/reference/overlay-buttons/settings.md`, last section); none differs from the code.
What it adds over the first version of the pseudocode (padlock, ⋯ and × on the window; the lead sections;
`settings_open`; the writes by `voice_set`, `lights_set` and `overlay_on_request`; the key's failed state; the
lost-window case) is now in that file.
