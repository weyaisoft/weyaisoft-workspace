"""VM-only stand-in for a device's browser (fakeadbd.py opens it on `am start -a VIEW`): the screen page in a window
sized like the device, so a QEMU screendump shows what the phone or tablet would. Never on the owner's PC.

    pythonw screenview.py NAME WIDTH HEIGHT X URL
"""
import sys

import webview

name, w, h, x, url = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
webview.create_window(f"{name} (stand-in screen)", url, width=w, height=h, x=x, y=20)
webview.start()
