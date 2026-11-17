#!/usr/bin/env bash
# paintpos.sh VM show|clear: Paint's saved window placement in the guest (HKCU ...\Applets\Paint\View WindowPlacement);
# clear puts its normal rect at 560,110 to 1270,560 (screen px), away from both apps' Paint keys; default removes it
# (Paint then opens where Windows puts it: 137,80 to 1140,708 in this fork, behind the HUD's Programs dock).
set -u
VM=$1
export PATH=$HOME/.local/bin:$PATH CUA_TELEMETRY_ENABLED=off
x() { timeout 300 cua sb exec -i "$VM" -- powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$1" </dev/null; }
K='HKCU:\Software\Microsoft\Windows\CurrentVersion\Applets\Paint\View'
case $2 in
  show) x "\$v=(Get-ItemProperty -Path '$K' -Name WindowPlacement -ErrorAction SilentlyContinue).WindowPlacement; if (\$v) { 'bytes ' + \$v.Length + ': ' + ((0..10 | ForEach-Object { [BitConverter]::ToInt32(\$v, \$_*4) }) -join ',') } else { 'no WindowPlacement' }" ;;
  clear) x "\$b=New-Object byte[] 44; \$i=0; foreach (\$n in 44,0,1,-1,-1,-1,-1,560,110,1270,560) { [BitConverter]::GetBytes([int]\$n).CopyTo(\$b, \$i); \$i+=4 }; New-Item -Path '$K' -Force | Out-Null; Set-ItemProperty -Path '$K' -Name WindowPlacement -Value \$b -Type Binary; 'set'" ;;
  default) x "Remove-ItemProperty -Path '$K' -Name WindowPlacement -ErrorAction SilentlyContinue; 'default'" ;;
esac
