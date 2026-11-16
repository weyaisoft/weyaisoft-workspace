"""Camera readers, ported from Synapse_Overlay's camera/readers.py (ARC-0020): each runs on its own thread while its
feed has viewers, and hands every frame to the feed's sink (feeds.py) as JPEG bytes or a callable that makes them.
stop() returns at once; the thread ends by itself, and join(timeout) says whether it has (cleanup done: a device let
go).

Reader is the thread every camera reader shares; the PS3 Eye's is ps3eye.py's.

WebcamReader: a USB webcam through PyAV's DirectShow input; a webcam that sends MJPEG has its frames passed on as they
are. It is read without blocking (DirectShow's read waits for a frame for ever and nothing can cut it short), asked
again every POLL_S, so stop() ends it at once and a webcam that sends nothing for READ_S has stopped. PyAV runs FFmpeg inside
this process: no child process is started.
"""
from __future__ import annotations

import io
import threading
import time

JPEG_QUALITY = 80
POLL_S = 0.01  # How often a webcam with no new frame is asked again.
READ_S = 10.0  # A webcam that sends nothing this long has stopped.


def jpeg_of(image, quality=JPEG_QUALITY):
    """A Pillow image as JPEG bytes."""
    out = io.BytesIO()
    image.convert("RGB").save(out, "JPEG", quality=quality)
    return out.getvalue()


def frame_jpeg(frame):
    """A callable making one decoded PyAV frame into JPEG bytes when a viewer asks for it."""
    return lambda: jpeg_of(frame.to_image())


class ReaderError(RuntimeError):
    pass


class Reader:
    """A thread that reads a camera until stop(). Subclasses define run() (which hands frames to self.sink and returns
    when self.halt is set or sink.publish returns False), and may define interrupt() (called by stop(), to unblock a
    read) and cleanup()."""

    name = "camera"

    def __init__(self, sink):
        self.sink, self.halt, self.thread = sink, threading.Event(), None

    def start(self):
        self.thread = threading.Thread(target=self._main, daemon=True, name=f"camera-{self.name}")
        self.thread.start()

    def stop(self):
        self.halt.set()
        try:
            self.interrupt()
        except Exception:  # noqa: BLE001 - stopping never raises; the thread ends by itself.
            pass

    def join(self, timeout):
        """Wait up to timeout seconds for the thread to end; whether it has (or never started)."""
        thread = self.thread
        if thread is None:
            return True
        thread.join(timeout)
        return not thread.is_alive()

    def interrupt(self):
        pass

    def cleanup(self):
        pass

    def publish(self, frame):
        """Hand a frame on; False once the reader should stop."""
        return not self.halt.is_set() and self.sink.publish(frame)

    def _main(self):
        try:
            self.run()
            if not self.halt.is_set():
                self.sink.fail("the camera stopped sending")
        except Exception as e:  # noqa: BLE001 - the feed shows the reason and tries again later.
            if not self.halt.is_set():
                self.sink.fail(f"{e}" if isinstance(e, ReaderError) else f"{type(e).__name__}: {e}")
        finally:
            try:
                self.cleanup()
            except Exception:  # noqa: BLE001
                pass


# Webcams: DirectShow through PyAV ------------------------------------------------------------------------------------
def dshow_open(name, options):
    import av  # Here: only a running camera needs PyAV.
    return av.open(f"video={name}", format="dshow", options=options)


WEBCAM_OPTIONS = ({"rtbufsize": "64M", "video_size": "1280x720", "framerate": "30"}, {"rtbufsize": "64M"})


class WebcamReader(Reader):
    """device_name: the webcam's DirectShow name (its Windows friendly name, or its device path when another webcam
    has the same name: finders.py). open(name, options) -> a PyAV container, and clock: stand-ins in tests."""

    name = "webcam"

    def __init__(self, sink, device_name, open=dshow_open, clock=time.monotonic):  # noqa: A002 - PyAV's name.
        super().__init__(sink)
        self.device_name, self.open, self.clock, self.container = device_name, open, clock, None

    def run(self):
        import av
        last = None
        for options in WEBCAM_OPTIONS:  # 720p at 30 when the webcam offers it, else what it offers.
            try:
                self.container = self.open(self.device_name, dict(options))
                break
            except av.error.FFmpegError as e:
                last = e
        if self.container is None:
            raise ReaderError(f"the webcam could not be opened: {last}")
        self.container.flags |= av.container.Flags.non_block.value
        stream = self.container.streams.video[0]
        passthrough = stream.codec_context.name == "mjpeg"
        packets, heard = self.container.demux(stream), self.clock()
        while not self.halt.is_set():
            try:
                packet = next(packets)
            except StopIteration:
                return
            except av.error.BlockingIOError:  # No new frame yet (the error ends that demux: a new one goes on).
                if self.clock() - heard >= READ_S:
                    raise ReaderError("the webcam stopped sending") from None
                self.halt.wait(POLL_S)
                packets = self.container.demux(stream)
                continue
            heard = self.clock()
            if packet.size == 0:
                continue
            if passthrough:
                if not self.publish(bytes(packet)):
                    return
                continue
            for frame in packet.decode():
                if not self.publish(frame_jpeg(frame)):
                    return

    def cleanup(self):
        if self.container is not None:
            self.container.close()
