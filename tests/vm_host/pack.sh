#!/usr/bin/env bash
# Pack HEAD's app plus the VM-only test docks (temp/vm_host_app.zip) and send it, the guest scripts and the host
# helpers to linux-host:$DEST/ (DEST defaults to synhud-imp10; TESTDOCKS=0 leaves the test docks out). See README.md.
set -e
cd "$(dirname "$0")/../.."
H=tests/vm_host
Z=temp/vm_host_app.zip
DEST=${DEST:-synhud-imp10}
rm -f $Z
git archive --format=zip -o $Z HEAD synapse_hud data scripts/hud_service.py scripts/hud_tokens.py requirements.txt
[ "${TESTDOCKS:-1}" = 0 ] || .venv/Scripts/python.exe -c "
import zipfile,glob,os
z=zipfile.ZipFile('$Z','a')
[z.write(f,'data/seed/vmtest/'+os.path.basename(f)) for f in glob.glob('$H/seed/*.json')]"
ssh -o BatchMode=yes linux-host "mkdir -p ~/$DEST/ps ~/$DEST/shots" </dev/null
scp -q $Z linux-host:$DEST/app.zip
scp -q $H/agent.py $H/lagprobe.py $H/meddle.py $H/host/*.sh $H/host/*.py linux-host:$DEST/
scp -q $H/ps/*.ps1 linux-host:$DEST/ps/
