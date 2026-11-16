#!/usr/bin/env bash
# s.sh LABEL WAIT [X Y [--to X2 Y2 | --right ...] | keys K... | none]: one hardware action in the fork via cs.sh,
# then the QEMU screendump copied into this evidence folder as LABEL.png (run on this PC; cs.sh from ../../run).
S=$(cd "$(dirname "$0")/.." && pwd)  # this evidence folder
L=$1; W=$2; shift 2
ssh -o BatchMode=yes linux-host "cd ~/synhud-layoutfinal && LOGN=${LOGN:-4} VM=synhud-layoutfinal bash cs.sh $L $W -- $*" </dev/null
scp -q "linux-host:synhud-layoutfinal/shots/$L.png" "$S/$L.png"
