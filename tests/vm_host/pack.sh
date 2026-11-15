#!/usr/bin/env bash
# Pack HEAD's app plus the VM-only test docks (temp/vm_host_app.zip) and send it, the guest scripts and the host
# helpers to linux-host:synhud-imp10/ (see README.md).
set -e
cd "$(dirname "$0")/../.."
H=tests/vm_host
Z=temp/vm_host_app.zip
rm -f $Z
git archive --format=zip -o $Z HEAD synapse_hud data scripts/hud_service.py scripts/hud_tokens.py requirements.txt
.venv/Scripts/python.exe -c "
import zipfile,glob,os
z=zipfile.ZipFile('$Z','a')
[z.write(f,'data/seed/vmtest/'+os.path.basename(f)) for f in glob.glob('$H/seed/*.json')]"
ssh -o BatchMode=yes linux-host 'mkdir -p ~/synhud-imp10/ps ~/synhud-imp10/shots' </dev/null
scp -q $Z linux-host:synhud-imp10/app.zip
scp -q $H/agent.py $H/lagprobe.py $H/meddle.py $H/host/*.sh $H/host/*.py linux-host:synhud-imp10/
scp -q $H/ps/*.ps1 linux-host:synhud-imp10/ps/
