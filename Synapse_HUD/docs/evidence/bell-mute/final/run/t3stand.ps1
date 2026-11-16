# t3stand.ps1: put a stand-in for T3's CLI where provider.t3 looks for it (%USERPROFILE%\.t3\bin\t3.cmd) for the
# user the HUD service runs as. It only writes the arguments it was given, and what it is sent on stdin (t3 thread
# send THREAD - reads the line there), to C:\hud\t3-sent.log, so the answer line the HUD sends to a thread can be
# read. Runs only inside the throwaway VM.
$owners = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | ForEach-Object {
  $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner; "$($o.User) | $($_.CommandLine)" }
$owners
$bin = Join-Path $env:USERPROFILE '.t3\bin'
New-Item -ItemType Directory -Force $bin | Out-Null
Set-Content -Encoding ascii -Path (Join-Path $bin 't3.cmd') -Value @('@echo %*>>C:\hud\t3-sent.log', '@findstr "^" >>C:\hud\t3-sent.log', '@echo.>>C:\hud\t3-sent.log')
"stand-in at $bin\t3.cmd"
