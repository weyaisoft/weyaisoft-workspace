#!/usr/bin/env python3
"""Types text on a cua QEMU VM's keyboard as hardware keys (qclick.py --keys), US layout. Runs on linux-host.
Usage: qtype.py VMNAME TEXT            types TEXT
       qtype.py VMNAME --file PATH     types the first line of PATH (a test token: never on a command line or in output)
Prints only how many keys it sent."""
import subprocess
import sys
from pathlib import Path

SHIFTED = {"!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
           "_": "minus", "+": "equal", ":": "semicolon", '"': "apostrophe", "<": "comma", ">": "dot", "?": "slash",
           "{": "bracket_left", "}": "bracket_right", "|": "backslash", "~": "grave_accent"}
PLAIN = {" ": "spc", "-": "minus", "=": "equal", ";": "semicolon", "'": "apostrophe", ",": "comma", ".": "dot",
         "/": "slash", "[": "bracket_left", "]": "bracket_right", "\\": "backslash", "`": "grave_accent"}


def keys(text):
    out = []
    for c in text:
        if c.isascii() and c.isalpha():
            out.append(f"shift-{c.lower()}" if c.isupper() else c)
        elif c.isdigit():
            out.append(c)
        elif c in PLAIN:
            out.append(PLAIN[c])
        elif c in SHIFTED:
            out.append(f"shift-{SHIFTED[c]}")
        else:
            sys.exit(f"no key for character {ord(c)}")
    return out


vm = sys.argv[1]
text = Path(sys.argv[3]).read_text(encoding="utf-8").splitlines()[0] if sys.argv[2] == "--file" else sys.argv[2]
sent = keys(text)
here = Path(__file__).resolve().parent
done = subprocess.run([sys.executable, str(here / "qclick.py"), vm, "--keys", *sent], capture_output=True, text=True,
                      creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
if done.returncode:
    sys.exit("qclick failed")
print(f"typed {len(sent)} keys")
