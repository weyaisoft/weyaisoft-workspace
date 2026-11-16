"""The PS3 Eye (USB 1415:2000) read in user space over WinUSB with pyusb and libusb (ARC-0020), ported unchanged from
Synapse_Overlay's camera/ps3eye.py.

A port to Python of PS3EYEDriver (https://github.com/inspirit/PS3EYEDriver, src/ps3eye.cpp), whose register tables and
start-up sequence come from the Linux kernel's gspca ov534 driver:

    ov534-ov7xxx gspca driver
    Copyright (C) 2008 Antonio Ospite, (C) 2008 Jim Paris, (C) 2009 Jean-Francois Moine; based on a prototype by Mark
    Ferrell; USB protocol reverse engineered by Jim Paris; PS3 Eye enhancements by Richard Kaswy and Max Thrun.
    This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public
    License as published by the Free Software Foundation; either version 2 of the License, or any later version.

PS3EYEDriver's own code is MIT; what derives from ov534.c is GPLv2, so this file is GPLv2 (or later) as a derived work,
kept for the owner's own use in this private repository (as Synapse_Overlay keeps it, IMP-0014).

The camera needs Windows' WinUSB driver on it (installed once, for example with Zadig); without it libusb cannot open
it and the reader says so. It sends 640x480 Bayer (GRBG) frames in 2048-byte payloads, each with a 12-byte UVC-style
header; a frame starts when the header's FID or PTS changes and ends at EOF with exactly a frame's bytes. Frames are
made into colour and JPEG only when a viewer takes one.
"""
from __future__ import annotations

import time

from .readers import Reader, ReaderError, jpeg_of

VID, PID = 0x1415, 0x2000
WIDTH, HEIGHT = 640, 480
FRAME_BYTES = WIDTH * HEIGHT  # 8 bits a pixel
PAYLOAD = 2048
TRANSFER = 65536
REG_ADDRESS, REG_SUBADDR, REG_WRITE, REG_READ, REG_OPERATION, REG_STATUS = 0xF1, 0xF2, 0xF3, 0xF4, 0xF5, 0xF6
OP_WRITE_3, OP_WRITE_2, OP_READ_2 = 0x37, 0x33, 0xF9
OUT, IN = 0x40, 0xC0  # Vendor request to the device, out and in.

OV534_INIT = (
    (0xE7, 0x3A), (REG_ADDRESS, 0x42), (0x92, 0x01), (0x93, 0x18), (0x94, 0x10), (0x95, 0x10), (0xE2, 0x00),
    (0xE7, 0x3E), (0x96, 0x00), (0x97, 0x20), (0x97, 0x20), (0x97, 0x20), (0x97, 0x0A), (0x97, 0x3F), (0x97, 0x4A),
    (0x97, 0x20), (0x97, 0x15), (0x97, 0x0B), (0x8E, 0x40), (0x1F, 0x81), (0xC0, 0x50), (0xC1, 0x3C), (0xC2, 0x01),
    (0xC3, 0x01), (0x50, 0x89), (0x88, 0x08), (0x8D, 0x00), (0x8E, 0x00), (0x1C, 0x00), (0x1D, 0x00), (0x1D, 0x02),
    (0x1D, 0x00), (0x1D, 0x01), (0x1D, 0x2C), (0x1D, 0x00), (0x1C, 0x0A), (0x1D, 0x08), (0x1D, 0x0E), (0x34, 0x05),
    (0xE3, 0x04), (0x89, 0x00), (0x76, 0x00), (0xE7, 0x2E), (0x31, 0xF9), (0x25, 0x42), (0x21, 0xF0), (0xE5, 0x04))
OV772X_INIT = (
    (0x12, 0x80), (0x3D, 0x00), (0x12, 0x01), (0x11, 0x01), (0x14, 0x40), (0x15, 0x00), (0x63, 0xAA), (0x64, 0x87),
    (0x66, 0x00), (0x67, 0x02), (0x17, 0x26), (0x18, 0xA0), (0x19, 0x07), (0x1A, 0xF0), (0x29, 0xA0), (0x2A, 0x00),
    (0x2C, 0xF0), (0x20, 0x10), (0x4E, 0x0F), (0x3E, 0xF3), (0x0D, 0x41), (0x32, 0x00), (0x13, 0xF0), (0x22, 0x7F),
    (0x23, 0x03), (0x24, 0x40), (0x25, 0x30), (0x26, 0xA1), (0x2A, 0x00), (0x2B, 0x00), (0x13, 0xF7), (0x0C, 0xC0),
    (0x11, 0x00), (0x0D, 0x41), (0x8E, 0x00))
BRIDGE_START_VGA = ((0x1C, 0x00), (0x1D, 0x00), (0x1D, 0x02), (0x1D, 0x00), (0x1D, 0x01), (0x1D, 0x2C), (0x1D, 0x00),
                    (0xC0, 0x50), (0xC1, 0x3C))
SENSOR_START_VGA = ((0x12, 0x01), (0x17, 0x26), (0x18, 0xA0), (0x19, 0x07), (0x1A, 0xF0), (0x29, 0xA0), (0x2C, 0xF0),
                    (0x65, 0x20))
# 640x480 frame rates: (fps, sensor 0x11, sensor 0x0d, bridge 0xe5), fastest first; 75 or below is clean.
RATES_VGA = ((83, 0x01, 0xC1, 0x02), (75, 0x01, 0x81, 0x02), (60, 0x00, 0x41, 0x04), (50, 0x01, 0x41, 0x02),
             (40, 0x02, 0xC1, 0x04), (30, 0x04, 0x81, 0x02), (25, 0x00, 0x01, 0x02), (20, 0x04, 0x41, 0x02),
             (15, 0x09, 0x81, 0x02), (10, 0x09, 0x41, 0x02), (8, 0x02, 0x01, 0x02), (5, 0x04, 0x01, 0x02),
             (3, 0x06, 0x01, 0x02), (2, 0x09, 0x01, 0x02))
# The picture controls start() sets: PS3EYEDriver's defaults, except automatic gain and white balance on.
CONTROLS = {"autogain": True, "awb": True, "gain": 20, "exposure": 120, "sharpness": 0, "hue": 143, "brightness": 20,
            "contrast": 37, "red": 128, "blue": 128, "green": 128}
UVC_ERR, UVC_PTS, UVC_EOF, UVC_FID = 0x40, 0x04, 0x02, 0x01


def rate(fps):
    """The 640x480 rate entry for the fastest rate not above fps (the slowest when fps is below all)."""
    return next((r for r in RATES_VGA if fps >= r[0]), RATES_VGA[-1])


class Ps3Eye:
    """The camera's bridge (OV534) and sensor (OV772x) over control transfers on a pyusb device."""

    def __init__(self, dev, sleep=time.sleep):
        self.dev, self.sleep = dev, sleep

    def reg_write(self, reg, val):
        self.dev.ctrl_transfer(OUT, 0x01, 0x00, reg, bytes([val & 0xFF]), 500)

    def reg_read(self, reg):
        return int(self.dev.ctrl_transfer(IN, 0x01, 0x00, reg, 1, 500)[0])

    def sccb_ok(self):
        for _ in range(5):
            status = self.reg_read(REG_STATUS)
            if status == 0x00:
                return True
            if status == 0x04:
                return False
        return False

    def sccb_write(self, reg, val):
        self.reg_write(REG_SUBADDR, reg)
        self.reg_write(REG_WRITE, val)
        self.reg_write(REG_OPERATION, OP_WRITE_3)
        self.sccb_ok()

    def sccb_read(self, reg):
        self.reg_write(REG_SUBADDR, reg)
        self.reg_write(REG_OPERATION, OP_WRITE_2)
        self.sccb_ok()
        self.reg_write(REG_OPERATION, OP_READ_2)
        self.sccb_ok()
        return self.reg_read(REG_READ)

    def led(self, on):
        self.reg_write(0x21, self.reg_read(0x21) | 0x80)
        data = self.reg_read(0x23)
        self.reg_write(0x23, data | 0x80 if on else data & ~0x80)
        if not on:
            self.reg_write(0x21, self.reg_read(0x21) & ~0x80)

    def init(self):
        """Reset the bridge and sensor and load their start-up tables; returns the sensor's id."""
        self.reg_write(0xE7, 0x3A)
        self.reg_write(0xE0, 0x08)
        self.sleep(0.1)
        self.reg_write(REG_ADDRESS, 0x42)
        self.sccb_write(0x12, 0x80)
        self.sleep(0.01)
        self.sccb_read(0x0A)
        sensor = self.sccb_read(0x0A) << 8
        self.sccb_read(0x0B)
        sensor |= self.sccb_read(0x0B)
        for reg, val in OV534_INIT:
            self.reg_write(reg, val)
        self.led(True)
        for reg, val in OV772X_INIT:
            self.sccb_write(reg, val)
        self.reg_write(0xE0, 0x09)
        self.led(False)
        return sensor

    def start(self, fps=30, controls=CONTROLS):
        """640x480 at the fastest rate not above fps, the picture controls, the light on and the stream started.
        Returns the rate set."""
        for reg, val in BRIDGE_START_VGA:
            self.reg_write(reg, val)
        for reg, val in SENSOR_START_VGA:
            self.sccb_write(reg, val)
        got, r11, r0d, re5 = rate(fps)
        self.sccb_write(0x11, r11)
        self.sccb_write(0x0D, r0d)
        self.reg_write(0xE5, re5)
        c = controls
        if c["autogain"]:
            self.sccb_write(0x13, 0xF7)
            self.sccb_write(0x64, self.sccb_read(0x64) | 0x03)
        else:
            self.sccb_write(0x13, 0xF0)
            self.sccb_write(0x64, self.sccb_read(0x64) & 0xFC)
        self.sccb_write(0x63, 0xE0 if c["awb"] else 0xAA)
        gain = c["gain"]
        self.sccb_write(0x00, (gain & 0x0F) | {0x00: 0x00, 0x10: 0x30, 0x20: 0x70, 0x30: 0xF0}[gain & 0x30])
        self.sccb_write(0x01, c["hue"])
        self.sccb_write(0x08, c["exposure"] >> 7)
        self.sccb_write(0x10, (c["exposure"] << 1) & 0xFF)
        self.sccb_write(0x9B, c["brightness"])
        self.sccb_write(0x9C, c["contrast"])
        self.sccb_write(0x91, c["sharpness"])
        self.sccb_write(0x8E, c["sharpness"])
        self.sccb_write(0x43, c["red"])
        self.sccb_write(0x42, c["blue"])
        self.sccb_write(0x44, c["green"])
        self.sccb_write(0x0C, (self.sccb_read(0x0C) & 0x3F) | 0xC0)  # Neither flip.
        self.led(True)
        self.reg_write(0xE0, 0x00)
        return got

    def stop(self):
        self.reg_write(0xE0, 0x09)
        self.led(False)


class Frames:
    """Whole raw frames out of the camera's bulk reads, following PS3EYEDriver's pkt_scan and frame_add: a frame starts
    when a payload's PTS or FID changes, takes every payload after it, and ends at an EOF payload that brings it to
    exactly FRAME_BYTES. A bad header, an error flag or an overlong frame drops data until the next frame starts; a frame
    cut short by the next one is dropped."""

    DISCARD, FIRST, INTER, LAST = range(4)

    def __init__(self, frame_bytes=FRAME_BYTES):
        self.frame_bytes = frame_bytes
        self.buf, self.last_type = bytearray(), self.DISCARD
        self.last_pts = self.last_fid = None

    def feed(self, data):
        """The whole frames (bytes) completed by one bulk read."""
        done, view = [], memoryview(data)
        for at in range(0, len(view), PAYLOAD):
            payload = view[at:at + PAYLOAD]
            frame = self._scan(payload)
            if frame is not None:
                done.append(frame)
        return done

    def _scan(self, p):
        if len(p) < 12 or p[0] != 12 or p[1] & UVC_ERR or not p[1] & UVC_PTS:
            return self._add(self.DISCARD, b"")
        pts = int.from_bytes(p[2:6], "little")
        fid = p[1] & UVC_FID
        body = p[12:]
        if pts != self.last_pts or fid != self.last_fid:
            if self.last_type == self.INTER:
                self._add(self.DISCARD, b"")
            self.last_pts, self.last_fid = pts, fid
            return self._add(self.FIRST, body)
        if p[1] & UVC_EOF:
            self.last_pts = 0
            if self.frame_bytes - len(self.buf) != len(body):
                return self._add(self.DISCARD, b"")
            return self._add(self.LAST, body)
        return self._add(self.INTER, body)

    def _add(self, kind, body):
        if kind == self.FIRST:
            self.buf = bytearray()
        elif self.last_type == self.DISCARD:
            if kind == self.LAST:
                self.last_type = kind
                self.buf = bytearray()
            return None
        elif self.last_type == self.LAST:
            return None
        if body:
            if len(self.buf) + len(body) > self.frame_bytes:
                kind, self.buf = self.DISCARD, bytearray()
            else:
                self.buf += body
        self.last_type = kind
        if kind == self.LAST:
            frame, self.buf = bytes(self.buf), bytearray()
            return frame
        return None


def colour(raw, width=WIDTH, height=HEIGHT):
    """A raw Bayer (GRBG) frame as a Pillow RGB image at full size: each 2x2 cell gives one colour (its two greens
    averaged), then the half-size picture is scaled back up smoothly."""
    import numpy as np
    from PIL import Image
    bayer = np.frombuffer(raw, dtype=np.uint8, count=width * height).reshape(height, width)
    g1, r = bayer[0::2, 0::2].astype(np.uint16), bayer[0::2, 1::2]
    b, g2 = bayer[1::2, 0::2], bayer[1::2, 1::2].astype(np.uint16)
    rgb = np.dstack((r, ((g1 + g2) >> 1).astype(np.uint8), b))
    return Image.fromarray(rgb, "RGB").resize((width, height), Image.BILINEAR)


def libusb_backend():
    import libusb_package  # The libusb DLL ships in this package; nothing is installed system-wide.
    return libusb_package.get_libusb1_backend()


def find_devices(backend=None):
    """Every PS3 Eye on USB, in libusb's order."""
    import usb.core
    return list(usb.core.find(find_all=True, idVendor=VID, idProduct=PID, backend=backend or libusb_backend()))


class Ps3EyeReader(Reader):
    """ports: the PS3 Eye's USB port numbers (finders.usb_ports): when exactly one PS3 Eye is on them it is read;
    otherwise (unknown, none or more than one on them) index, which PS3 Eye in find_devices order. find and sleep:
    stand-ins for tests."""

    name = "ps3eye"

    def __init__(self, sink, index=0, fps=30, find=find_devices, sleep=time.sleep, ports=None):
        super().__init__(sink)
        self.index, self.fps, self.find, self.sleep, self.ports = index, fps, find, sleep, ports
        self.dev = self.cam = None
        self.claimed = False

    def run(self):
        import usb.core
        import usb.util
        devices = self.find()
        there = [d for d in devices if self.ports and tuple(getattr(d, "port_numbers", None) or ()) == tuple(self.ports)]
        if len(there) == 1:
            self.dev = there[0]
        elif self.index < len(devices):
            self.dev = devices[self.index]
        else:
            raise ReaderError("the PS3 Eye is not plugged in")
        try:
            self.dev.set_configuration()
            usb.util.claim_interface(self.dev, 0)
        except (usb.core.USBError, NotImplementedError) as e:
            raise ReaderError("the PS3 Eye could not be opened: it needs the WinUSB driver (install it once with "
                              f"Zadig) ({e})") from e
        self.claimed = True
        interface = self.dev.get_active_configuration()[(0, 0)]
        endpoint = usb.util.find_descriptor(
            interface, custom_match=lambda e: usb.util.endpoint_direction(e.bEndpointAddress) == usb.util.ENDPOINT_IN
            and usb.util.endpoint_type(e.bmAttributes) == usb.util.ENDPOINT_TYPE_BULK)
        if endpoint is None:
            raise ReaderError("the PS3 Eye has no bulk input")
        self.cam = Ps3Eye(self.dev, self.sleep)
        self.cam.init()
        self.cam.start(self.fps)
        frames = Frames()
        while not self.halt.is_set():
            try:
                data = self.dev.read(endpoint.bEndpointAddress, TRANSFER, 1000)
            except usb.core.USBTimeoutError:
                continue
            for raw in frames.feed(data):
                if not self.publish(lambda raw=raw: jpeg_of(colour(raw))):
                    return

    def cleanup(self):
        import usb.util
        if self.cam is not None:
            try:
                self.cam.stop()
            except Exception:  # noqa: BLE001 - unplugged: nothing to stop.
                pass
        if self.dev is not None:
            if self.claimed:
                try:
                    usb.util.release_interface(self.dev, 0)
                except Exception:  # noqa: BLE001
                    pass
            usb.util.dispose_resources(self.dev)
