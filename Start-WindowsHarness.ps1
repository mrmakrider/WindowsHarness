# Start-WindowsHarness.ps1 - Native PowerShell Launcher for Windows Harness
[CmdletBinding()]
param(
    [switch]$NoBrowser,
    [switch]$CreateDesktopShortcut
)

$PSScriptRoot = Split-Path -Parent -Path $MyInvocation.MyCommand.Definition
Set-Location $PSScriptRoot

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "   Windows Harness - Autonomous AI Coding Agent" -ForegroundColor White
Write-Host "   Synchronizing with Sanuu7/AndroidHarness" -ForegroundColor DarkGray
Write-Host "========================================================" -ForegroundColor Cyan

# Check Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] Node.js is required to run Windows Harness." -ForegroundColor Red
    Write-Host "Please install Node.js from https://nodejs.org" -ForegroundColor Yellow
    exit 1
}

# Create desktop shortcut if requested
if ($CreateDesktopShortcut) {
    $WshShell = New-Object -ComObject WScript.Shell
    $DesktopPath = [System.Environment]::GetFolderPath('Desktop')
    $Shortcut = $WshShell.CreateShortcut("$DesktopPath\Windows Harness.lnk")
    $Shortcut.TargetPath = "$PSScriptRoot\WindowsHarness.bat"
    $Shortcut.WorkingDirectory = $PSScriptRoot
    $Shortcut.Description = "Launch Windows Harness AI Coding Agent"
    $Shortcut.Save()
    Write-Host "Created Desktop Shortcut: $DesktopPath\Windows Harness.lnk" -ForegroundColor Green
}

# Start server
$LaunchArg = if ($NoBrowser) { "" } else { "--launch" }
Write-Host "Starting Windows Harness Server..." -ForegroundColor Green
Start-Process node -ArgumentList "server/index.js $LaunchArg" -WorkingDirectory $PSScriptRoot
Write-Host "Windows Harness is running at http://localhost:38888" -ForegroundColor Cyan
