#!/usr/bin/env bash
# procs.sh: the guest's synapse_hud processes (pid, parent, command line).
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
timeout 120 cua sb exec -i ${VM:-synhud-crash} -- powershell.exe -NoProfile -Command "\$p = @(Get-CimInstance Win32_Process | ? { \$_.CommandLine -like '*synapse_hud*' }); if (\$p.Count) { \$p | % { '{0} {1} {2}' -f \$_.ProcessId, \$_.ParentProcessId, \$_.CommandLine } } else { 'no synapse_hud process' }" </dev/null
