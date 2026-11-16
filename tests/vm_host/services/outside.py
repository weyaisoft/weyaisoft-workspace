"""The 'outside' VM test service, started by hand in the guest (not by Synapse): it answers on 127.0.0.1:8765, so the
Services panel shows it running elsewhere. Run hidden with the fork's pythonw."""
import socket
import time

s = socket.socket()
s.bind(("127.0.0.1", 8765))
s.listen()
time.sleep(3600)
