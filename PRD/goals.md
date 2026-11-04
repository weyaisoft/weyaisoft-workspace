<!-- trace: BRN-0002 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0029 REQ-0033 REQ-0035 REQ-0036 REQ-0047 REQ-0048 REQ-0045 REQ-0046 REQ-0032 -->
# CAS goals, in build order

CAS is owner's app shell, built from capsules: schemas and capsule documents make the UI. This page is the first
release's feature list in the order the team builds it (AGENTS.md, "features first"). Every ticket names one of these
requirements on its `Advances:` line. Each goal ends with the check owner runs himself: open CAS with
`python scripts/cas.py`, do this, see that.

Draft written by the lead on 2026-11-04 from REQ-0022 and the requirements it lists. owner corrects the order and
the contents; until he does, the team builds from the top.

| # | Goal | Requirement | Done when (its acceptance) | owner's check |
|---|---|---|---|---|
| 1 | Themes restyle the whole shell live | REQ-0033 | Switching theme restyles every capsule with no reload; a theme that fails the contrast check is refused with its failing pair; reduced motion stops every animation. | Settings: pick another theme and watch every capsule change at once; pick a low-contrast theme and see it refused with the pair named. |
| 2 | Every form and lifecycle has a capsule that shows it | REQ-0029 | Each form and lifecycle has a capsule in CAS that shows it, and none is decided by a capsule's key. | A Gallery page shows one capsule per form (full, compact, line, icon, ...) and per lifecycle; each looks and behaves as its type says. |
| 3 | The app map shows the whole shell | REQ-0035 | Every compiled capsule and wire is in the map; search finds any capsule by name or id; restoring from the map brings a hidden capsule back; zooming into a capsule shows its direct children, their wires and a stub for each wire leaving it. | Open the map, search "note", zoom into the header, hide a capsule and bring it back from the map. |
| 4 | Capsules list what they can do, and a command language strings actions together | REQ-0047 | Every CAS capsule type publishes its capability list; a valid command makes the change set its actions describe; an unknown capsule, action or value is refused with the reason and the valid choices. | Type a command that moves the note and renames a tab; see one change; type a wrong name and see the choices. |
| 5 | The command bar suggests as you type and previews live | REQ-0048 | Suggestions list only valid actions and values; after each keystroke the preview equals the text applied to the world; nothing saves before Enter; Enter saves one change set that appears in history and rolls back. | Type in the command bar and watch the shell preview each keystroke; press Escape and nothing changed; press Enter and it's saved. |
| 6 | One failing capsule never takes the shell down | REQ-0036 | A capsule forced to fail leaves the rest working; half-arrived data never renders; the responsiveness gate passes; every screen works at 375 px. | Break one capsule's data and see only that capsule show its error; everything else keeps working, also on a phone-width window. |
| 7 | History and selective rollback | REQ-0045, REQ-0046 | An as-of query returns the state that held then; rolling back a selection restores exactly those capsules and leaves the rest; the rollback appears in history with its maker. | Change three things, roll back one of them from history, and see only that one go back. |
| 8 | The keyboard reaches every action | REQ-0032 | Each opening route works; a keyboard-only pass reaches every action on every CAS screen; focus returns where it was. | Unplug the mouse and do goals 1 to 7 by keyboard. |

Already working, kept working: the frame (REQ-0028), placement and named layouts (REQ-0030), settings as capsules
(REQ-0031), text keys and help (REQ-0034).

Not in this release's build order yet (later, or on owner's word): the scripting limits and test capsules beyond what
these goals need (REQ-0037 to REQ-0041), spatial awareness (REQ-0043), signals and tokens (REQ-0044), the capability
matrix's extra reports (REQ-0050), secrets (REQ-0051).
