"""VM-only test cameras for the Cameras panel proof (docs/evidence/cameras/). A Windows VM has no camera Windows lists,
so this module, loaded only in the fork's venv by vmcamera.pth, adds test webcams to what the real finder lists and
opens them through the real WebcamReader, with FFmpeg's own test picture (lavfi testsrc) in place of DirectShow. Only
the device is stood in: the SetupAPI listing, the list keeping, PyAV's non-blocking read and decode, Pillow's JPEG,
the feeds, the stream and the window are the HUD's own.

A camera is plugged in while its file C:/hud/vmcam/<n>.on exists (n = 1 or 2), so a step can unplug it by deleting
the file. Never shipped: pack.sh does not put it in the build.
"""
import sys
from pathlib import Path

sys.path.insert(0, "C:/hud/app")

FLAGS = Path("C:/hud/vmcam")
CAMERAS = {"1": ("usb-1d6b-0102-0000aa01", "VM Test Camera", "red"),
           "2": ("usb-1d6b-0102-0000aa02", "VM Second Camera", "blue")}

try:
    from synapse_hud.core.cameras import finders, readers

    real_usb_cameras = finders.usb_cameras

    def usb_cameras(*args, **kwargs):
        found = real_usb_cameras(*args, **kwargs)  # The real SetupAPI listing (finds none in the VM).
        for n, (camera_id, name, colour) in CAMERAS.items():
            if (FLAGS / f"{n}.on").exists():
                found.append({"row": {"id": camera_id, "device": name, "position": "usb", "kind": "webcam",
                                      "available": True}, "open": {"dshow": f"vmtest:{colour}"}})
        return found

    finders.usb_cameras = usb_cameras  # Before cameras.py takes it as Cameras' default finder.

    real_open = readers.dshow_open

    def dshow_open(name, options):
        if not name.startswith("vmtest:"):
            return real_open(name, options)
        import av
        colour = name.split(":", 1)[1]
        graph = (f"testsrc2=size=1280x720:rate=30,drawbox=x=0:y=0:w=200:h=720:color={colour}@0.6:t=fill,"
                 "format=yuv420p")
        return av.open(graph, format="lavfi")

    readers.dshow_open = dshow_open
    # WebcamReader took dshow_open as its default when readers.py was read: point the default at the stand-in.
    readers.WebcamReader.__init__.__defaults__ = (dshow_open,) + readers.WebcamReader.__init__.__defaults__[1:]
except Exception as e:  # noqa: BLE001 - a broken stand-in must never stop the HUD: it says so in its own log.
    Path("C:/hud/vmcam").mkdir(parents=True, exist_ok=True)
    (FLAGS / "vmcamera.err").write_text(f"{type(e).__name__}: {e}\n", encoding="utf-8")
