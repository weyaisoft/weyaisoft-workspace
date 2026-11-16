# procs.ps1 PID [PID ...]: for each pid in the guest, whether it is alive, its main window handle (0: no window) and the
# start of its command line; then every python process with its parent, so a service's process tree shows.
param([Parameter(ValueFromRemainingArguments = $true)][int[]]$Pids)
foreach ($p in $Pids) {
  $x = Get-Process -Id $p -ErrorAction SilentlyContinue
  if ($x) {
    $c = (Get-CimInstance Win32_Process -Filter "ProcessId=$p").CommandLine
    "$p alive, window $($x.MainWindowHandle): $($c.Substring(0, [Math]::Min(100, $c.Length)))"
  } else { "$p gone" }
}
Get-CimInstance Win32_Process -Filter "Name like 'python%'" | ForEach-Object {
  "python $($_.ProcessId) parent $($_.ParentProcessId): $($_.CommandLine.Substring(0, [Math]::Min(100, $_.CommandLine.Length)))"
}
