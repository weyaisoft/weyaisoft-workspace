# Capture modes, the override and kept items (Settings: Modes and captures, Kept items)

REQ-0046. Read from `D:\Projects\Synapse_Overlay` at master `885a329` (newer than the `eccb6d3` the other files in
this folder were read at; the mode code is unchanged in substance). Paths are relative to that repo.

## Read-back (how this build reads REQ-0046)

What will be built:

1. A modes store, `store.modes`, holding one `mode` record per mode: name, the captures it allows (any of mic,
   pc_audio, screen, region, page_watch, camera, key_input), its keep rules (labels such as notes and todos), locked,
   and copied_from (for the record only). Two ship locked for good: Off (`mode.off`, no captures, keeps nothing) and
   Note-taker (`mode.note-taker`, mic and pc_audio, keeps notes and todos). The owner's own are records he owns in the
   same database, so they survive restarts as every record does.
2. The captures list (id, label), the words the window, the asks and the tools say, and the permission rules for the
   asks are records too: `hud.modes` (kind `mode_list`) under `store.modes`.
3. Synapse's mode state, `state.modes` (kind `mode_state`, made by Synapse, never shipped): the active mode, the
   captures switched on (always within what that mode allows), the hidden shipped modes, the override and its time,
   and a version every change raises. Switching to a mode turns on every capture it allows. A missing or refused
   active mode falls back to Off whenever the modes are read, start included.
4. Every mode is checked when read: one that fails the mode kind's schema, takes a shipped mode's id (`mode.off`,
   `mode.note-taker`, by its id or the id it names), or takes a name already taken (ignoring case, shipped names
   included, shipped modes read first, then the owner's in id order) is refused with the reason, listed as refused and
   never used. A shipped mode must be locked. A write that would do any of this is refused with the reason and nothing
   changes.
5. Settings window, Modes and captures group: one line per mode (the active one marked, with its captures and keep
   rules, a lock icon), with Use, Hide or Show (shipped, not Off), Lock or Unlock and Delete (the owner's own), and a
   Name field for one of his that is not locked; then a toggle per capture of the active mode.
   - A toggle the active mode lists switches at once, on or off.
   - Switching on one it does not list asks on the trusted surface, naming the capture and what the copy keeps; on
     Approve the mode is copied into a new custom mode with that capture added, named plainly (`Note-taker + Screen`,
     numbered when taken), and Synapse switches to it with what was on plus that capture. When one of his unlocked
     modes already has exactly those captures and keep rules, the ask offers that mode instead and Approve switches
     to it. The original mode is untouched. A copy holds the whole definition.
   - Lock applies at once; Unlock asks. Rename applies at once on an unlocked mode of his.
   - Delete always asks, naming the mode, whether it is locked, that it is the active mode (Synapse switches to Off
     first) and that kept items stay. A locked mode can be deleted from that ask. Shipped modes have Hide and Show,
     never Delete; Off has neither. Hiding or deleting the active mode switches to Off first.
   - After a delete Synapse checks the record is gone and the mode no longer listed, or reports it still there.
6. Agent tools, as tool records: `mode_active` (mode id, name, version, captures allowed and on, keep rules, override
   on; with `after_version` it waits up to `timeout_s` for the version to pass it), `modes_list` (every mode with
   shipped and hidden flags, and every refused one with the reason) and `mode_request` (switch, hide, delete). A
   switch that turns on nothing beyond what is on now and keeps nothing the active mode does not applies at once;
   anything else is an ask in the mode's words; the grant the owner's Approve gives is used by calling again, and the
   switch is made only if it still adds nothing beyond what the ask named. No tool approves, locks, unlocks, edits,
   sets bypass or switches the override.
7. The override (Kept items group): only the owner turns it on, after an ask on the trusted surface; while on, a standing
   warning stays on screen above every window, and closing it (its x, the owner's real click) turns the override off.
   Off applies at once. No tool and no token turns it on. It raises the mode version, so capturing services see it in
   `mode_active`.
8. Kept items (Kept items group): for each service whose Services row has Keeps items on, its kept items from the
   service's own `kept_list` tool, by session (newest first) and item, with Refresh, Delete all, Delete per session
   and Delete per item (each asked once on itself, as the window's other deletes are), sent to its `kept_delete`, and
   the line of what its after-check found. Every reply is checked against `data/schemas/kept.v1.schema.json` (the
   overlay's `overlay-kept.v1`); one that does not fit is shown with the rule it broke and never acted on. Deleting a
   mode never deletes kept items.

What will not be built here, and why:

- The captures themselves (recording audio, screen and so on) and each capturing service's own enforcement (confirm
  the mode before starting and on every version change, run only the captures on, keep only what keep allows, stop
  when it cannot confirm). REQ-0046 puts that on each service; Synapse's part is `mode_active` and its wait, which
  this builds. Scene capture (REQ-0048, PR 284, not merged) is the first capturing service in the HUD; making it
  follow `mode_active` belongs to that work.
- Approval modes (ask or bypass per client) and their standing warning: the overlay's settings.py has them beside
  modes, but REQ-0046 only says agents never set bypass. The HUD's bypass lives in core/permissions.py already.
- A kept item delete whose service answers `needs_approval`: the HUD has no needs_approval path for a service tool
  called from code yet. Such a reply is shown as not done, with the reason.

Unclear points, and how they are read (none changes what the owner sees or what is kept):

- "After a delete Synapse checks the file is gone": in the HUD a mode is a database record (REQ-0011 makes modes a
  store), so the check is that the record is gone and the mode no longer listed.
- Rename: the overlay lets only the name of an unlocked custom mode change from the panel (settings_panel.py:325-330);
  REQ-0046 says "renameable". Captures and keep rules are changed only by copying, as here.

## Overlay behaviour as pseudocode

### Modes and the state (synapse_overlay/settings.py)

```
CAPTURES = mic, pc_audio, screen, region, page_watch, camera, key_input             # 110
LABELS   = Mic, PC audio, Screen, Region, Page watch, Camera, Key input              # 111-112
mode doc = {mode_id, name, captures, keep, locked, copied_from?}  schemas/overlay-mode.v1.schema.json
mode_problem(doc): schema first; mode_id/copied_from pattern; name: no line break, control char, end space  # 135-145

load():                                                                              # 196-222
  for shipped then owner's folder, files in name order:
    not JSON -> refused(file, reason)
    problem = mode_problem or _clash -> refused(file, reason)
    else modes[mode_id] = doc
  Off missing or not shipped -> nothing runs (SettingsError)
  state.mode_id not in modes -> Off; captures on kept to what the mode allows; changed -> _set (version + 1)
_clash: file name != mode_id; shipped and not locked; owner's using a shipped id;
        name taken ignoring case                                                     # 225-235
_write(doc): mode_problem; name taken (other ids) -> refused; write file; load()     # 237-247
_state: {mode_id, on (in CAPTURES order, only known), version, override_on}           # 266-275
_set(mode_id, on): active = mode_id, on = on within allowed, version + 1, notify      # 282-287
```

### the owner's controls

```
switch(mode): hidden -> refused; _set(mode, every capture it allows)                  # 399-404, 581-587
capture_set(capture, on):                                                             # 406-438
  off, or on and the mode allows it -> _set at once -> applied
  else captures = allowed + capture
       match = an unlocked mode of owner's with exactly these captures and keep      # 629-633
       match -> ask "Turn on X? M does not allow it. Switch to your mode "N", which allows ... and keeps ...?
                     M stays as it is."
       none  -> name = _free_name(M.name, " + X")                                     # 635-642
                ask "Turn on X? M does not allow it, so it will be copied to a new mode "name" that allows ...
                     and keeps .... M stays as it is."
       on Approve _copy_on:                                                           # 649-677
         M no longer gives the captures/keep the ask named -> refused "things changed since the ask"
         target = match now, else new {id _free_id(name), name (fresh if taken), captures, keep, locked false,
                  copied_from M}; written; switch to target with on + capture (copy removed if the switch fails)
edit(mode, name): owner's and not locked; checked; written; active -> version + 1    # 440-465
lock(mode): owner's -> locked true at once                                           # 467-472
unlock(mode): owner's, locked -> ask "Unlock N? It can then be edited."              # 474-481, 679-681
hide(mode): not Off, shipped only; active -> Off first; hidden += mode                # 483-491, 612-617
show(mode): hidden -= mode                                                            # 493-500
delete(mode): owner's only ("it can be hidden, not deleted") -> ask                  # 573-578
  words: "Delete N? It is locked|not locked. [It is the active mode, so the overlay switches to Off first.]
          Anything the override kept stays; it has its own delete controls."         # 619-627
  on Approve _delete_now: active -> Off first; unlink file; load();                   # 683-700
          file still there or still listed -> still_there (reason) else deleted
override_set(on): off or already on -> at once; on -> ask (words 512-514)             # 502-518
  _override_now: override_on, since, version + 1; warning shown or cleared            # 520-532
  warning closed (or lost) -> _override_now(false)                                    # 534-536
asks: approvals.ask with apply; outcome applied|deleted|refused|still_there           # 726-746
```

### Agents (settings tools)

```
mode_active(after_version?, timeout_s): wait until version > after_version or timeout;
  {mode_id, name, version, captures_allowed, captures_on, keep, override_on}          # 313-332
modes_list: shipped first (Off leading), then owner's by name; shipped, hidden flags; refused   # 334-342
mode_request(action switch|hide|delete, mode_id):                                     # 344-374
  switch: beyond = captures it turns on not on now; kept = keep labels the active mode lacks   # 589-598
          neither -> switch at once, applied + mode_active
          else ask "Switch to N? This turns on .... It keeps ..., which A does not."
               on Approve _switch_as_asked: anything beyond what was named -> refused, ask again   # 600-610
  hide: _hideable -> ask "Hide N? You can show it again in the settings panel. [active words]"
  delete: owner's only -> ask with the delete words
  refused -> {status refused, reason}
```

### The panel (synapse_overlay/settings_panel.py)

```
mode line: label name; text "Active · Captures: ... · Keeps: ... [· Hidden]"          # 106-110
  acts: Use (not active, not hidden); shipped: lock icon, Hide/Show (not Off);
        owner's: Unlock (locked) or Lock, Delete; Name field when not locked         # 112-131
capture rows: a toggle per capture, value = on; not allowed -> help
  "Not in this mode. Turning it on asks to copy the mode with it."                   # 134-141
override row: "Override: keep everything", help "[On since T.] For testing: services keep captures and
  transcripts until you delete them here. Turning it on asks first; closing its warning turns it off."   # 144-149
kept rows per service with kept on: All line (Refresh, Delete all, last check's line), each session newest
  first (Delete session), its items (Delete); every delete asked once on itself       # 276-306, 560-583
kept_list: reply checked (list_reply), ids unique, else not acted on                   # 423-437
kept_delete: inputs checked; reply checked; "deleted N (what); checked: none left | K still there |
  but it did not check afterwards"; listed again; its list disagreeing -> failed      # 439-473
a click names its line by position, label and text as drawn, else "the list changed; try again"   # 348-355
```

### The standing warning (synapse_overlay/approvals.py)

```
override_warning_show: a toast kept above other parts, reserved key, "The override is on ... Close this to
  turn the override off."                                                             # 375-388
closing it (or the host losing it) -> on_override_closed(by) -> override off           # 245-262
```

## What the HUD lacks for this, and where it goes

| Overlay | HUD before this | Built here |
|---|---|---|
| modes/*.json, runtime/settings/modes | nothing | `store.modes` with `mode.off`, `mode.note-taker` (data/seed/modes/), kind `mode` |
| settings_state, modes_hidden tables | nothing | `state.modes` (kind `mode_state`), made by `synapse_hud/core/modes.py` |
| CAPTURES, LABELS, the words in code | nothing | `hud.modes` (kind `mode_list`): captures, words, permission rules |
| settings.py mode methods | nothing | `synapse_hud/core/modes.py` (Modes) |
| asks with apply | the owner's runs ask through behaviours (resume) | capability `mode.ask` run as the owner through `behaviour.mode_ask` |
| agent settings tools | none for modes | tool records `mode_active`, `modes_list`, `mode_request` |
| settings_panel.py groups | registry rows only from settings | setting records with `live` (drawn and changed by code), row kind `items` in draw.js |
| override warning toast | no standing warning surface | `hud.override` surface (store.surfaces), drawn and closed as the ask is |
| kept_list/kept_delete calls | Services.call | `synapse_hud/core/kept.py`, schema `data/schemas/kept.v1.schema.json` |
| services row "Keeps items" | `kept` field on the service kind, already a Services row field | read by kept.py |
