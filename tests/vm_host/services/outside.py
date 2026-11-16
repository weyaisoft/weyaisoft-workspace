"""The 'outside' VM test service, started by hand in the guest (not by Synapse): it answers on 127.0.0.1:8765, so the
Services panel shows it running elsewhere. Run hidden with the fork's pythonw."""
import socket
import time

s = socket.socket()
s.bind(("127.0.0.1", 8765))
s.listen()
end = time.monotonic() + 3600
while time.monotonic() < end:  # Each answer check is taken and closed, so the backlog never fills.
    s.accept()[0].close()
