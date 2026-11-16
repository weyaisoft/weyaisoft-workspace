# idle.ps1 -App hud|ov -Secs 60: CPU seconds and memory of one app's whole process tree over Secs with no input.
# The tree: the app's python processes (command line names synapse_hud or synapse_overlay) and every descendant
# (pywebview's WebView2 browser, GPU, utility and renderer processes), python and WebView2 processes only (a reused
# parent pid once pulled in cua's own driver). One JSON line.
param([string]$App = 'hud', [int]$Secs = 60)
$pat = if ($App -eq 'hud') { '*synapse_hud*' } else { '*synapse_overlay*' }
function tree {
  $all = Get-CimInstance Win32_Process
  $roots = @($all | Where-Object { $_.CommandLine -like $pat -and $_.Name -like 'python*' })
  $ids = New-Object System.Collections.Generic.HashSet[int]
  $roots | ForEach-Object { [void]$ids.Add([int]$_.ProcessId) }
  do {
    $n = $ids.Count
    $all | Where-Object { $ids.Contains([int]$_.ParentProcessId) } | ForEach-Object { [void]$ids.Add([int]$_.ProcessId) }
  } while ($ids.Count -ne $n)
  $all | Where-Object { $ids.Contains([int]$_.ProcessId) -and ($_.Name -like 'python*' -or $_.Name -like 'msedgewebview2*') }
}
function cpu($procs) {
  $t = 0.0
  foreach ($p in $procs) { try { $t += (Get-Process -Id $p.ProcessId -ErrorAction Stop).TotalProcessorTime.TotalSeconds } catch {} }
  $t
}
$p0 = tree
$c0 = cpu $p0
Start-Sleep -Seconds $Secs
$p1 = tree
$c1 = cpu $p1
$ws = 0; $priv = 0; $rows = @()
foreach ($p in $p1) {
  try {
    $g = Get-Process -Id $p.ProcessId -ErrorAction Stop
    $ws += $g.WorkingSet64; $priv += $g.PrivateMemorySize64
    $type = if ($p.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'main' }
    $rows += "{0}:{1}:{2:N0}MB" -f $p.Name, $type, ($g.PrivateMemorySize64 / 1MB)
  } catch {}
}
[pscustomobject]@{app = $App; secs = $Secs; processes = $p1.Count; cpu_s = [math]::Round($c1 - $c0, 2);
  working_set_mb = [math]::Round($ws / 1MB); private_mb = [math]::Round($priv / 1MB); each = ($rows -join ' ')} | ConvertTo-Json -Compress
