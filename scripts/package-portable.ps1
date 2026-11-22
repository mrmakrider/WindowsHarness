#Requires -Version 5.1
<#
.SYNOPSIS
    Build a self-contained Windows Harness distribution.

.DESCRIPTION
    Stages the app into dist/windows-harness/ with:
      - server/, public/, node_modules (production deps), package.json
      - a bundled Node runtime under runtime/ (downloaded if absent)
      - the .NET launcher exe at the root
    Then zips it into dist/windows-harness-portable.zip.

    The result does not depend on a system Node installation; the launcher
    resolves runtime/node.exe first.

.EXAMPLE
    ./scripts/package-portable.ps1 -NodeVersion v24.11.0
#>
param(
    [string]$NodeVersion = 'v24.11.0',
    [switch]$SkipNodeDownload,
    [switch]$SkipDotnetBuild
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $repo 'dist'
$stage = Join-Path $dist 'windows-harness'
$zipPath = Join-Path $dist 'windows-harness-portable.zip'

Write-Host "== Staging app => $stage =="
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# --- App payload (exclude dev/git/scratch) ---
$payload = @('server', 'public', 'chatbridge', 'package.json', 'package-lock.json', 'AGENTS.md')
foreach ($p in $payload) {
    $src = Join-Path $repo $p
    if (Test-Path $src) {
        if ($p -eq 'chatbridge') {
            # Chatbridge is a separate npm pkg; it uses the root node_modules.
            # Skip its test suite and any nested node_modules to keep the
            # package lean.
            Copy-Item -Path $src -Destination $stage -Recurse -Force -Exclude 'node_modules'
            $stageChatbridgeTest = Join-Path $stage 'chatbridge/test'
            if (Test-Path $stageChatbridgeTest) {
                Remove-Item $stageChatbridgeTest -Recurse -Force
            }
        } else {
            Copy-Item -Path $src -Destination $stage -Recurse -Force
        }
    }
}

# --- Production node_modules (dependencies only) ---
$srcNodeModules = Join-Path $repo 'node_modules'
if (Test-Path $srcNodeModules) {
    Write-Host "== Copying node_modules (this can take a minute) =="
    Copy-Item -Path $srcNodeModules -Destination (Join-Path $stage 'node_modules') -Recurse -Force
} else {
    Write-Warning "node_modules not found; run `npm ci` first. Building without it will not run."
}

# --- Bundled Node runtime ---
$runtimeDir = Join-Path $stage 'runtime'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
$nodeExe = Join-Path $runtimeDir 'node.exe'
if (-not $SkipNodeDownload -and -not (Test-Path $nodeExe)) {
    $zip = Join-Path $env:TEMP "node-$NodeVersion-win-x64.zip"
    $url = "https://nodejs.org/dist/$NodeVersion/node-$NodeVersion-win-x64.zip"
    Write-Host "== Downloading Node $NodeVersion => $url =="
    if (-not (Test-Path $zip)) {
        Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
    }
    Write-Host "== Extracting runtime =="
    $extract = Join-Path $env:TEMP "node-$NodeVersion-win-x64"
    if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
    Expand-Archive -Path $zip -DestinationPath $env:TEMP -Force
    # node.exe + required deps
    Copy-Item (Join-Path $extract 'node.exe') $runtimeDir -Force
    if (Test-Path (Join-Path $extract 'deps')) {
        Copy-Item (Join-Path $extract 'deps') $runtimeDir -Recurse -Force
    }
} elseif (Test-Path $nodeExe) {
    Write-Host "== Using existing bundled Node at $nodeExe =="
} else {
    Write-Warning "No bundled Node (SkipNodeDownload). Launcher will fall back to system node."
}

# --- .NET launcher ---
if (-not $SkipDotnetBuild) {
    Write-Host "== Building launcher =="
    $out = Join-Path $repo 'src-launcher/bin/Release/net10.0/win-x64/publish'
    if (Test-Path $out) { Remove-Item $out -Recurse -Force }
    # Publish self-contained so the launcher carries its own .NET runtime and
    # the distribution depends on neither a system Node nor a system .NET.
    & dotnet publish (Join-Path $repo 'src-launcher/WindowsHarness.csproj') `
        -c Release -r win-x64 --self-contained true -o $out | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }
    # Copy the entire publish output (self-contained apphost + runtime + dll).
    Get-ChildItem $out -File | Copy-Item -Destination $stage -Force
    Write-Host "== Launcher built (self-contained) =="
} else {
    Write-Warning "SkipDotnetBuild: no launcher exe staged."
}

# --- Strip runtime state that the app generates at first launch ---
$runtimeState = @('.harness-data', '.harness', 'browser-profile', 'temp_repo', 'coverage')
foreach ($r in $runtimeState) {
    $p = Join-Path $stage $r
    if (Test-Path $p) {
        Write-Host "Removing runtime-state directory: $p"
        Remove-Item $p -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# --- Zip ---
Write-Host "== Zipping => $zipPath =="
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path $stage -DestinationPath $zipPath -CompressionLevel Optimal

Write-Host ""
Write-Host "Done."
Write-Host "  Staged: $stage"
Write-Host "  Zip:    $zipPath"
