# Hiding for full-screen video: VM proof (REQ-0024, hud/video-hide)

A Windows Server 2022 VM forked from `synhud-win150` (`synhud-videohide`, 1280x800 at 150%, removed afterwards), with
this branch's build at commit dc12152e (`pack.sh`, `fresh.sh`, then `g.sh run pip` for the winrt packages), started
hidden by `hud_service.py`. The video is a 60 s local clip (640x360 H.264 with a 440 Hz AAC tone) in Edge
(`--start-fullscreen --autoplay-policy=no-user-gesture-required`, file `C:/hud/play.html`). Each picture is QEMU's
screendump, the ground truth: the HUD's windows are capture-excluded, so in-guest screenshots never show them. Times
are the guest's clock; `host.log` is the HUD's own log from the run.

The guest had Windows Audio stopped and no sound device, and Windows listed no media session for Edge's playing
clip (0 sessions). With `Audiosrv` and `AudioEndpointBuilder` started, Windows listed Edge's session as playing and
the checks below ran. The owner's PC has audio, so this applies to the VM only.

Probe lines (`vprobe.py state`, the build's own `video.full_screen_monitor` and `MediaSessions`, run without DPI
awareness, so its rects are in 96-dpi units):

```
18:28:05 front 0x40074 class 'Notepad' rect (640, 120, 1241, 570) caption True ... full_screen None playing False
18:29:35 front 0x20344 class 'Chrome_WidgetWin_1' rect (0, 0, 853, 533) caption False ... full_screen [0, 0, 853, 533] playing True
18:30:38 front 0x20344 class 'Chrome_WidgetWin_1' rect (11, 11, 843, 483) caption True ... full_screen None playing True
```

| Step | What happened | Picture | host.log |
|---|---|---|---|
| Before | Notepad in front: every dock shows | `01-before.png` | 18:27:06 docks shown |
| Video plays full screen | Every dock on the monitor goes, Notifications too | `04-video-playing.png` | 18:29:24 `full-screen video on [[0, 0, 1280, 800]]; bell back: False` |
| Paused (18:29:57) | Still hidden inside the 10 s grace | `05-paused-in-grace.png` | (no change) |
| Grace over | Every dock back, the full-screen window still in front with nothing playing | `06-paused-after-grace.png` | 18:30:06 `full-screen video on []`, docks `shown again` |
| Playing, then F11 out of full screen (18:30:34) | Hidden through the grace, then back | `08-windowed-in-grace.png`, `09-windowed-after-grace.png` | 18:30:29 video on; 18:30:43 `full-screen video on []`, docks `shown again` |
| Full screen again, playing | Hidden | `10-fullscreen-playing.png` | 18:31:08 video on |
| An agent posts a notification (`attn.py alpha post notify`) | The Notifications dock comes back with the bell alone (count 1), on the pixels the bell had | `11-notification-bell-alone.png` | 18:31:14 `bell back: True`; `hud.notifications.bell kept at [423, 25]`; `shown again at [416, 18, 66, 66]` |
| Hardware click on the bell (`qclick.py`) | The attention panel opens over the video; Edge keeps the foreground | `12-bell-panel-open.png` | 18:31:30 `pressed hud.notifications.bell: done`; panel shown, `foreground 0x20344` |
| Hardware clicks on the item's Show, then Dismiss | Dismissed; the bell and its panel go again | `13-item-open.png`, `14-dismissed-bell-gone.png` | 18:32:04 `dismiss e2f40c390e221140: answered dismissed`; 18:32:05 `bell back: False` |
| Paused at 18:32:27, full screen kept 30 s | Every dock back and staying, the open panel with them | `15-fullscreen-nothing-playing.png` | 18:32:37 `full-screen video on []`, docks `shown again` |

Not exercised here: a second monitor (the QEMU machine has one display), the HUD's own window in front over a video
(its windows take the foreground only for a text field), and the voice's not_video check (no speech route uses it
yet). The unit tests in `tests/test_video_hide.py` cover the first two.
