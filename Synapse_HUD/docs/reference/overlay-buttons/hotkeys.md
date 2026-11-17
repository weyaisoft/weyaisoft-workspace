# Hotkeys (Settings, Hotkeys group, and the keys themselves)

Read from `D:\Projects\Synapse_Overlay` at master `885a329` (2026-11-17). Its `synapse_overlay/` and `schemas/` are the
same as at `eccb6d3`, the commit the other files here were read at (`git diff --stat eccb6d3 885a329 --
synapse_overlay schemas` is empty). Paths are relative to that repo.

## 1. What the owner sees and does

Four keys work anywhere in Windows while the overlay runs:

| Action | Default | What it does |
|---|---|---|
| Hide everything (`hide`) | Ctrl+Alt+Backspace | Hides every part, the Notifications dock too; pressed again, shows everything |
| Edit mode (`edit`) | Ctrl+Alt+Enter | Turns edit mode on or off for every part, as the Control dock's Edit key |
| Launcher (`launcher`) | Ctrl+Alt+L | Opens or shuts the launcher, even while everything is hidden |
| Settings and themes (`themes`) | Ctrl+Alt+T | Shows everything if it was hidden, then presses the Control dock's Theme key (its Theme menu) |

Settings has a Hotkeys group listing the four, each as a keycap showing its key. He clicks a keycap ("Press keys…"),
presses the new key, and it is saved at once; Esc cancels. Under the group: "Back to the default keys" with a reset
icon that asks once. A key that cannot be one is refused at the top of Settings with the reason. When another program
holds a new key, the action stays on its old key and a line under the group says so. The keys' tooltips (Edit, Theme,
Hide everything) name his keys, not the defaults.

## 2. Behaviour

### The names (hotkeys.py)

```
ACTIONS  = hide, edit, launcher, themes                       # hotkeys.py:13, the order the cog lists them
DEFAULTS = hide Ctrl+Alt+Backspace, edit Ctrl+Alt+Enter,
           launcher Ctrl+Alt+L, themes Ctrl+Alt+T              # hotkeys.py:14; schema default overlay-settings.v1:400
LABELS   = hide "Show or hide the overlay", edit "Edit mode",
           launcher "Launcher", themes "Settings and themes"   # hotkeys.py:25 (used in the refusal and note words)
MODIFIERS, in written order: Ctrl 0x2, Alt 0x1, Shift 0x4, Win 0x8   (RegisterHotKey's MOD_ bits)   # hotkeys.py:15
KEYS: A-Z and 0-9 (their character codes), F1-F24 (0x70-0x87), Backspace 0x08, Tab 0x09, Enter 0x0D, Space 0x20,
      PageUp 0x21, PageDown 0x22, End 0x23, Home 0x24, Left 0x25, Up 0x26, Right 0x27, Down 0x28,
      Insert 0x2D, Delete 0x2E                                                                    # hotkeys.py:16-19
WINDOWS_OWN = Ctrl+Alt+Delete, Win+L, Alt+F4, Alt+Tab, Alt+Shift+Tab, Ctrl+Alt+Tab, Alt+Space,
              Ctrl+A C F N P S T V W X Y Z, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Shift+Z                 # hotkeys.py:22-23
NAME_MAX = 40                                                                                      # hotkeys.py:24
```

### A key's name

```
parse(name):                                                         # hotkeys.py:28-40
  not a string, or longer than NAME_MAX           -> none
  split on "+": modifiers..., key
  key not in KEYS, a modifier twice, a modifier not in MODIFIERS,
  modifiers not in the written order, or none of Ctrl, Alt, Win      -> none
  -> (OR of the modifiers' bits, the key's code)
the schema's pattern allows the same names (overlay-settings.v1 $defs hotkeys, each field x-hotkey true)
```

### Refused (problem)

```
problem(keys {action: name}, layout_keys {letter: "part in Layout"}, typed):          # hotkeys.py:79-103
  keys is not exactly the four actions        -> "the hotkeys are hide, edit, launcher, themes"
  for each action in order:
    parse(name) is none                         -> "'<name>' is not a key the overlay can hold (Ctrl, Alt or Win and one key)"
    name in WINDOWS_OWN                         -> "<name> is a key Windows or every program needs"
    typed(name) gives a character               -> "<name> types <char> on this keyboard"
    an earlier action has the same name         -> "<name> would do both <label a> and <label b>"   (labels lower case)
    name is Ctrl+Alt+<letter> a layout gives a part -> "<name> already shows <part in Layout>"
  else none
the first reason only; checked on every change (settings.py:2303-2309) and on load (settings.py:2265-2280:
  stored keys that no longer pass fall back to the defaults, and are listed in Settings' warning)
typed(name), types_character: only for Ctrl+Alt(+Shift)+key; for each keyboard layout this PC has
  (GetKeyboardLayoutList), ToUnicodeEx with Ctrl and Alt down (AltGr), Shift too if named, flag 4 (leave a half
  typed dead key alone): a printable character, or a dead key, means it types   # hotkeys.py:47-76
  off Windows: none. A key already saved is re-read with NO_TYPING (a keyboard added later never
  makes his saved keys, or the defaults, unreadable)                          # hotkeys.py:43-44, 79-83
layout keys: every Ctrl+Alt+<letter> a usable layout gives a part, the first naming it (layout.py:246-258)
```

### Setting a key (Settings, Hotkeys group)

```
the setting: hotkeys, an object {hide, edit, launcher, themes}, group Hotkeys, order 1, help "Click one, then press
  Ctrl or Alt plus a key. Esc cancels."                                       # overlay-settings.v1:400
row kind hotkey (x-hotkey true, cog.py:738-739): one keycap per action (panel.html:1953-2009)
  mouse over the keycap -> the host lets the window take focus (field on), as a text field (panel.html:1976-1977)
  click -> "Press keys…", pressed look, read out; page sends keys {on: true} (panel.html:1985-1994)
       host: only a panel drawing a hotkey row may (host.py:1293-1298, 2049-2052); pause_own_keys: lets go of
       every own key and every layout key so the press reaches the page (host.py:2036-2046, 1643-1648, 2063-2065)
  keydown while waiting (panel.html:1995-2007):
     Tab with no Ctrl/Alt/Win -> stop waiting (Tab moves on)
     Escape                   -> stop waiting, nothing changes
     a modifier alone         -> keep waiting
     keyName(e): from KeyboardEvent.code (KeyA..KeyZ, Digit0..9, F1..F24, Backspace, Tab, Enter, NumpadEnter as Enter,
       Space, PageUp, PageDown, End, Home, Insert, Delete, ArrowLeft/Up/Right/Down as Left/Up/Right/Down)
       modifiers in the order Ctrl, Alt, Shift, Win (metaKey)                 # panel.html:1938-1952
     not one of those keys    -> "Key not supported", keep waiting
     no Ctrl, Alt or Win      -> "Add Ctrl or Alt", keep waiting
     else stop waiting; if it differs, {op: set, field: <action>, value: name}
  stop waiting (also on blur, a redraw, or that panel closing): keys {on: false} -> the host holds the keys again
       (host.py:1057, 2036-2046)
  the service: Registry.set -> problem(...) -> refused: the reason at the top of Settings; else stored, layout.hold(new)
       (settings.py:2459-2472), and the next show's ui carries the new keys to the host (settings.py:1013)
foot of the group: "Back to the default keys", a restart icon "Reset the hotkeys" that asks once
  (panel.html:2971-2981) -> {op: reset} -> the setting back to its default (cog.py:638-639, settings.py:2498-2504)
```

### The host holding the keys

```
start: --keys <JSON> (his keys, checked with NO_TYPING) or the defaults        # host.py:2160-2169, client.py:272-279
hotkey thread (own message queue, hotkey_loop host.py:2104-2123):
  hold the own keys (_register_own_keys), then a 5 s thread timer (OWN_RETRY_MS host.py:95, 2111)
  WM_HOTKEY with id 1-4 -> on_hotkey(action) on a thread of its own (host.py:2113-2114, ids host.py:101)
  WM_APP_OWN (keys changed or a pause) -> _register_own_keys; WM_TIMER -> retry_own_keys (host.py:2126-2138)
_register_own_keys (host.py:2060-2091):
  want = {} while paused, else his keys (or the defaults)
  changed = actions whose wanted key differs from the held one
  let go (UnregisterHotKey) of each changed action's held key
  try every changed action's new key (RegisterHotKey, MOD_NOREPEAT): one may be another action's old key, freed above
  each refused: hold its old key again, unless another action now holds that key
  the error "hotkeys taken by another app: <key> (error <n>), ..." once per new set of refused keys (host.py:2086-2088)
  unless paused: send keys {held, want} (host.py:2089-2090)
retry_own_keys: while not paused and held != wanted, try again (host.py:2094-2101): closing the program is enough
on_hotkey (host.py:1626-1630):
  hide     -> toggle_all(): Hide everything with bell_stays false, so the Notifications dock hides too
              (host.py:1506-1510; the owner 2026-11-13: the key brings it back)
  edit     -> toggle_edit(): edit mode over for every part but toasts and the launcher (host.py:1572-1579)
  launcher -> toggle_launcher(): no launcher drawn -> error "no launcher is shown (Ctrl+Alt+L)"; else open or shut it
              (host.py:1582-1590); it shows even while everything is hidden (host.py:699-702)
  themes   -> open_themes(): no Control dock -> error "the settings cog is not shown"; everything hidden -> show
              everything; then the Control dock's Theme key is clicked (host.py:1593-1604)
the cog's note (main.py:179-190, client.py:414-428, hotkeys.py:113-124):
  only once the host has tried what is set (held_for == want)
  "Another program holds <keys>, so <Label> is still on <old>[; ...]. Close that program or pick another key."
  (an action holding nothing: "<Label> has no key")
```

### Texts that name a key

```
a dock key with a hotkey action (Edit, Theme, Hide everything): its tooltip is "<label> (<his key>)"
  (dock_keys.json:6, 8, 17; dock_keys.py:73-77)
the launcher's Edit overlays entry names his edit key (panel.html:3153-3155)
scene_get's why-hidden text names his hide key (scene.py:72-90)
```

### Stored

```
the hotkeys setting in the settings store (settings_values key hotkeys); held keys, the pause and the note's state in
  host and client memory only
```

### Failure cases

```
a key another program holds: the old key stays, said once, tried every 5 s, the note under Hotkeys
the host not running: the keys are not held (nothing to hold them)
a stored value no longer valid: back to the defaults on load, listed in Settings' warning
```

## 3. Sources

- Code: every step above carries its file:line.
- Records: archive/PRD/prd.json REQ-0046 (the owner, TASK-0010, 2026-11-10: "hotkeys listed and set in the cog", and
  tooltips carry any hotkey); archive/PRD/architecture.json ARC-0033; archive/PRD/implementation.json TST-0028.
- the owner, 2026-11-13 19:16: "why the fuck does ctrl + alt + backspace not hide the eye and bell anymore" (quoted in
  hide-everything.md): the hide key is Ctrl+Alt+Backspace and hides the Notifications dock too.
- Project memory for synapse-overlay: nothing recorded (see README.md).
- Where records and code differ: the archive REQ-0046 names Windows' keys as Ctrl+Alt+Delete, Win+L, Alt+F4, Alt+Tab,
  Alt+Space; the code also refuses Alt+Shift+Tab, Ctrl+Alt+Tab, the Ctrl editing keys, Ctrl+Tab, Ctrl+Shift+Tab and
  Ctrl+Shift+Z (TST-0028 names Ctrl+C, Ctrl+V "and the other editing keys"). The code is taken. The themes label
  "Settings and themes" and its schema text "Opens this panel" are stale: the key opens the Theme menu, not Settings
  (settings.md says the same).

## 4. What the HUD does not have yet (before hud/hotkeys)

- Any global key: the host registered none (`synapse_hud/host/host.py:96`, ARC-0011: "no global hotkeys while
  Synapse_Overlay holds them"; ARC-0015: its hotkeys "are never taken").
- The hotkeys setting, the hotkey row kind, the key recorder, the refusal rules, the note, the Hotkeys group's Reset
  foot (the group record had none; `tests/test_settings.py` said no shipped group has one).
- Records that disagree with the overlay: Hide everything's key record named `Ctrl+Alt+H`
  (`data/seed/scene/hud.notifications.hide.json`) and Edit's `Ctrl+Alt+E` (`hud.control.edit.json`); the overlay's are
  Ctrl+Alt+Backspace and Ctrl+Alt+Enter, as REQ-0032 says. Ctrl+Alt+E is refused by REQ-0032's own AltGr rule (é on a
  UK keyboard). The tooltips showed those record strings, not a live key.
- A launcher (REQ-0049 is not built): the launcher key can only say it is not built.
- Keyboard input acts as nobody on the HUD (decision trusted-ask-surface): only a real mouse click changes a setting,
  so the HUD cannot save a key on the key press itself as the overlay does.
- settings_get (the tool REQ-0032 says reads the keys) is not built in the HUD.
- Layout keys: the HUD's dock show rule has `when: hotkey` and a `hotkey`, but nothing holds them and no shipped layout
  sets one.

## 5. How the HUD does it (hud/hotkeys)

- Data: the `hotkeys` setting on store.settings (declared by `kind.setting`, defaults there, the four actions as its
  fields), its record `setting.hotkeys` in the Hotkeys group (each field's title and `hotkey: true`), the group's
  `reset` foot, and one `config.hotkeys` record (kind `hotkeys`) holding the key names and codes, the modifiers, the
  keys Windows or every program needs, the overlay's mutex, the retry time, every word said, and each action: what it
  runs (a behaviour under the record, or a button pressed as the owner's click) and the keys whose tooltip names it.
- The rules: `synapse_hud/core/hotkeys.py` (parse, problem, the note, which keys to hold) over that record.
- A key a layout gives a part: a HUD layout holds only its docks' places (`kind.layout` `$defs.place`: placement,
  sizing, frame), so the refusal reads each dock's own `show.hotkey` (one letter means Ctrl+Alt+<letter>, as the
  overlay's), worded "<key> already shows <dock>".
- Holding: `synapse_hud/host/win32.py` `Hotkeys`, a thread of its own as `Clicks` is, RegisterHotKey and
  UnregisterHotKey passed in so tests substitute them. While Synapse_Overlay's service holds its named mutex
  (`Local\SynapseOverlay.Service`, overlay `main.py:94`) the HUD holds no key and the note says why, so the overlay's
  keys are never taken (ARC-0011, ARC-0015); the 5 s retry looks again, so its keys come to the HUD once the overlay
  stops.
- Setting a key: the keycap is a field; a click on it waits for keys (the host lets go of its own keys meanwhile), the
  key pressed shows on it, and its check icon saves it, as a text value saves (decision settings-window); Esc puts back
  the key it had.
