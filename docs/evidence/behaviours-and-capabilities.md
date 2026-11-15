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
- Bringing a window to the front, WM_CLOSE, packaged-app activation and ending a script's tree were not exercised
  live (they act on the owner's desktop); they are ports of Synapse_Overlay's working calls, for the VM proof.
- No secrets store exists yet (REQ-0011): `Services` takes a `secret(name)` reader, and a service whose token is
  not readable fails in plain words.
- Switching layout on start or front (REQ-0007) waits for layouts (REQ-0054), as a later capability input.
- Runs, events and the view are in memory: a restart starts them empty.
