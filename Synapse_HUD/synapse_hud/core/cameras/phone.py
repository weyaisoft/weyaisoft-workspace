"""A phone's or tablet's camera through scrcpy-server, ported from Synapse_Overlay's camera/phone.py (Genymobile's
scrcpy, Apache-2.0, pinned in SCRCPY).

PhoneReader starts the server the way scrcpy's own client does: the jar pushed to the device under its own name, `adb
forward` from a free local port to the server's abstract socket, and the server run by `adb shell app_process` with the
camera as its video source, at most 1920 wide, 16:9, 30 fps, H.264, no audio and no control. The stream is scrcpy's: a
dummy byte, the codec id, a session packet with the size, then a 12-byte header before each packet; a config packet goes
in front of the next one. Frames are decoded with PyAV and made into JPEG only when a viewer takes one (readers.py). adb
runs hidden (CREATE_NO_WINDOW, no shell). On stop the socket closes, which ends the server, and the forward is removed.

fetch_scrcpy_server(tools) puts the pinned jar in runtime/tools (scripts/get_screen_tools.py), refusing anything that is
not exactly the pinned size and SHA-256.
"""
from __future__ import annotations

import hashlib
import os
import re
import secrets
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

from ..screens.adb import CREATE_NO_WINDOW
from ..screens.adb import TIMEOUT_S as ADB_S
from .readers import Reader, ReaderError, frame_jpeg

# scrcpy-server v5.0.1 from https://github.com/Genymobile/scrcpy/releases/tag/v5.0.1 (the release lists this SHA-256;
# Synapse_Overlay's pin).
SCRCPY = {"version": "5.0.1",
          "url": "https://github.com/Genymobile/scrcpy/releases/download/v5.0.1/scrcpy-server-v5.0.1",
          "size": 733_930, "sha256": "764eb6f79811d5211fe9df341120882ba9994c7a61b897d7bf3fb662e53bc536",
          "file": "scrcpy-server-v5.0.1"}
DEVICE_JAR = "/data/local/tmp/synapse-scrcpy-server.jar"  # Its own name: scrcpy's own client keeps its jar apart.
CODEC_H264 = 0x68323634  # "h264"
FLAG_CONFIG = 1 << 62
CONNECT_S, READ_S = 10.0, 10.0
CLIENT_WAIT_S = 5  # How long cleanup waits for the killed adb shell client.
PACKET_MAX = 16 << 20  # No H.264 packet from a phone's camera is near this; a bigger one is a broken stream.


def fetch_scrcpy_server(tools, pin=SCRCPY, urlopen=urllib.request.urlopen):
    """Download the pinned scrcpy-server into tools/<its file name> (replacing a damaged one); returns its path.
    ReaderError when the download is not exactly the pinned file; nothing is written then."""
    tools = Path(tools)
    tools.mkdir(parents=True, exist_ok=True)
    fd, scratch = tempfile.mkstemp(dir=tools, prefix=".scrcpy-")
    try:
        digest, size = hashlib.sha256(), 0
        with urlopen(pin["url"], timeout=60) as reply, os.fdopen(fd, "wb") as out:
            while chunk := reply.read(1 << 16):
                size += len(chunk)
                if size > pin["size"]:
                    raise ReaderError(f"scrcpy-server download is larger than the pinned {pin['size']} bytes")
                digest.update(chunk)
                out.write(chunk)
        if size != pin["size"] or digest.hexdigest() != pin["sha256"]:
            raise ReaderError(f"scrcpy-server download is not the pinned file (size {size}, sha256 "
                              f"{digest.hexdigest()[:16]}...)")
        target = tools / pin["file"]
        os.replace(scratch, target)
        return target
    finally:
        if os.path.exists(scratch):
            os.remove(scratch)


def server_args(scid, facing, version=SCRCPY["version"], camera_id=None):
    """The shell command that runs scrcpy-server with the camera as its source: the phone's first camera facing that
    way, or camera_id when given."""
    lens = f"camera_id={camera_id}" if camera_id is not None else f"camera_facing={facing}"
    return ["CLASSPATH=" + DEVICE_JAR, "app_process", "/", "com.genymobile.scrcpy.Server", version,
            f"scid={scid:08x}", "log_level=warn", "tunnel_forward=true", "audio=false", "control=false",
            "cleanup=true", "video_source=camera", lens, "max_size=1920", "camera_ar=16:9",
            "camera_fps=30", "video_codec=h264", "send_device_meta=false"]


def list_args(version=SCRCPY["version"]):
    """The shell command that makes scrcpy-server print the phone's cameras and exit."""
    return ["CLASSPATH=" + DEVICE_JAR, "app_process", "/", "com.genymobile.scrcpy.Server", version,
            "tunnel_forward=true", "list_cameras=true"]


def cameras_facing(listing, facing):
    """The camera ids scrcpy-server's list_cameras output gives for facing (back or front), in its order."""
    return [m.group(1) for m in re.finditer(r"--camera-id=(\d+)\s+\((\w+)", listing) if m.group(2) == facing]


def recv_exact(sock, n):
    """n bytes from sock; ReaderError when it ends first."""
    parts, got = [], 0
    while got < n:
        chunk = sock.recv(min(n - got, 1 << 20))
        if not chunk:
            raise ReaderError("the phone's camera stream ended")
        parts.append(chunk)
        got += len(chunk)
    return b"".join(parts)


class ScrcpyStream:
    """scrcpy's video stream after the dummy byte: open() reads the codec id and first session packet and gives the
    size; packets() yields each H.264 packet ready for the decoder (a config packet joined to the next)."""

    def __init__(self, sock):
        self.sock, self.size = sock, None

    def open(self):
        codec = struct.unpack(">I", recv_exact(self.sock, 4))[0]
        if codec == 0:
            raise ReaderError("the phone sent no video")
        if codec == 1:
            raise ReaderError("the phone could not start its camera")
        if codec != CODEC_H264:
            raise ReaderError(f"the phone sent codec {codec:#010x}, not H.264")
        header = recv_exact(self.sock, 12)
        if not header[0] & 0x80:
            raise ReaderError("the phone's stream did not start with its size")
        self.size = struct.unpack(">II", header[4:12])
        return self.size

    def packets(self):
        config = b""
        while True:
            header = recv_exact(self.sock, 12)
            if header[0] & 0x80:  # A session packet: the size changed (the phone turned).
                self.size = struct.unpack(">II", header[4:12])
                continue
            flags, length = struct.unpack(">QI", header)
            if not 0 < length <= PACKET_MAX:
                raise ReaderError(f"the phone sent a packet of {length} bytes")
            data = recv_exact(self.sock, length)
            if flags & FLAG_CONFIG:
                config += data
                continue
            yield config + data
            config = b""


class PhoneReader(Reader):
    """adb: screens.adb.Adb. transport: the device's adb transport (USB preferred). facing: back or front. jar: the
    pinned scrcpy-server on this PC. popen and connect: stand-ins for tests."""

    name = "phone"
    cleanup_s = CLIENT_WAIT_S + ADB_S + 1.0  # Feeds.close waits this long: the client, then the forward's removal (#75).

    def __init__(self, sink, adb, transport, facing, jar, popen=subprocess.Popen, connect=socket.create_connection,
                 clock=time.monotonic):
        super().__init__(sink)
        self.adb, self.transport, self.facing, self.jar = adb, transport, facing, str(jar)
        self.popen, self.connect, self.clock = popen, connect, clock
        self.proc = self.sock = self.port = self.err_reader = None
        self.errors = b""
        self.pictures = False  # Whether the phone has sent a frame: a camera that closes before one is tried again.

    def _push(self):
        """Put the jar on the phone. Each server run deletes it as it ends (cleanup=true), so every run needs it."""
        # adb 37 prints the "1 file pushed" summary on stderr, not stdout (the owner, 2026-11-11: every window blank).
        pushed = self.adb("-s", self.transport, "push", self.jar, DEVICE_JAR, timeout=60, both=True)
        if "1 file pushed" not in pushed:
            raise ReaderError(f"scrcpy-server could not be put on the phone: {pushed.strip()[:200] or 'no answer'}")

    def run(self):
        self._push()
        scid = secrets.randbits(31)
        answer = self.adb("-s", self.transport, "forward", "tcp:0", f"localabstract:scrcpy_{scid:08x}").strip()
        if not answer.isdigit():
            raise ReaderError(f"adb forward failed: {answer[:200] or 'no answer'}")
        self.port = int(answer)
        # The S22+'s first back camera (0, its multi-lens one) closes the moment scrcpy opens it ("Camera
        # disconnected"; phone-camera skill, 2026-11-10). A camera that closes before its first frame is skipped for
        # the phone's next camera facing the same way (the owner, 2026-11-11: the S22's window stayed blank).
        lens, others = None, None
        while not self.halt.is_set():
            try:
                self._serve(scid, lens)
                return
            except ReaderError:
                self._settle()
                if self.pictures or self.halt.is_set() or "Camera disconnected" not in self.errors.decode("utf-8", "replace"):
                    raise
                self._end_server()
                if others is None:
                    self._push()
                    listing = self.adb("-s", self.transport, "shell", *list_args(), timeout=ADB_S * 2, both=True)
                    others = cameras_facing(listing, self.facing)[1:]
                if not others:
                    raise
                lens = others.pop(0)
                self._push()

    def _serve(self, scid, lens):
        self.errors = b""
        argv = [self.adb.exe, "-s", self.transport, "shell", *server_args(scid, self.facing, camera_id=lens)]
        self.proc = self.popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                               shell=False, creationflags=CREATE_NO_WINDOW)
        self.err_reader = threading.Thread(target=self._read_errors, args=(self.proc,), daemon=True,
                                           name="camera-phone-stderr")
        self.err_reader.start()
        if self._connect() is None:
            return
        self.sock.settimeout(READ_S)
        stream = ScrcpyStream(self.sock)
        stream.open()
        self.decode(stream.packets())

    def decode(self, packets):
        import av  # Here: only a running camera needs PyAV.
        codec = av.CodecContext.create("h264", "r")
        for data in packets:
            if self.halt.is_set():
                return
            for frame in codec.decode(av.Packet(data)):
                self.pictures = True
                if not self.publish(frame_jpeg(frame)):
                    return

    def _connect(self):
        """The forwarded socket once the server answers with its dummy byte (adb accepts a connection before the server
        listens, then drops it), or None when stopped; ReaderError when it never answers."""
        until = self.clock() + CONNECT_S
        while not self.halt.is_set():
            if self.proc.poll() is not None:
                raise ReaderError(f"scrcpy-server ended: {self._said()}")
            try:
                sock = self.connect(("127.0.0.1", self.port), timeout=2)
            except OSError:
                sock = None
            if sock is not None:
                try:
                    sock.settimeout(2)
                    if sock.recv(1):
                        self.sock = sock
                        return sock
                except OSError:
                    pass
                sock.close()
            if self.clock() >= until:
                raise ReaderError(f"scrcpy-server did not answer: {self._said()}")
            time.sleep(0.2)
        return None

    def _settle(self):
        """Let a server that is ending say why: its "Camera disconnected" line can still be in the pipe when the stream
        ends."""
        if self.proc is not None:
            try:
                self.proc.wait(CLIENT_WAIT_S)
            except subprocess.TimeoutExpired:
                pass
        if self.err_reader is not None:
            self.err_reader.join(1)

    def _end_server(self):
        """End one server try (its socket and adb shell client) and keep the forward for the next."""
        if self.sock is not None:
            self.sock.close()
            self.sock = None
        if self.proc is not None and self.proc.poll() is None:
            self.proc.kill()
            try:
                self.proc.wait(CLIENT_WAIT_S)
            except subprocess.TimeoutExpired:
                pass

    def _read_errors(self, proc):
        try:
            for line in proc.stderr:
                self.errors = (self.errors + line)[-2000:]
        except (OSError, ValueError):
            pass

    def _said(self):
        text = self.errors.decode("utf-8", "replace").strip().splitlines()
        return (text[-1] if text else "nothing said")[:200]

    def interrupt(self):
        if self.sock is not None:
            self.sock.close()

    def cleanup(self):
        if self.sock is not None:
            self.sock.close()
        if self.proc is not None and self.proc.poll() is None:
            self.proc.kill()  # Only the hidden adb shell client: the server ends when its socket closes.
            try:
                self.proc.wait(CLIENT_WAIT_S)
            except subprocess.TimeoutExpired:
                pass
        if self.port is not None:
            self.adb("-s", self.transport, "forward", "--remove", f"tcp:{self.port}")
