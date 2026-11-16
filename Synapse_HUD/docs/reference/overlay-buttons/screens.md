# Screens (control dock)

## 1. What the owner sees and does

The eighth key on the control dock, tooltip "Screens". Clicking it opens the Screens menu in its own panel: one card
per phone, tablet or TV in his Screens setting, with switches for what it shows (Deck, Capture, Theme, Approvals, Feed,
Camera) and, for a phone or tablet, Full screen. A TV has no Full screen switch (it is always full screen). A second
press or the panel's × shuts the menu.

## 2. Behaviour

```
KEY screens ON control dock:
  id "screens", label "Screens", icon "screen", no hotkey; tooltip = label
  left click -> service (settings-cog, "screens", {}) -> open_or_shut_menu("screens")
```

Menu panel mechanics (own panel `settings-control-screens`, region settings-panel stepped 6 x 32 px, second press or ×
shuts it, "Not done: …" notice, redraw after each click): as in [docks.md](docks.md), "Menu panel".

```
draw Screens menu:
  rows = the "screens" setting's rows (added when adb first finds a device)
  none: hint "No screens yet. Phones and tablets appear here when adb finds them." ; stop
  for each row n:
    fields = show_deck, show_capture, show_theme, show_approvals, show_feed, show_camera, full_screen
             (the screens list's readOnly fields, in that order), less those the screens service says this screen
             does not have (a TV: full_screen)
    box "screen-<n>" titled with the screen's name: one switch per field
      labels and help from the setting's schema:
        Deck "Big keys: captures, theme and full screen." · Capture "Capture mode and its switches." ·
        Theme "Theme picker." · Approvals "Items waiting for your answer." ·
        Feed "Questions, answers and updates, in the screen layout below." ·
        Camera "The camera shown; a TV gets its overlay." ·
        Full screen "Hides the status and navigation bars. TVs are always full screen."
      value = the row's field as true/false

click a switch (op set, control "screen.<n>", field, value):
  field not drawn for that screen -> refused "<field> is not set here"
  set screens[name].<field> = value through the registry (all checks) -> "saved"
  the screens service applies it: the screen's page shows/hides that part; full_screen hides the device's status and
    navigation bars (phone/tablet app)
  screen renamed or gone since drawn -> refused by the registry ("the list changed" style reason)
```

### Agents

```
screens_list (scope scene): each screen, connected, what it shows
screen_show_request(screen, field deck|capture|theme|approvals|feed|camera, on): an ask "Show <Field> on <screen>?" /
  "Stop showing <Field> on <screen>?"; on Approve the same registry change; already so -> "unchanged"
no tool sets full_screen
```

### Stored

```
"screens" setting rows: name, serial, show_* (readOnly in Settings), full_screen (readOnly), text_size, deck_grid,
  tilt, fps, overlay_corner, io_layout (the last six set in Settings)
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:12`; click `synapse_overlay/cog.py:541-544`, `cog.py:569-580`.
- Menu: `synapse_overlay/control.py:345-357`; click `control.py:382-387`.
- Fields: `synapse_overlay/settings.py:1049-1053` (READ_ONLY screens); field titles and help in
  `schemas/overlay-settings.v1.schema.json` (screens row, setting at line 455).
- TV has no Full screen: `synapse_overlay/screens/screens.py:178`, `screens.py:344-347`; full_screen use
  `screens.py:51`, `screens.py:334`.
- Agents: `synapse_overlay/agent_tools.py:307-321`.
- Settled: archive/PRD/prd.json REQ-0030, REQ-0047 rev 9 ("Screens (what each tablet or phone shows, and its Full
  screen switch; a TV has none)"); TASK-0064.
- the owner, 2026-11-12 18:16: "for the fire tablet i want a fullscreen togle actually any screen that could/should be able
  to be full screen should have a fullscreen togggle in it screens settings".
- the owner, 2026-11-12 19:22: "in the settings cog theres some loose text under screens wtf is that doing there?" (the
  screens note is drawn inside its group: `cog.py:228-231`).
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees (one card per screen, no Full screen on a TV, screen_show_request covers the show switches only).

## 4. What the HUD does not have yet

- The Screens key's behaviour (`hud.control.screens.press` is `feature.not_built`).
- A screens list of phones, tablets and TVs found by adb, with per-screen show switches and Full screen.
