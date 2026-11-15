# Evidence: Hide everything with an ask up, and the agent hide tool (review/hide-and-fields, 01c6b586)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-hidecheck`, a disk fork of `synhud-win150`: 150% scaling,
Windows' text size 110%, 1280x800), removed afterwards with its pack folder. Nothing ran on the owner's PC. Build:
01c6b586 packed by `tests/vm_host/pack.sh` with the VM-only test docks, fresh database (`fresh.sh`). Every picture is a
QEMU screendump. Every click and key is hardware input through QMP (`tests/vm_host/host/qclick.py`). The agent is
`tests/vm_host/agent.py` calling the tool server as `agent:alpha` with its own token. The steps are `run.sh`.

The ask surface's click delay is `answer_after_s` = 1 s (`data/seed/kinds/permission.json`).

## Results

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | An ask is up (`agent:alpha` presses Edit: 202, `ask-4eccd9a78957f4c2`). The owner presses Hide on the Notifications dock (hardware click at 517,57): Control, Programs and both test docks hide, the ask surface hides too, Notifications stays; the key shows the open eye and reads Show everything | Pass | `r1-01-ask-up.png`, `r1-02-after-hide.png`, `r1-03-show-everything-label.png`; windows listed after the click: `hud.ask` and every dock but `hud.notifications` at -21333 (put away) |
| 2 | Show everything (hardware click): every dock and the same ask come back; a hardware click on Approve sent straight after is refused; after 2 s a click on Approve answers it | Pass | `r2-01-shown-click-too-soon.png` (ask back, still pending), `r2-02-approved-after-delay.png`; log `15:34:42 hud.ask: shown again`, `15:34:43 ask: a press that was not the owner's mouse click on the ask was ignored`, `15:34:46 ask ask-4eccd9a78957f4c2: approved by the owner's click` (the same ask id as row 1) |
| 3 | The agent's `hide` tool. `hidden` true asks (`r3-01`), approved by hardware click; another ask goes up (Edit), then `hidden` true with the grant: `200`, `"state": "done"`, `"result": {"hidden": true}`: every dock but Notifications hides and the ask stays up and answerable. `hidden` true again: its ask queues behind the Edit ask (`r3-03`), the owner refuses the Edit ask by hardware click, the hide ask shows (`r3-04`), approved; the call with the grant gives `{"hidden": true}` and everything stays hidden, the key still reads Show everything. `hidden` false (asked, approved, called with the grant): `{"hidden": false}`, every dock back, the key reads Hide everything | Pass | `r3-01` to `r3-09`; windows listed at `r3-02`: `hud.ask rect=(277,174,575,319)`, `hud.notifications rect=(323,16,443,60)`, every other dock at -21333; at `r3-05` every dock but Notifications still at -21333 (the ask surface away because no ask is pending); at `r3-08` every dock back at its place |
| 4 | Text-field rows from `../README.md` (rows 6 to 10): a click focuses the Note field; Tab gives focus back (foreground Notepad, `abc` kept); Escape restores `abcxyz` to `abc` and gives focus back; Enter gives focus back (`abc12` kept); each click after Tab, Escape or Enter, with the pointer unmoved, focuses the field again; Notepad's text at the end is `''` | Pass | `r4-01` to `r4-06`; foreground after each click `Synapse HUD hud.test`, after each key `Untitled - Notepad`; log `field blurred; foreground given back True; the field is still under the pointer` three times |

## Not checked here

- Grants are single use, so each agent hide call in row 3 needed its own ask and Approve; the agent's tool was not run
  with a standing allow rule.
- The hide hotkey (the HUD registers none), as in `../README.md`.
