"""VM-only test cameras for Synapse_Overlay, run in a VM beside the HUD for a side-by-side proof
(docs/evidence/camera-rename/). Loaded only in the overlay's own venv in the fork by vmcamera_overlay.pth, never on
the owner's PC and never in a build. It adds the same two test webcams as vmcamera.py does for the HUD to what the
overlay's real finder lists (finders.usb_cameras), while C:/hud/vmcam/<n>.on exists; it does not stand in for the
reader, so they are listed but not opened. Everything above the finder (the list, the merge, the Settings rows and
their checks) is the overlay's own code, unchanged.
"""
import sys
from pathlib import Path

sys.path.insert(0, "C:/hud/ov")

FLAGS = Path("C:/hud/vmcam")
CAMERAS = {"1": ("usb-1d6b-0102-0000aa01", "VM Test Camera"), "2": ("usb-1d6b-0102-0000aa02", "VM Second Camera")}

try:
    from synapse_overlay.camera import finders

    real_usb_cameras = finders.usb_cameras

    def usb_cameras(*args, **kwargs):
        found = real_usb_cameras(*args, **kwargs)  # The real SetupAPI listing (finds none in the VM).
        for n, (camera_id, name) in CAMERAS.items():
            if (FLAGS / f"{n}.on").exists():
                found.append({"row": {"id": camera_id, "device": name, "position": "usb", "kind": "webcam",
                                      "available": True}, "open": {"dshow": "vmtest"}})
        return found

    finders.usb_cameras = usb_cameras  # Before camera/cameras.py takes it as Cameras' default finder.
except Exception as e:  # noqa: BLE001 - said in a file the proof reads; the overlay starts either way.
    FLAGS.mkdir(parents=True, exist_ok=True)
    (FLAGS / "vmcamera_overlay.err").write_text(f"{type(e).__name__}: {e}", encoding="utf-8")
