# The HUD's processes and its CPU use over 20 s with the stack monitor panel open (sampling every 5 s).
Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' } | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.Name }
$a = (Get-Process -Name pythonw | Measure-Object CPU -Sum).Sum
Start-Sleep 20
$b = (Get-Process -Name pythonw | Measure-Object CPU -Sum).Sum
'pythonw CPU seconds over 20 s with the panel open: {0:N2}' -f ($b - $a)
Get-Process -Name pythonw | ForEach-Object { '{0} threads {1} priority {2}' -f $_.Id, $_.Threads.Count, $_.PriorityClass }
