# One-shot steps for the IMP-0010 VM proof, so each cua exec is a single -File call with plain arguments.
# Runs only inside the throwaway Windows VM. Notepad, ClickTarget and the HUD's windows must be visible there: they
# are what is tested. Helper processes (loggers, installers) start hidden.
param([string]$Step, [string]$A = '', [string]$B = '', [string]$C = '', [string]$D = '')
. C:/hud/ps/w32.ps1
if (-not ('K' -as [type])) {
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class K {
  [DllImport("user32.dll")] public static extern short VkKeyScanW(char c);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [StructLayout(LayoutKind.Sequential)] public struct RC { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RC r);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct IN { public uint type; public MI mi; }
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, IN[] i, int size);
  public static uint Button(uint flags) { var i = new IN[1]; i[0].type = 0; i[0].mi.flags = flags; return SendInput(1, i, Marshal.SizeOf(typeof(IN))); }
  [DllImport("user32.dll")] public static extern bool SystemParametersInfoW(uint a, int p, IntPtr v, uint w);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(long pt, uint f);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr m, int t, out uint x, out uint y);
}
"@
}
$ps = "$env:WINDIR/System32/WindowsPowerShell/v1.0/powershell.exe"
$app = 'C:/hud/app'
$py = "$app/.venv/Scripts/python.exe"
function bg($script, $args2) { Start-Process -WindowStyle Hidden -FilePath $ps -ArgumentList (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script) + $args2) }
function fgline { $h = [W]::GetForegroundWindow(); "fg=0x{0:x} [{1}] '{2}'" -f [long]$h, [W]::Cls($h), [W]::Title($h) }
function typestr($s) {
  foreach ($ch in $s.ToCharArray()) {
    $v = [K]::VkKeyScanW($ch); $vk = [byte]($v -band 0xff); $shift = ($v -shr 8) -band 1
    if ($shift) { [W]::keybd_event(0x10, 0, 0, [UIntPtr]::Zero) }
    [W]::keybd_event($vk, 0, 0, [UIntPtr]::Zero); [W]::keybd_event($vk, 0, 2, [UIntPtr]::Zero)
    if ($shift) { [W]::keybd_event(0x10, 0, 2, [UIntPtr]::Zero) }
    Start-Sleep -Milliseconds 40
  }
}
function huds {
  $out = New-Object System.Collections.ArrayList
  $cb = [W+EnumProc] { param($h, $l)
    $t = [W]::Title($h)
    if ($t -like 'Synapse HUD *') {
      $e = [K]::GetWindowLong($h, -20); $r = New-Object K+RC; [K]::GetWindowRect($h, [ref]$r) | Out-Null
      $a = [uint32]0; [K]::GetWindowDisplayAffinity($h, [ref]$a) | Out-Null
      [void]$out.Add(("0x{0:x} '{1}' visible={2} ex=0x{3:x} noactivate={4} tool={5} layered={6} transparent={7} topmost={8} appwindow={9} affinity=0x{10:x} rect=({11},{12},{13},{14})" -f [long]$h, $t, [W]::IsWindowVisible($h), $e, [bool]($e -band 0x08000000), [bool]($e -band 0x80), [bool]($e -band 0x80000), [bool]($e -band 0x20), [bool]($e -band 0x8), [bool]($e -band 0x40000), $a, $r.Left, $r.Top, $r.Right, $r.Bottom))
    }
    $true }
  [W]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null; $out
}
switch ($Step) {
  'info' {
    Add-Type -AssemblyName System.Windows.Forms
    "user=$(whoami) os=$((Get-CimInstance Win32_OperatingSystem).Caption)"
    "python: $(& python --version 2>&1)"
    $k = 'HKLM:/SOFTWARE/WOW6432Node/Microsoft/EdgeUpdate/Clients/{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    "webview2: $((Get-ItemProperty $k -ErrorAction SilentlyContinue).pv)"
    "screen: $([System.Windows.Forms.Screen]::PrimaryScreen.Bounds)"
  }
  'wv2install' {
    New-Item -ItemType Directory -Force C:/hud/dl | Out-Null
    $f = 'C:/hud/dl/MicrosoftEdgeWebview2Setup.exe'
    Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $f
    $sig = Get-AuthenticodeSignature $f
    "downloaded $((Get-Item $f).Length) bytes; signer: $($sig.SignerCertificate.Subject) status $($sig.Status)"
    if ($sig.Status -ne 'Valid') { 'signature not valid: not installed'; exit 1 }
    $p = Start-Process -WindowStyle Hidden -FilePath $f -ArgumentList '/silent', '/install' -Wait -PassThru
    "installer exit $($p.ExitCode)"
    $k = 'HKLM:/SOFTWARE/WOW6432Node/Microsoft/EdgeUpdate/Clients/{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    "webview2: $((Get-ItemProperty $k -ErrorAction SilentlyContinue).pv)"
  }
  'unzip' { Expand-Archive -Force C:/hud/app.zip -DestinationPath $app; "unzipped: $((Get-ChildItem $app).Name -join ' ')" }
  'pip' {
    if (-not (Test-Path $py)) { & python -m venv "$app/.venv" 2>&1 | Select-Object -Last 3 }
    & $py -m pip install --disable-pip-version-check -q -r "$app/requirements.txt" 2>&1 | Select-Object -Last 15
    & $py -m pip freeze 2>&1 | Select-String -Pattern 'pywebview|pythonnet|jsonschema|utcp'
  }
  'tokens' {
    New-Item -ItemType Directory -Force C:/hud/tokens | Out-Null
    foreach ($w in @(@('alpha', 'agent'), @('owner', 'owner'))) {
      & $py "$app/scripts/hud_tokens.py" issue $w[0] --type $w[1] *> "C:/hud/tokens/$($w[0]).txt"
      "token for $($w[0]) issued (kept in the guest)"
    }
  }
  'fg' { bg 'C:/hud/ps/fg.ps1' @('-Out', 'C:/hud/fg.log'); 'fg logger started' }
  'target' { bg 'C:/hud/ps/clicktarget.ps1' @('-Out', 'C:/hud/clicks.log'); 'click target started' }
  'minconsoles' {
    $cb = [W+EnumProc] { param($h, $l) if ([W]::IsWindowVisible($h) -and [W]::Cls($h) -eq 'ConsoleWindowClass') { [W]::ShowWindow($h, 6) | Out-Null }; $true }
    [W]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null; 'consoles minimised'
  }
  'notepad' { Start-Process -FilePath notepad.exe; Start-Sleep -Milliseconds 1500; 'notepad started' }
  'layout' {
    $t = [W]::FindWindow([NullString]::Value, 'ClickTarget'); [W]::ShowWindow($t, 4) | Out-Null; [W]::MoveWindow($t, 40, 120, 560, 400, $true) | Out-Null
    $n = [W]::FindWindow('Notepad', [NullString]::Value); [W]::MoveWindow($n, 640, 120, 600, 450, $true) | Out-Null
    "target 0x{0:x} notepad 0x{1:x}" -f [long]$t, [long]$n
  }
  'focusnotepad' {
    [W]::SetCursorPos(900, 135) | Out-Null; Start-Sleep -Milliseconds 300
    [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 50; [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 500; "notepad title clicked; $(fgline)"
  }
  'svc' { & $py "$app/scripts/hud_service.py" $A 2>&1 }
  'startwhiletyping' {
    # Start the HUD hidden while typing into Notepad: the typing must all land there.
    $j = Start-Job -ScriptBlock { & $using:py "$using:app/scripts/hud_service.py" start 2>&1 }
    typestr $A
    $r = Receive-Job -Wait $j; "service: $r"; "typed '$A'; $(fgline)"
  }
  'agent' { & $py C:/hud/agent.py $A $B $C $D 2>&1 }
  'attn' { & $py C:/hud/attn.py $A $B $C $D 2>&1 }
  'agentwhiletyping' {
    $j = Start-Job -ScriptBlock { Start-Sleep -Milliseconds 300; & $using:py C:/hud/agent.py $using:B $using:C $using:D 2>&1 }
    typestr $A
    $r = Receive-Job -Wait $j; "agent: $r"; "typed '$A'; $(fgline)"
  }
  'huds' { huds }
  'ntext' { "notepad: '$([W]::NotepadText())'" }
  'fgnow' { fgline; [W]::Focus() }
  'type' { typestr $A; Start-Sleep -Milliseconds 300; "typed '$A'; $(fgline)" }
  'enter' { [W]::keybd_event(0x0D, 0, 0, [UIntPtr]::Zero); [W]::keybd_event(0x0D, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 500; "enter; $(fgline)" }
  'hover' { [W]::SetCursorPos([int]$A, [int]$B) | Out-Null; Start-Sleep -Milliseconds 700; "hover ($A,$B); $(fgline)" }
  'click' {
    [W]::SetCursorPos([int]$A, [int]$B) | Out-Null; Start-Sleep -Milliseconds 500
    [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 800; "clicked ($A,$B); $(fgline)"
  }
  'sclick' {
    # The same as click, made up with SendInput instead of mouse_event.
    [W]::SetCursorPos([int]$A, [int]$B) | Out-Null; Start-Sleep -Milliseconds 500
    $d = [K]::Button(2); Start-Sleep -Milliseconds 60; $u = [K]::Button(4)
    Start-Sleep -Milliseconds 800; "SendInput clicked ($A,$B) sent $d+$u; $(fgline)"
  }
  'scale' {
    # Display scaling of the (only) monitor, as Settings sets it: steps of 25% from the recommended 100%.
    $ok = [K]::SystemParametersInfoW(0x9F, [int](([int]$A - 100) / 25), [IntPtr]::Zero, 1)
    Start-Sleep -Seconds 3; "scale $A% set $ok"
  }
  'dpi150' {
    # The 1280x800 screen offers at most 125%: 150% as the system DPI, in force after the reboot that follows.
    [K]::SystemParametersInfoW(0x9F, 0, [IntPtr]::Zero, 1) | Out-Null
    Set-ItemProperty 'HKCU:/Control Panel/Desktop' -Name LogPixels -Value 144 -Type DWord
    Set-ItemProperty 'HKCU:/Control Panel/Desktop' -Name Win8DpiScaling -Value 1 -Type DWord
    'system DPI 144 set; reboot to apply'
  }
  'textsize' {
    # Windows' text size (Settings > Accessibility > Text size; the owner's PC: 110), read by WebView2 when it starts.
    New-Item -Force -Path 'HKCU:/Software/Microsoft/Accessibility' -ErrorAction SilentlyContinue | Out-Null
    Set-ItemProperty 'HKCU:/Software/Microsoft/Accessibility' -Name TextScaleFactor -Value ([int]$A) -Type DWord
    "text size $((Get-ItemProperty 'HKCU:/Software/Microsoft/Accessibility').TextScaleFactor)%"
  }
  'dpi' {
    [K]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null
    $x = [uint32]0; $y = [uint32]0; [K]::GetDpiForMonitor([K]::MonitorFromPoint(0, 1), 0, [ref]$x, [ref]$y) | Out-Null
    "monitor dpi $x ($([math]::Round($x / 96 * 100))%)"
  }
  'meddle' { Start-Process -WindowStyle Hidden -FilePath ($py -replace 'python.exe$', 'pythonw.exe') -ArgumentList (@('C:/hud/meddle.py', $A) + @($B, $C | Where-Object { $_ })); Start-Sleep -Seconds 1; "meddler $A $B $C waiting" }
  'lagprobe' { Get-Process pythonw -ErrorAction SilentlyContinue | Stop-Process -Force; Remove-Item -Force C:/hud/lag.log -ErrorAction SilentlyContinue; Start-Process -WindowStyle Hidden -FilePath ($py -replace 'python.exe$', 'pythonw.exe') -ArgumentList 'C:/hud/lagprobe.py'; Start-Sleep -Seconds 2; 'lag probe started' }
  'rclick' {
    [W]::SetCursorPos([int]$A, [int]$B) | Out-Null; Start-Sleep -Milliseconds 500
    [W]::mouse_event(8, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [W]::mouse_event(16, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 800; "right-clicked ($A,$B); $(fgline)"
  }
  'drag' {
    # Press at (A,B), move in steps to (C,D), let go.
    $x0 = [int]$A; $y0 = [int]$B; $x1 = [int]$C; $y1 = [int]$D
    [W]::SetCursorPos($x0, $y0) | Out-Null; Start-Sleep -Milliseconds 500
    [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 300
    for ($i = 1; $i -le 20; $i++) { [W]::SetCursorPos($x0 + ($x1 - $x0) * $i / 20, $y0 + ($y1 - $y0) * $i / 20) | Out-Null; Start-Sleep -Milliseconds 40 }
    Start-Sleep -Milliseconds 300
    [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 1200
    "dragged ($A,$B) -> ($C,$D); $(fgline)"
  }
  'alttab' {
    [W]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 100
    [W]::keybd_event(0x09, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 50; [W]::keybd_event(0x09, 0, 2, [UIntPtr]::Zero)
    Start-Sleep -Seconds ([int]$A)
    [W]::keybd_event(0x1B, 0, 0, [UIntPtr]::Zero); [W]::keybd_event(0x1B, 0, 2, [UIntPtr]::Zero)
    [W]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero); 'alt released'
  }
  'windows' {
    $out = New-Object System.Collections.ArrayList
    $cb = [W+EnumProc] { param($h, $l)
      if ([W]::IsWindowVisible($h)) { $e = [K]::GetWindowLong($h, -20); $t = [W]::Title($h)
        if ($t) { [void]$out.Add(("0x{0:x} ex=0x{1:x} tool={2} appwindow={3} '{4}' [{5}]" -f [long]$h, $e, [bool]($e -band 0x80), [bool]($e -band 0x40000), $t, [W]::Cls($h))) } }
      $true }
    [W]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null; $out
  }
  'cap' { & C:/hud/ps/capture.ps1 -Out "C:/hud/$A.png" -X ([int]$B) -Y ([int]$C) }
  'log' { Get-Content "C:/hud/$A" }
  'applog' { Get-Content "$app/runtime/$A" }
  default { "unknown step $Step" }
}
