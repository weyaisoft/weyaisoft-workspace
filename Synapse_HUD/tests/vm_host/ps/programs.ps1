# Steps for the Programs dock proof (REQ-0025: it fills itself with the apps used most). Runs only inside the
# throwaway Windows VM, with run.ps1's helpers. Apps are opened as a person opens them, through Explorer's Run box
# (Win+R), which is what makes Windows keep its UserAssist counts; each stays in front for a while, since Windows counts
# focus time only for the window in front.
param([string]$Step, [string]$A = '', [string]$B = '')
. C:/hud/ps/w32.ps1
$app = 'C:/hud/app'
$py = "$app/.venv/Scripts/python.exe"
if (-not ('KS' -as [type])) {
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class KS { [DllImport("user32.dll")] public static extern short VkKeyScanW(char c); }
"@
}
function key($vk, $up) { [W]::keybd_event([byte]$vk, 0, $(if ($up) { 2 } else { 0 }), [UIntPtr]::Zero) }
function typestr($s) {
  foreach ($ch in $s.ToCharArray()) {
    $v = [KS]::VkKeyScanW($ch); $vk = [byte]($v -band 0xff); $shift = ($v -shr 8) -band 1
    if ($shift) { key 0x10 $false }
    key $vk $false; key $vk $true
    if ($shift) { key 0x10 $true }
    Start-Sleep -Milliseconds 40
  }
}
switch ($Step) {
  'textscale' {
    # Windows' text size, as Settings > Accessibility > Text size sets it (the owner's PC has 110).
    New-Item -Force 'HKCU:/Software/Microsoft/Accessibility' -ErrorAction SilentlyContinue | Out-Null
    Set-ItemProperty 'HKCU:/Software/Microsoft/Accessibility' -Name TextScaleFactor -Value ([int]$A) -Type DWord
    "text size $A% set: $((Get-ItemProperty 'HKCU:/Software/Microsoft/Accessibility').TextScaleFactor)"
  }
  'use' {
    # Win+R, type the name, Enter; keep it in front B seconds; then ask its windows to close.
    $before = @(Get-Process | ForEach-Object Id)
    key 0x5B $false; key 0x52 $false; key 0x52 $true; key 0x5B $true
    Start-Sleep -Milliseconds 900
    typestr $A
    key 0x0D $false; key 0x0D $true
    Start-Sleep -Seconds ([int]$B)
    $new = @(Get-Process | Where-Object { $before -notcontains $_.Id -and $_.MainWindowHandle -ne 0 })
    $names = ($new | ForEach-Object { $_.ProcessName }) -join ','
    $new | ForEach-Object { $_.CloseMainWindow() | Out-Null }
    Start-Sleep -Seconds 2
    "used '$A' for $B s: $names"
  }
  'mostused' {
    # The ranking the fill uses, read in the guest by the HUD's own code.
    & $py -c "import sys; sys.path.insert(0, r'$app'); from synapse_hud.core import apps; [print(i + 1, a['name'], '|', a.get('app_id') or a['program']) for i, a in enumerate(apps.most_used(apps.userassist(), apps.start_apps(), int(sys.argv[1])))]" $A 2>&1
  }
  'counts' {
    & $py -c "import sys; sys.path.insert(0, r'$app'); from synapse_hud.core import apps; [print(e) for e in sorted(apps.userassist(), key=lambda e: (-e[3], -e[1]))[:40]]" 2>&1
  }
  'buttons' {
    & $py "C:/hud/buttons.py" 2>&1
  }
  'running' { Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { "$($_.Id) $($_.ProcessName) '$($_.MainWindowTitle)'" } }
  default { "unknown step $Step" }
}
