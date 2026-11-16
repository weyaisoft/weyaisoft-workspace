#!/usr/bin/env bash
# g.sh STEP [A B C D]: a guest step in synhud-bellfinal (tests/vm_host/ps/run.ps1), e.g. "attn alpha post ask",
# "applog host.log", "hover X Y".
ssh -o BatchMode=yes linux-host "cd ~/synhud-bellfinal && VM=synhud-bellfinal ./g.sh run $*" </dev/null | tr -d '\r'
