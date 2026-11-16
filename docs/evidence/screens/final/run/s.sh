#!/usr/bin/env bash
# s.sh LABEL WAIT [ACTION...]: hardware action in synhud-scrfinal via cs.sh, then copy the QEMU screendump here.
E=/c/Users/owner/.t3/worktrees/Synapse_HUD/t3-f9748c76/docs/evidence/screens/final
L=$1; W=$2; shift 2
ssh -o BatchMode=yes linux-host "cd ~/synhud-scrfinal && LOGN=${LOGN:-4} VM=synhud-scrfinal bash cs.sh $L $W -- $*" </dev/null
scp -q "linux-host:synhud-scrfinal/shots/$L.png" "$E/$L.png"
