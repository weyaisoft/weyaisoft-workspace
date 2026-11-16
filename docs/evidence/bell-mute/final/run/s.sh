#!/usr/bin/env bash
# s.sh LABEL WAIT [ACTION...]: hardware action in synhud-bellfinal via cs.sh (qclick.py: "X Y", "X Y --right",
# "keys K...", "none"), then copy the QEMU screendump here as LABEL.png and print the HUD log's newest lines.
E=$(cd "$(dirname "$0")/.." && pwd)
L=$1; W=$2; shift 2
ssh -o BatchMode=yes linux-host "cd ~/synhud-bellfinal && LOGN=${LOGN:-4} VM=synhud-bellfinal bash cs.sh $L $W -- $*" </dev/null
scp -q "linux-host:synhud-bellfinal/shots/$L.png" "$E/$L.png"
