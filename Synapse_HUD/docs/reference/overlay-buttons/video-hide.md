# Hiding for full-screen video (and the bell over video)

## 1. What the owner sees and does

He plays a video full screen (a browser's video in full screen, F11 with a video playing, a media player in full
screen). Every overlay part on that monitor goes, the bell's dock too. Paused, or out of full screen, they come back,
not at once but once the video has been gone 10 seconds (a click on the video or a blip in Windows' media state is
the same video). A full-screen window with nothing playing (a game with no media session, a full-screen editor) keeps
the overlay. A maximised browser playing YouTube with its title bar keeps the overlay too. A notification that arrives
during the video brings back the bell's dock with the bell key alone (no Hide everything, no Mute), one cell wide; its
click opens the attention panel over the video; once that notification is no longer open (answered, dismissed,
withdrawn, expired), the bell goes again until the next one. Typing into one of the overlay's own windows over the
video (its launcher) keeps everything as it was. The setting "Hide for full-screen video" (Look group, on by default)
turns it off.

## 2. Behaviour

### The service's tick (once a second)

```
CONSTANTS (autohide.py:23-28)
  OWN       = "keep"                  # the overlay's own window is in front
  OWN_TITLE = "Synapse Overlay"       # every window the overlay's host makes is titled so
  GAP_S     = 10                      # a video gone this briefly is the same video
  DESKTOP   = {Progman, WorkerW, Shell_TrayWnd, Shell_SecondaryTrayWnd}   # never "video"

full_screen_monitor():                                        # autohide.py:51-80
  hwnd = GetForegroundWindow()
  if no hwnd or IsIconic(hwnd): return None                   # minimised
  if GetWindowText(hwnd) starts with OWN_TITLE: return OWN    # the overlay's own window in front
  if GetClassName(hwnd) in DESKTOP: return None               # the desktop or a taskbar
  r = GetWindowRect(hwnd); m = rcMonitor of MonitorFromWindow(hwnd, NEAREST)
  if either read fails: return None
  if r does not cover m (left<=, top<=, right>=, bottom>=): return None
  exact = r == m
  if style has WS_CAPTION (both bits) and not exact: return None    # maximised with a title bar, overhanging
  return [m.left, m.top, m.width, m.height]                   # physical px

MediaSessions.playing():                                      # autohide.py:83-99
  manager = GlobalSystemMediaTransportControlsSessionManager.request_async(), once, kept
  any session's playback_info.playback_status == PLAYING

video_monitors():                                             # autohide.py:102-108
  rect = full_screen_monitor()
  None -> [];  OWN -> OWN
  else [rect] if MediaSessions.playing() else []              # media checked only when something is full screen

AutoHide.tick():                                              # autohide.py:137-174
  video = video_monitors() if setting video-hide (default true) else []
    a failure -> [] and "video check failed: <type>: <text>" (300 chars) said once per distinct failure
  now = clock (wall time, as notifications' created)
  if video == OWN, or (video == [] and video-hide on and found_at set and now - found_at < GAP_S):
       video = found                                          # the last video found holds (grace)
  elif video: found, found_at = video, now
  else:       found, found_at = [], None
  video_since = now when video starts, None when it ends (kept while the grace holds it)
  latest      = MAX(created) of every notification            # autohide.py:176-184
  open_latest = MAX(created) of the open ones
  unseen      = an open one with seen NULL
  bell_back = video and open_latest is not None and open_latest >= video_since
  bell_off  = bell_off(now, latest, unseen, bell-hide-after, bell-back-every)
  bell_back changed -> bell_alone = bell_back; the bell's dock drawn again
  {video, bell_back, bell_off} changed -> sent to the host (and sent again to a new host: client.py:220-226)

bell_off(now, latest, unseen, hide_after_min, back_every_min):   # autohide.py:111-121
  no hide_after_min or no latest -> False
  age = now - latest; shown = hide_after_min*60; gone = back_every_min*60
  age < shown -> False
  not (back_every_min and unseen) -> True
  age mod (shown + gone) >= shown
```

### The host (each part's "why hidden", first match wins: host.py:705-735)

```
closed / not drawn; held; launcher ...
"hide_hotkey": Hide everything, unless (the bell's dock or the attention panel and bell_stays) or
               (an agent's hide and the part is kept above: an ask or a standing warning)
"bell_timer":  the bell's dock, bell_off, not Hide everything, and its attention panel not open
"video":       video and not (part is the bell's dock or the attention panel, and bell_back)
               and in_video(part's window)
"pin", "hover"/"timer", the layout rule ...

in_video(hwnd): the window's centre lies in one of the video rects        # host.py:1536-1542
set_autohide(video, bell_back, bell_off): kept under the lock, every part and mark re-checked   # host.py:1561-1570
_bell_follows: the attention panel opening, showing or closing re-checks its bell           # host.py:1551-1558
```

### The bell's dock over video (attention.py:786-807)

```
alone = autohide.bell_alone
alone -> the dock's region one cell wide; only keys of kind "bell" drawn (Hide everything and Mute left out)
the bell's dock shows at all only while bell-dock is on, or an open item needs the owner (attention.py:548-553):
  a closed dock does not come back over video for an fyi notification
```

### Elsewhere

```
speech: a route's "not_video" speech waits while video_since is set (main.py:404-406)
scene:  a part hidden by the rule says "video": "full-screen video is playing on its monitor (the cog's Hide for
        full-screen video)", "bell_timer": "the bell's timers hide it (the cog's Attention group)" (scene.py:82-83)
```

### Settings

```
video-hide      boolean, default true, Look group order 7, "Hide for full-screen video",
                help "A new notification brings the bell back."          (overlay-settings.v1.schema.json:398)
bell-hide-after 0-240 min, default 0 (never), "Hide the bell after", "After the latest notification. 0 for never." (:431)
bell-back-every 0-240 min, default 0 (never), "Bring the bell back every", "While a notification is unseen. 0 for never." (:432)
packages: winrt-runtime 4.1.0 and winrt-Windows.Foundation, .Foundation.Collections, .Media.Control,
          .Storage.Streams 4!10.0.28000.2957 (requirements.txt:42-47)
```

## 3. Sources

- `synapse_overlay/autohide.py` (whole file); wiring `synapse_overlay/main.py:362`, `synapse_overlay/hub.py:150`,
  `hub.py:218-219`, `hub.py:1145-1147`, `synapse_overlay/client.py:220-226`, protocol cap `protocol.py:282` (at most 16
  rects).
- Host: `synapse_overlay/host/host.py:176` (STATE), `host.py:705-735`, `host.py:1367-1369`, `host.py:1536-1570`.
- Bell alone: `synapse_overlay/attention.py:786-807`; shown `attention.py:548-553`.
- Speech: `synapse_overlay/main.py:404-406`. Scene words: `synapse_overlay/scene.py:82-83`.
- Settings: `schemas/overlay-settings.v1.schema.json:398`, `:431`, `:432`.
- Pitfall: `pitfalls.json:58-59` (a maximised window taken for full-screen video; test maximised and full screen
  separately). README `:54` (confirmed live 2026-11-13).
- the owner, 2026-11-13 (comments in the code): YouTube in a maximised Firefox, then T3 Code in front, hid the docks
  (`autohide.py:74-76`); the bell hid again under his click (`autohide.py:27`); over the video only the bell comes back,
  not Hide everything beside it (`autohide.py:167`); cleared, the bell goes again until the next one (`autohide.py:162-163`).
- Project memory decision video-hide (the owner, 17 November 2026): make it work the same, no questions afterwards.

## 4. What the HUD lacks, and how it is built

Before this port the HUD had the bell timers (`core/attention.py` bell_off and timers_off, `host.py` bell_timer_hides,
the settings bell_hide_after and bell_back_every) and nothing for video: no full-screen detection, no media check, no
video-hide setting, no bell-alone drawing.

Built (REQ-0024):

- `synapse_hud/host/video.py`: full_screen_monitor, MediaSessions, video_monitors and VideoHide (AutoHide.tick's state:
  the grace, video_since, bell_back), the code capability; values come from `config.video_hide` (kind video_hide):
  tick_s 1, grace_s 10, the desktop and taskbar class names, the failure words.
- The setting `video_hide` (Look group, default true) in `kind.setting` and `setting.video_hide`.
- The HUD's own window test: the overlay matches its host's window title; the HUD's windows are made by the HUD's own
  process (titled "Synapse HUD <dock id>"), so the test is the foreground window's process being the HUD's own (this
  process or a WebView2 process it started: `foreground.own_pids`, the test the foreground watch already uses).
- The host: a thread of its own ticks VideoHide every tick_s (so the media read never holds up drawing) and marks the
  docks for a redraw when the state changes; `Host.wanted` leaves out a dock whose centre (its last placed rect, else
  its placement's area) is on a video monitor, unless it is the bell's dock or an attention panel and bell_back;
  `Host.hidden_keys` leaves out every key of the bell's dock but the bell while bell_back (the dock fits to it and the
  bell stays on its pixels, as with Hide everything).
- Never hidden by it: the trusted ask surface (drawn by `sync_ask`, not `wanted`) and any dock set keep_above (an ask or
  a standing warning).
- Speech: the voice's `video` check reads the HUD's video state (the overlay's video_since), for "not_video" routes.

Not built:

- The scene's "why hidden" words: the HUD has no scene tool that says why any dock is hidden (Hide everything and the
  bell timers included); REQ-0024's self-description part waits on that.
- The overlay's resend to a new host: the HUD's host is in the service's process, so there is nothing to resend.
