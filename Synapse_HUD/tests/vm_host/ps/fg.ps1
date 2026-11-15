# Foreground logger: every 50 ms, logs a line whenever the foreground window, the focused control, or Notepad's text changes.
param([int]$Seconds = 1800, [string]$Out = 'C:/hud/fg.log')
. C:/hud/ps/w32.ps1
"start $(Get-Date -Format HH:mm:ss.fff)" | Out-File $Out -Encoding utf8
$last = ''; $lastText = $null; $end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $h = [W]::GetForegroundWindow()
  $line = "fg=0x{0:x} [{1}] '{2}' {3}" -f [long]$h, [W]::Cls($h), [W]::Title($h), [W]::Focus()
  $t = [W]::NotepadText()
  if ($line -ne $last) { "$(Get-Date -Format HH:mm:ss.fff) $line" | Out-File $Out -Append -Encoding utf8; $last = $line }
  if ($t -ne $lastText) { "$(Get-Date -Format HH:mm:ss.fff) NOTEPAD len=$($t.Length) text='$($t -replace "`r?`n",'\n')'" | Out-File $Out -Append -Encoding utf8; $lastText = $t }
  Start-Sleep -Milliseconds 50
}
