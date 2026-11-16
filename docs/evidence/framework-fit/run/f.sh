#!/usr/bin/env bash
# f.sh LABEL WAIT [ACTION...]: a hardware action in synhud-fit through cs.sh (qclick.py; "none" for a picture only), then
# the QEMU screendump copied beside this folder. Framework-fit proof only.
E=$(cd "$(dirname "$0")/.." && pwd)
L=$1; W=$2; shift 2
ssh -o BatchMode=yes linux-host "cd ~/synhud-fit && LOGN=${LOGN:-4} VM=synhud-fit bash cs.sh $L $W -- ${*:-none}" </dev/null
scp -q "linux-host:synhud-fit/shots/$L.png" "$E/$L.png"
