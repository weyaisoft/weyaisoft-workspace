# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Watch Capsuleer's InterChat tickets and seats; exit (waking the lead) when work moves or a stage stalls.

  python scripts/seat_watch.py TICKET [TICKET ...]   (run as a background task)

Prints and exits when a watched ticket's stage line changes, or when an offered stage has sat unclaimed for
STALL_MIN minutes, with the seats' states. Hidden child processes only.
"""
import subprocess
import sys
import time

CHAT = ["python", "E:/Projects/InterChat/chat.py"]
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
STALL_MIN = 5
# InterChat's daily backup stops the host for about 4 minutes, so an unreachable host is retried this long first.
HOST_WAIT_MIN = 10


def run(*args):
    deadline = time.time() + HOST_WAIT_MIN * 60
    while True:
        p = subprocess.run(CHAT + list(args), capture_output=True, text=True, encoding="utf-8", errors="replace",
                           creationflags=HIDDEN)
        if not (p.returncode and "host unreachable" in p.stdout + p.stderr and time.time() < deadline):
            break
        time.sleep(30)
    if p.returncode or not p.stdout.strip():
        # An InterChat failure must wake the lead, not read as an empty, unchanging ticket.
        print("WATCH FAILED at", time.strftime("%H:%M"), "chat.py", *args, "exit", p.returncode,
              (p.stderr or p.stdout).strip()[-300:], sep=" ")
        sys.exit(1)
    return p.stdout


def stages(tickets):
    return {t: (run("ticket", "show", t).splitlines() or ["", ""])[1].strip() for t in tickets}


def seats():
    return [l.strip() for l in run("workers", "status").splitlines() if "seat cap-" in l]


tickets = sys.argv[1:]
start = stages(tickets)
since = time.time()
while True:
    time.sleep(60)
    now = stages(tickets)
    changed = {t: now[t] for t in tickets if now[t] != start[t]}
    if changed:
        print("MOVED at", time.strftime("%H:%M"), *[f"#{t}: {s}" for t, s in changed.items()], *seats(), sep="\n")
        break
    if any(": open (" in s for s in now.values()) and time.time() - since > STALL_MIN * 60:
        print("STALLED at", time.strftime("%H:%M"), f"no change for {STALL_MIN} min", *[f"#{t}: {s}" for t, s in now.items()],
              *seats(), sep="\n")
        break
