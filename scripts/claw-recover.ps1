# claw-recover.ps1
# ---------------------------------------------------------------------------
# Robust Clawbrowser session start / rotate / recover for the Windows Harness
# environment (ARM64 + x64 emulation). The main problem this solves: under
# emulation, `clawctl rotate` and `clawctl start` frequently report success but
# leave the session "stopped" or the CDP endpoint unreachable. This helper
# always waits until the session is running AND its endpoint accepts TCP
# connections, then reports a clean status.
#
# Usage:
#   powershell -File .\scripts\claw-recover.ps1            # start if needed
#   powershell -File .\scripts\claw-recover.ps1 -Rotate    # fresh exit IP
#   powershell -File .\scripts\claw-recover.ps1 -Profile work -WaitSec 90
# ---------------------------------------------------------------------------
param(
  [string]$Profile = 'work',
  [switch]$Rotate,
  [int]$WaitSec = 60
)
$ErrorActionPreference = 'Stop'

# --- resolve clawctl on PATH (registry User+Machine) -----
$u = [Environment]::GetEnvironmentVariable('Path', 'User')
$m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$env:Path = $m + ';' + $u
if (-not (Get-Command clawctl -ErrorAction SilentlyContinue)) {
  throw 'clawctl not found on PATH'
}

function Get-ClawS {
  try { return (& clawctl status --profile $Profile --json | ConvertFrom-Json) }
  catch { return $null }
}

function Test-Port {
  param([string]$HostName, [int]$Port, [int]$TimeoutMs = 1500)
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $ar = $client.BeginConnect($HostName, $Port, $null, $null)
    if (-not $ar.AsyncWaitHandle.WaitOne($TimeoutMs)) { return $false }
    $client.EndConnect($ar)
    return $true
  } catch { return $false }
  finally { $client.Close() }
}

function Is-Ready {
  param($s)
  if (-not $s) { return $false }
  if ($s.data.status -ne 'running') { return $false }
  $ep = $s.data.session.endpoint
  if ([string]::IsNullOrWhiteSpace($ep)) { return $false }
  $host_ = ($ep -replace '^https?://', '').Split(':')[0]
  $port = [int](($ep -replace '^https?://', '').Split(':')[1])
  return (Test-Port -HostName $host_ -Port $port)
}

function Wait-Ready {
  param([int]$TimeoutSec)
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSec)
  while ([DateTime]::UtcNow -lt $deadline) {
    $s = Get-ClawS
    if (Is-Ready $s) { return $s }
    Start-Sleep -Seconds 2
  }
  return $null
}

# --- decide what to do -------------------------------------
Write-Host "Clawbrowser recover | profile=$Profile rotate=$Rotate" -ForegroundColor Cyan
$s = Get-ClawS
if ($s -and (Is-Ready $s)) {
  Write-Host "already running + reachable: $($s.data.session.endpoint)" -ForegroundColor Green
}
else {
  if ($Rotate) {
    Write-Host "trying rotate (fresh exit IP)..." -ForegroundColor Yellow
    & clawctl rotate --profile $Profile --no-remote --timeout 90s --json 2>$null | Out-Null
    Start-Sleep -Seconds 2
  }
  $s2 = Get-ClawS
  if (-not ($s2 -and (Is-Ready $s2))) {
    Write-Host "starting session..." -ForegroundColor Yellow
    & clawctl start --profile $Profile --no-remote --timeout 120s --json 2>$null | Out-Null
  }
  $s = Wait-Ready -TimeoutSec $WaitSec
  if ($s) {
    Write-Host "ready: $($s.data.session.endpoint) pid=$($s.data.pid)" -ForegroundColor Green
  } else {
    Write-Host "WARNING: not ready after $WaitSec s. Session may need manual intervention." -ForegroundColor Red
    & clawctl status --profile $Profile --json
    exit 1
  }
}

# --- summary -------------------------------------------------
& clawctl status --profile $Profile --json | ForEach-Object { "$_" } |
  Select-String -Pattern '"status"|"endpoint"|"pid"' | ForEach-Object { $_.Line.Trim() }