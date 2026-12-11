# Fleet hook launcher for PowerShell hosts. Same search order as scripts/fleet_hook.sh:
# $env:FLEET_PYTHON, the first line of .fleet/python (ignored, per seat; skipped when missing or naming an
# interpreter that does not exist), the shared ~/.fleet/python, temp/fleet-venv, temp/traceability-venv, then python3 or python on PATH. No machine paths are stored.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/fleet_hook.ps1 session|tracking|completion|hard-lines|prose|pre-commit|worktree-setup|python [arguments...]
param(
    [Parameter(Position = 0)][string]$Mode,
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Arguments
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

function Test-Usable([string]$Candidate) {
    return [bool]$Candidate -and (Test-Path -LiteralPath $Candidate -PathType Leaf)
}

function Start-Hidden([string]$File, [string[]]$ArgumentList, [string]$InputText, [bool]$Capture) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $File
    $info.WorkingDirectory = $root  # Set-Location moves only PowerShell, not the child's directory.
    $quoted = foreach ($value in $ArgumentList) {
        if ($value -match '[\s"]' -or $value -eq '') { '"' + ($value -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"' } else { $value }
    }
    $info.Arguments = ($quoted -join ' ')
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $info.StandardOutputEncoding = $utf8
    $info.StandardErrorEncoding = $utf8
    $info.EnvironmentVariables['PYTHONUTF8'] = '1'
    $info.EnvironmentVariables['PYTHONDONTWRITEBYTECODE'] = '1'
    $process = [System.Diagnostics.Process]::Start($info)
    $writer = New-Object System.IO.StreamWriter($process.StandardInput.BaseStream, $utf8)
    if ($InputText) { $writer.Write($InputText) }
    $writer.Close()
    $errors = $process.StandardError.ReadToEndAsync()
    $output = $process.StandardOutput.ReadToEnd()
    $process.WaitForExit()
    return @{ Code = $process.ExitCode; Output = $output; Errors = $errors.Result }
}

function Find-Python {
    if (Test-Usable $env:FLEET_PYTHON) { return $env:FLEET_PYTHON }
    $seat = Join-Path $root '.fleet/python'
    if (Test-Path -LiteralPath $seat -PathType Leaf) {
        $configured = (Get-Content -LiteralPath $seat -TotalCount 1)
        if ($configured) { $configured = $configured.Trim() }
        if (Test-Usable $configured) { return $configured }
    }
    # The PC's shared interpreter (made by bootstrap/setup_pc.py), used when the seat file is missing or stale.
    $home_folder = if ($env:USERPROFILE) { $env:USERPROFILE } elseif ($env:HOME) { $env:HOME } else { $HOME }
    foreach ($relative in 'Scripts/python.exe', 'bin/python') {
        $candidate = Join-Path (Join-Path (Join-Path $home_folder '.fleet') 'python') $relative
        if (Test-Usable $candidate) { return $candidate }
    }
    foreach ($venv in 'fleet-venv', 'traceability-venv') {
        foreach ($relative in 'Scripts/python.exe', 'bin/python') {
            $candidate = Join-Path (Join-Path (Join-Path $root 'temp') $venv) $relative
            if (Test-Usable $candidate) { return $candidate }
        }
    }
    foreach ($name in 'python3', 'python') {
        $command = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($command) {
            # Skips stubs such as the Windows Store alias, which cannot run code.
            $probe = Start-Hidden $command.Source @('-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)') '' $true
            if ($probe.Code -eq 0) { return $command.Source }
        }
    }
    return $null
}

$workers = @{ 'session' = @('scripts/session_brief.py'); 'tracking' = @('scripts/fleet_tracking.py'); 'completion' = @('scripts/fleet_completion.py'); 'hard-lines' = @('scripts/fleet_hard_lines.py'); 'prose' = @('scripts/fleet_prose.py'); 'pre-commit' = @('scripts/git_hooks.py', 'pre-commit'); 'worktree-setup' = @('scripts/fleet_worktree_setup.py'); 'python' = @() }
if (-not $workers.ContainsKey([string]$Mode)) {
    [Console]::Error.WriteLine('Usage: fleet_hook.ps1 session|tracking|completion|hard-lines|prose|pre-commit|worktree-setup|python [arguments...]')
    exit 2
}
function Write-Out([string]$Text) {
    $stdout = [Console]::OpenStandardOutput()
    $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($Text)
    $stdout.Write($bytes, 0, $bytes.Length)
    $stdout.Flush()
}

function Stop-Completion([string]$Problem) {
    # The completion check fails open: a broken runtime must never hold the agent.
    [Console]::Error.WriteLine('Fleet completion check skipped: runtime ' + $Problem + '.')
    Write-Out ("{}" + "`n")
    exit 0
}

function Write-FailedEvent([string]$Hook, [string]$HookEvent, [string]$Code, [string]$Problem) {
    # One Fleet event log line for a launcher failure (bootstrap/EVENTS.md). Only FLEET_EVENTS in the environment is
    # read here; the runtime itself also reads the project .env and master.env.
    try {
        if (@('off', '0', 'false', 'no') -contains "$env:FLEET_EVENTS".ToLower()) { return }
        $folder = if ($env:FLEET_EVENTS_DIR) { $env:FLEET_EVENTS_DIR } else { Join-Path (Join-Path $HOME '.fleet') 'events' }
        New-Item -ItemType Directory -Force -Path $folder | Out-Null
        $id = -join (1..8 | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
        $now = Get-Date
        $pc = ("$env:COMPUTERNAME$(if (-not $env:COMPUTERNAME) { [System.Net.Dns]::GetHostName() })".ToLower() -replace '[^a-z0-9._-]', '')
        if (-not $pc) { $pc = 'unknown' }
        $line = '{"v":1,"id":"' + $id + '","time":"' + $now.ToString('yyyy-MM-ddTHH:mm:ss.fffzzz') + '","pc":"' + $pc +
            '","host":null,"session":null,"agent":null,"project":null,"cwd":null,"hook":"' + $Hook + '","event":' + $HookEvent +
            ',"tool":null,"tool_use_id":null,"answers":null,"decision":"failed","reason_code":"' + $Code +
            '","reason":"The launcher ' + $Problem + '; it was allowed","duration_ms":null}' + "`n"
        [System.IO.File]::AppendAllText((Join-Path $folder ($now.ToString('yyyy-MM-dd') + '.jsonl')), $line, (New-Object System.Text.UTF8Encoding($false)))
    } catch { }
}

function Stop-HardLines([string]$Code, [string]$Problem) {
    # The hard-line hook fails open: a broken runtime must never stop the agent's work. It logs why.
    Write-FailedEvent 'hard-lines' 'null' $Code $Problem
    exit 0
}

function Stop-Prose([string]$Code, [string]$Problem) {
    # The prose check fails open: a broken runtime allows the reply. It logs why.
    Write-FailedEvent 'prose-check' '"Stop"' $Code $Problem
    exit 0
}

$python = Find-Python
if (-not $python -and $Mode -eq 'worktree-setup') { exit 0 }  # Setup and its gate fail open.
if (-not $python -and $Mode -eq 'completion') { Stop-Completion 'found no usable Python (set FLEET_PYTHON or .fleet/python)' }
if (-not $python -and $Mode -eq 'hard-lines') { Stop-HardLines 'no-python' 'found no usable Python' }
if (-not $python -and $Mode -eq 'prose') { Stop-Prose 'no-python' 'found no usable Python' }
if (-not $python) {
    [Console]::Error.WriteLine('Fleet hook: no usable Python 3.9+ found. Set FLEET_PYTHON or write its path to .fleet/python.')
    exit 1
}
$inputText = ''
if ([Console]::IsInputRedirected) { $inputText = [Console]::In.ReadToEnd() }
$list = @('-B') + $workers[$Mode]
if ($Mode -ne 'pre-commit' -and $Arguments) { $list += $Arguments }
$result = Start-Hidden $python $list $inputText $true
if ($Mode -eq 'hard-lines') {
    if ($result.Code -ne 0) { Stop-HardLines 'runtime-failed' 'found the runtime failing' }
    Write-Out $result.Output
    exit 0
}
if ($Mode -eq 'worktree-setup') {
    # Fails open: a broken runtime never stops the agent's call.
    if ($result.Code -eq 0) { Write-Out $result.Output }
    exit 0
}
if ($Mode -eq 'prose') {
    # Exit 2 with stderr sends the reply back; any other failure allows it.
    if ($result.Code -eq 2) { [Console]::Error.Write($result.Errors); exit 2 }
    if ($result.Code -ne 0) { Stop-Prose 'runtime-failed' 'found the runtime failing' }
    exit 0
}
if ($Mode -eq 'completion') {
    if ($result.Code -ne 0) { if ($result.Errors) { [Console]::Error.Write($result.Errors) }; Stop-Completion 'failed' }
    try { $null = $result.Output | ConvertFrom-Json } catch { Stop-Completion 'returned invalid JSON' }
}
Write-Out $result.Output
if ($result.Errors) { [Console]::Error.Write($result.Errors) }
exit $result.Code
