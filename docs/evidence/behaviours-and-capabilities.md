# Evidence: behaviours and capabilities (IMP-0007, TST-0004)

Built and tested on the owner's PC inside the repo only: the repo `.venv`, temp databases under the system temp folder
(removed by each test), an injected clock, no sleeps, never `runtime/hud.db`. The only stand-ins are true boundaries:
a loopback HTTP service inside the test process serving a real UTCP manual (ephemeral port on 127.0.0.1), and
Windows' window calls (which windows exist, bringing one forward). Programs really start, hidden.

## What was built

- **Capability registry** (`synapse_hud/core/capabilities.py`): named code capabilities, each with a description, a
  JSON Schema for its inputs, the other nodes it acts on, its own checks and its run. The framework set:
  `event.send`, `setting.change`, `open` (a menu or dock beside the element), `show` (show, hide or toggle parts),
  `program.start`, `program.close` (`synapse_hud/core/programs.py`) and `tool.run` (`synapse_hud/core/services.py`).
  `describe()` lists them for the generated matrix. Speak, lights and other feature capabilities are added later as
  new entries.
- **Behaviours** (`synapse_hud/core/behaviours.py`): the one behaviour kind `{capability, inputs}`; any input at any
  depth may be bound to a sibling control's value (`{"$control": id}`: same parent and owner, a kind with a `changed`
  output) or to a setting as the cascade resolves it at the element (`{"$setting": name}`). `check()` is the "when
  set" check (capability known, the element's kind lists it, bindings real, inputs fit the capability's schema and,
  for `tool.run`, the tool's own schema from its manual, read fresh); `run()` repeats every check when run.
- **Under the permission engine**: the action is `capability:<name>`, resolved on the element and on every node the
  capability acts on; the strictest answer stands and that node's request decides: allow runs, deny fails, ask
  waits with an ask id until the caller brings the owner's single-use grant (bound to caller, action and the SHA-256 of
  the inputs as bound) or is in bypass.
- **Reporting**: each run reports to the element's owner as events: started (running, with the pid for a program),
  done at once, waiting or failed; then done (result or exit code), failed or cancelled. Runs, events and what is
  shown (`View`) are live state in memory.
- **Programs**: no shell, `CREATE_NO_WINDOW`; scripts through PowerShell, `cmd /d /c` or this Python in their own
  process group; packaged apps by AppUserModelID; an open program (a window the owner sees, however started) is brought
  to the front instead of started twice; close asks windows with WM_CLOSE and never kills; a script's tree is asked
  to end and ended only after `program.end_wait_s`.
- **tool.run**: services are `service` records in `store.services`; manuals read with utcp 1.2.0 over loopback
  only, the token from a named secret, never in a run, event or error.
- **Data**: every element kind (button, the content kinds, the mark kinds, menu entry) lists the seven capabilities;
  the behaviour kind declares the `program` setting (`start` background or front, `front_wait_s`, `end_wait_s`) and
  `events_kept`; new `kind.service` and `store.services`. `psutil==7.2.2` (Synapse_Overlay's pin) added to
  requirements.txt for process lookups.
- **Merge fix**: with `kind.dock` holding `*` (IMP-0006), nothing stopped deleting `kind.button` while the content
  kinds' schemas use its face, which main's store test expects refused. A kind whose schema refers to a kind that is
  not there is now a problem with the kind set (`synapse_hud/core/kinds.py`), so that delete is refused again.

## Checks run

`.venv/Scripts/python.exe -m unittest tests.test_behaviours -f -v`:

```
test_event_reaches_the_owner_after_an_ask_and_a_single_use_grant ... ok
test_moved_button_takes_its_new_docks_behaviour ... ok
test_program_starts_hidden_with_no_shell_and_reports_its_result ... ok
test_tool_run_takes_a_bound_controls_value ... ok
Ran 4 tests in 7.275s
OK
```

- A tool run takes a bound control's value: a choice beside the button is changed to `open`; the press calls the
  loopback service's `questions_list` through its UTCP manual with body `{"status": "open"}`; a wrong value is
  refused when set against the tool's schema; the token appears in no event.
- A program starts hidden with no shell and reports its result: `subprocess.Popen` received `shell=False` and
  `CREATE_NO_WINDOW`; the owner got running (with pid), then done with exit code 3.
- An event reaches the owner: an agent's press asks; the owner's grant lets it through once; the owner (only) gets the
  event with its controls' values; the spent grant does not work again.
- A button moved to another dock picks up the new dock's behaviour with no code change: its behaviour binds `start`
  to the `program.start` setting; in the program dock (start front) it is brought to the front; moved by its parent
  id alone to the scripts dock it starts in the background, and that dock's deny rule refuses an agent.

Each test was then run with the behaviour it guards patched out at run time (source untouched): bindings not
resolved, console not hidden, the event without its controls' values, the permission check skipped, the setting
read without the cascade. Every one failed.

`.venv/Scripts/python.exe -m unittest discover -s tests -f`: `Ran 27 tests ... OK` (the seed and kinds are shared core).

## Not covered here

- The open-state scan that lights a program's button while it has a window, and the trusted ask window, are live
  workers of the service and window host (IMP-0010, IMP-0012); this ticket gives them `Programs.open_pids()`,
  `Runs.of()` and `View`.
- The desktop actions are proven in a VM, not on the owner's desktop (below).
- No secrets store exists yet (REQ-0011): `Services` takes a `secret(name)` reader, and a service whose token is
  not readable fails in plain words.
- Switching layout on start or front (REQ-0007) waits for layouts (REQ-0054), as a later capability input.
- Runs, events and the view are in memory: a restart starts them empty.

## Security review A (fixes, regression tests)

Each fix has one test in `tests/test_behaviours.py`; each test was run against the code before the fix and failed.

- A `.bat` or `.cmd` script's arguments reached cmd's own parser: `x>file` created or overwrote a file (seen live on
  this PC, hidden, in scratch). Characters cmd acts on (`" & | < > ^ % ! ( )`, line breaks) are now refused, and the
  command line is built for `cmd /d /s /c` with quoting, so paths and arguments with spaces work
  (`test_batch_argument_cannot_reach_cmd`).
- A network or device program or folder path (`\host\share\x.exe`) made Windows connect out just to check the file;
  only full paths on a drive of this machine are accepted, checked before anything touches the disk
  (`test_network_program_path_is_refused_before_windows_looks_at_it`). `cmd.exe`, `powershell.exe` and
  `taskkill.exe` are run by their full path in the system folder, never searched for.
- Closing a script matched any process with the file on its command line (an editor with it open) and ended its tree;
  now only its interpreter. The tree is taken once as processes bound to their start time and the forced end uses
  psutil's kill, so a pid Windows has given to another process is never ended
  (`test_script_close_finds_only_its_interpreter_not_an_editor_with_it_open`).
- Open state and Close used the program's whole process family, so closing a launcher asked every game it started to
  close; now the program's own processes only
  (`test_close_asks_only_the_programs_own_windows_not_what_it_started`).
- tool.run resolved permission on the element only; it now also resolves it on the service record it runs on, so a
  rule on a service applies (`test_tool_run_asks_permission_on_the_service_it_runs_on`).
- Found in the VM: pressing a program the HUD itself started, with its window open, failed with "already starting or
  running; it has no window" instead of bringing it forward; the open check now comes first
  (`test_pressing_a_program_it_started_brings_its_window_forward`).
- Found in the VM: a packaged app installed outside `WindowsApps` (Settings, from `C:\Windows\ImmersiveControlPanel`)
  was started but never found again, so it never showed open and Close did nothing; its processes are now found by
  their package family name (`GetPackageFamilyName`) (`test_packaged_app_is_found_wherever_windows_installed_it`).

`.venv/Scripts/python.exe -m unittest -f tests.test_behaviours`: `Ran 11 tests ... OK`.

## Security review B (fixes, regression tests)

Each test below was run against the code before its fix and failed.

- A tool's reply, and the manual's tool schemas the "when set" problems quote, were not scrubbed for the service's
  token: a service that echoed its Authorization header put the token into the run's events. Both are scrubbed now, at
  any depth (`test_tool_run_takes_a_bound_controls_value`, whose test service now echoes the header).
- utcp-http followed a loopback tool's redirect to any https host, sending the inputs there. Every request utcp-http
  makes for the HUD, each redirect hop included, is now refused unless it is on this machine
  (`test_tool_redirect_off_this_machine_is_refused`).
- An approved agent-written service record could name any secret with a loopback manual URL, sending that secret to a
  server the agent runs. A secret is now read only for a service record owned by `owner` (written by the owner himself;
  the tool server sets the owner from the verified caller) or `synapse` (shipped)
  (`test_agent_written_service_gets_no_secret`).
- Closing a `.py` script matched IDLE editing it (`pythonw -m idlelib file`) and would have ended it; and a `.bat` or
  `.cmd` started with arguments, or with a space in its path, was never found (psutil splits cmd's `/s /c ""...""`
  line apart), so Close did nothing. A script's processes are now those whose command line runs it: cmd's `/c`
  command starts with it, PowerShell's `-File` names it, Python's script argument is it
  (`test_script_close_finds_only_its_interpreter_not_an_editor_with_it_open`,
  `test_script_close_finds_a_batch_script_it_started_with_arguments`). Checked live on this PC, hidden, in scratch: a
  `.bat` in a folder with a space, started with `two words` and `plain` as `program.start` starts it, was found by its
  `cmd.exe` alone and Close ended cmd, conhost and ping.
- BRN-0005: the `program` setting's front_wait_s and end_wait_s and `events_kept` are read from the cascade (the
  behaviour kind's defaults) with no copies in code, and which nodes are elements comes from each kind record's
  capabilities, not a list of kind names.

`.venv/Scripts/python.exe -m unittest -f tests.test_behaviours`: `Ran 14 tests ... OK`.

## Security review A, loop 2 (fixes, regression tests)

Each test below was run against the code before its fix and failed.

- Service records were found by name with no check that the name was theirs alone: an agent's record with the same
  name and an id that sorts first (`service.a_shadow`) took the owner's button's calls, sending its inputs to the agent's
  server (the test run before the fix shows the call reaching the agent's manual). A name two or more service records
  share is now refused, and the run's permission check covers every record of that name
  (`test_a_service_name_two_records_share_is_refused`).
- The token scrub cut out only the token as written: a URL carrying it (a tool whose template puts it in the query or
  path, quoted in an HTTP error's text) holds it percent-encoded, as aiohttp encodes it (`+` as `%2B`, a space as `+`).
  The scrub now also cuts out every percent-encoded form (`test_token_cut_out_when_percent_encoded`).
- Checked, no change: the redirect guard's URL reading against yarl's (the parser aiohttp sends with) on 32 crafted
  URLs (backslashes, `@`, `#`, tabs, decimal, octal and hex IPs, `0.0.0.0`, `localhost.`, IPv4-mapped IPv6): every URL
  the guard passes, yarl reads as loopback or refuses. The manual read, the tool call and an OAuth2 token request all
  go through the one wrapped function. Script matching was run through Windows' own argument splitting
  (`CommandLineToArgvW`) on the exact lines `program.start` builds (`.bat` and `.cmd` with and without arguments and
  spaces, `.ps1`, `.py`): Close finds each.

## VM proof (Cua Windows VM on linux-host)

`synhud-win-7`: Windows Server 2022 (build 20348), Cua image `ghcr.io/trycua/windows:2022`, QEMU, 4 CPUs, 8 GB,
Python 3.12.8 and psutil 7.2.2 in the guest. The harness ran the branch's `synapse_hud/core/programs.py` unchanged
(only its `Capability` import stood in) through `program.start` and `program.close` with a small run context, in the
desktop session. The VM was deleted afterwards (`cua sb rm -f`; gone from `cua sb list`, no VM folder, no QEMU
process).

| Action | Result | What showed it |
| --- | --- | --- |
| Bring a program's window to the front | Pass | Charmap started with `start: front` took the foreground; Notepad started in front of it; pressing Charmap again reported `done {open: true, front: true}`, Charmap was the foreground again and no second copy started. |
| Ask its windows to close | Pass | Charmap (started by an earlier run, found by its path) was asked (`asked: 1`) and exited by itself with code 0. Notepad with unsaved text was asked and stayed running, showing "Do you want to save changes to Untitled?". |
| Start a packaged app | Pass | Settings by its app ID started (pid of `SystemSettings.exe`) with a window; pressed again it was found by app ID and brought forward; Close asked its window (`asked: 1`), the window went and the process ended. |
| End a script's process tree | Pass | `tree.ps1` (PowerShell starting a hidden `ping`) ran with no window of its own; only its PowerShell process matched, not the Notepad that had the file open. Close asked the tree's four processes to end (the `ping` child went on the ask), waited `end_wait_s` (3 s), then ended the two left, PowerShell among them (exit code 15); all were gone and Notepad was untouched. |
| `.bat` quoting and refusal | Pass | `echo args.bat` (space in the path) with `two words`, `a,b`, `plain` received `[two words][a,b][plain]`; an argument with `>` was refused. |

Evidence is in ignored scratch, not in Git, under `temp/vm-imp-0007/`: the run logs `vm_proof_log.txt` (front, close,
script and a first app run against a Settings left open) and `vm_proof_app.txt` (the clean app run); in-guest
screenshots `guest/front_1_notepad_in_front.png`, `guest/front_2_charmap_brought_forward.png`,
`guest/close_unsaved_notepad_asks.png`, `guest/app_settings_started.png`, `guest/script_running_hidden.png`; Cua
screenshots `cua_after_<step>.png` and `cua_front_final.png` with the matching QEMU screendump
`qemu_front_final.png`; and the harness in `harness/`.
