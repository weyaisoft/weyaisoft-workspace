# Mute the voice (Notifications dock)

## 1. What the owner sees and does

The middle key on the Notifications dock, a speaker icon with the tooltip "Mute the voice". Clicking it turns the
overlay's voice off: whatever is being said stops at once and nothing more is read aloud; the key then shows a muted
speaker with the tooltip "Unmute the voice". Clicking it again turns the voice back on. Chimes are not the voice and are
not affected. Screens still show everything.

## 2. Behaviour

```
KEY voice ON Notifications dock:
  id "voice", kind "voice", no hotkey
  voice-on true:  icon "voice", label "Mute the voice"
  voice-on false: icon "mute",  label "Unmute the voice"           # the key's "off" look from the dock keys file
  tooltip = that label (no hotkey suffix)
  over full-screen video when only the bell came back: not drawn
  hover: tooltip. right-click: nothing.

left click -> service (key attention-bell, control "voice", values must be {}):
  on = not voice-on
  set voice-on = on through the settings registry (same setting as Settings > Voice > Speak)
  if not on: the speech queue stops now: the playing item is interrupted, every waiting item dropped
             (logged as stopped "by the bell's dock")
  reply "voice on" | "voice muted"
  the setting change draws the Notifications dock again with the other look

while muted: new entries to be read are marked skipped, not queued; what was dropped is not replayed on unmute
nothing else changes: chimes, the bell's ring, the screens' text
```

### Agents

```
voice_set(on?, volume?) (scope control): sets voice-on / voice-volume at once through the registry; on false also
  stops what is being said ("voice_set by <agent>")
```

### Stored

```
voice-on: settings registry, boolean, default true ("Speak": "Off: nothing is read aloud; screens still show
  everything.")
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:18-19` (kind voice, off look); drawn `synapse_overlay/attention.py:801-804`;
  checks that the voice key has an off look `synapse_overlay/dock_keys.py:41-51`.
- Click: `attention.py:447-455`; speech stop `synapse_overlay/voice/speech.py:389-403`; redraw on setting change
  `attention.py:567-571`.
- Setting: `schemas/overlay-settings.v1.schema.json:476`.
- Agents: `synapse_overlay/agent_tools.py:121-133`.
- Settled: changelog/PR #83 (merged 2026-11-14, "Mute sits next to Hide everything and mutes or unmutes the voice
  only", overlay build thread item 29179).
- the owner, 2026-11-14 03:52: "can u fucking mute the voice its fucking 4AM".
- the owner, 2026-11-14 16:14: "i need a sound/mute icon next to the Hide all/showw all icon in the notification bar."
- the owner, 2026-11-14 16:20: "the code is already there for the behaviour so im not sure why adding a fucking mute button
  would suddenly change that behaviour."
- Overlay build thread item 29030 (2026-11-14): "The key shows muted after the voice was turned off from outside the
  bar" - agrees with the code: the key follows the voice-on setting, however it was set.
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees. Added from it, checked: while muted, new entries are marked skipped, not queued (`synapse_overlay/voice/speech.py:225-227`); dropped speech is not replayed on unmute. The owner's words it quoted were checked in the transcript (2026-11-14 16:14): "Add the sound/mute icon next to the hide all show all icon. the sound icon must mute and unmute the voice only channel."

## 4. What the HUD does not have yet

Built (branch feat/bell-mute): the voice_on setting (Settings, Voice, Speak; default on) and the Mute key, which flips
it (`setting.change` with toggle) and shows its state as data: "Mute the voice" with the voice icon while on,
"Unmute the voice" with the mute icon while off, however the setting was changed.

Not built (REQ-0044): the HUD has no voice, so muting stops nothing and skips nothing today. The speech queue that
REQ-0044 adds reads voice_on: it stops what is being said and skips new entries while off, as the overlay does.
The voice_set tool and the volume setting come with it.
