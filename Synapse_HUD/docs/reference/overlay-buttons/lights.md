# Lights (control dock)

## 1. What the owner sees and does

The ninth key on the control dock, tooltip "Lights". Clicking it opens the Lights menu in its own panel: a "PC lights"
card with three rows: Lights follow the theme (switch), Lights off (switch) and Brightness (slider, 5 to 100%). A
change applies at once. A second press or the panel's × shuts the menu.

## 2. Behaviour

```
KEY lights ON control dock:
  id "lights", label "Lights", icon "light", no hotkey; tooltip = label
  left click -> service (settings-cog, "lights", {}) -> open_or_shut_menu("lights")
```

Menu panel mechanics (own panel `settings-control-lights`, region settings-panel stepped 7 x 32 px, second press or ×
shuts it, "Not done: …" notice, redraw after each click): as in [docks.md](docks.md), "Menu panel".

```
draw Lights menu:
  rows, each drawn from its setting's schema (title, help, kind) with its current value:
    lighting-follow      switch  "Lights follow the theme"  help "Alerts too. Off: iCUE takes the lights back."
                         default false
    lighting-off         switch  "Lights off"   help "Turns off every light Synapse controls, alerts included."
                         default false
    lighting-brightness  slider  "Brightness"   5 to 100, step 5, unit %, default 100
  none of them in the registry: hint "The lights are not set up." ; stop
  box "PC lights"

click (op set, control = one of the three keys, no field, value):
  set it through the settings registry (type and range checked; a refusal shows as "Not done: <reason>")
  -> "saved"
  effect (lights worker, its own thread, never on the service's lock):
    follow on:  open the iCUE and OpenRGB routes; list their devices into lighting-devices; paint each device that is
                on and here with the colours of the skin in use (or the lights skin a layout kept), only when they
                change
    follow off: close both routes; iCUE takes its devices back
    off:        every light Synapse controls turned off, alerts included
    brightness: colours scaled by brightness / 100
  runtime/lighting/state.json records what each device shows whenever that changes
```

### Agents

```
lights_get (scope scene): follow, off, brightness and each lit device
lights_set(off?, brightness?, follow?) (scope lights): set at once through the same registry calls, no ask (DEC-0009)
```

### Settings

```
lighting-follow, lighting-off, lighting-brightness: readOnly in Settings (only this menu and lights_set change them)
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:13`; click `synapse_overlay/cog.py:541-544`, `cog.py:569-580`.
- Menu: `synapse_overlay/control.py:73`, `control.py:359-364`; click `control.py:372-375`; rows drawn by
  `synapse_overlay/cog.py:412-466`.
- Settings: `schemas/overlay-settings.v1.schema.json:463-465`.
- Lights worker: `synapse_overlay/lighting/lights.py:2-27`, `lights.py:311`, `lights.py:332`, `lights.py:425-429`.
- Agents: `synapse_overlay/agent_tools.py:112-119`; archive/decisions.json DEC-0009 (2026-11-11, "When owner asks for
  something with the lights, the agent does it").
- Settled: archive/PRD/prd.json REQ-0038, REQ-0039, REQ-0047 rev 9 ("Lights (follow the theme, all off, brightness)").
- the owner, 2026-11-11 09:39: "if i ask you to do something with the lights you fucking do it."
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees. It adds that the pc-lighting skill writes these rows straight into SQLite, which skips the change hook, so an open Lights menu can show old values; that is outside the overlay's code and was not checked here.

## 4. What the HUD does not have yet

Built on feat/lights (`docs/evidence/lights/README.md` checks each step above). Lighting alerts built since (issue 326,
branch hud/attention-reach): `lighting_alerts` (per type off, breathe or blink; all off as the overlay ships it) and
`lighting_alert_look` (each type's palette colour, which item wins, blink_s and the breathe) on the light list,
`plan.alert` and the alert step in `plan.frame` and `plan.describe`, the unseen open items from
`attention.alerting`, the state file's `alert`, and the Settings window's Lighting group drawing the Alerts row. Not
built:

- The rest of the Settings window's Lighting rows (devices with their on switch and status, the OpenRGB path, the
  detectors): the settings exist on `hud.lights.list` and the lights read them; no row draws them yet, as the Cameras
  group's rows.
- Working alongside the overlay on the same PC: both drive the same devices through the same iCUE SDK and OpenRGB port
  (evidence README, "Not checked").
