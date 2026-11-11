# Fleet hook launcher for PowerShell hosts. Same search order as scripts/fleet_hook.sh:
# $env:FLEET_PYTHON, the first line of .fleet/python (ignored, per seat), temp/fleet-venv,
# temp/traceability-venv, then python3 or python on PATH. No machine paths are stored.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/fleet_hook.ps1 session|tracking|completion|pre-commit|python [arguments...]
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

$workers = @{ 'session' = @('scripts/session_brief.py'); 'tracking' = @('scripts/fleet_tracking.py'); 'completion' = @('scripts/fleet_completion.py'); 'pre-commit' = @('scripts/git_hooks.py', 'pre-commit'); 'python' = @() }
if (-not $workers.ContainsKey([string]$Mode)) {
    [Console]::Error.WriteLine('Usage: fleet_hook.ps1 session|tracking|completion|pre-commit|python [arguments...]')
    exit 2
}
function Write-Out([string]$Text) {
    $stdout = [Console]::OpenStandardOutput()
    $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($Text)
    $stdout.Write($bytes, 0, $bytes.Length)
    $stdout.Flush()
}

function Stop-Completion([string]$Problem) {
    # The completion gate fails closed: a broken runtime must not let a turn end unchecked.
    Write-Out ('{"decision": "block", "reason": "Fleet completion runtime ' + $Problem + '; diagnose the local runtime before claiming completion."}' + "`n")
    exit 0
}

$python = Find-Python
if (-not $python -and $Mode -eq 'completion') { Stop-Completion 'found no usable Python (set FLEET_PYTHON or .fleet/python)' }
if (-not $python) {
    [Console]::Error.WriteLine('Fleet hook: no usable Python 3.9+ found. Set FLEET_PYTHON or write its path to .fleet/python.')
    exit 1
}
$inputText = ''
if ([Console]::IsInputRedirected) { $inputText = [Console]::In.ReadToEnd() }
$list = @('-B') + $workers[$Mode]
if ($Mode -ne 'pre-commit' -and $Arguments) { $list += $Arguments }
$result = Start-Hidden $python $list $inputText $true
if ($Mode -eq 'completion') {
    if ($result.Code -ne 0) { if ($result.Errors) { [Console]::Error.Write($result.Errors) }; Stop-Completion 'failed' }
    try { $null = $result.Output | ConvertFrom-Json } catch { Stop-Completion 'returned invalid JSON' }
}
Write-Out $result.Output
if ($result.Errors) { [Console]::Error.Write($result.Errors) }
exit $result.Code
