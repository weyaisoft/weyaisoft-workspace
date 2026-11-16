#!/usr/bin/env bash
# step.sh LABEL [X Y] [WAIT]: on linux-host in the pack folder, a hardware left click at X Y on the fork's screen (QEMU
# USB tablet, so it counts as the owner's real click), then after WAIT seconds (default 2) a QEMU screendump
# shots/LABEL-qemu.png. With no X Y it only takes the screendump.
set -eu
cd "$(dirname "$0")"
VM=${VM:-synhud-services}
if [ $# -ge 3 ]; then python3 qclick.py "$VM" "$2" "$3"; fi
sleep "${4:-2}"
python3 qshot.py "$VM" "shots/$1-qemu.png"
