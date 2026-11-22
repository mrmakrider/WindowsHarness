# claw-mcp-worker.ps1
# ---------------------------------------------------------------------------
# Drive Clawbrowser through the Windows Harness MCP hub as a reusable,
# background-friendly automation worker. Wraps the MCP "clawbrowser" server
# (37 tools) behind simple PowerShell functions so any task/agent can call
# them without knowing the raw MCP JSON-RPC plumbing.
#
# Usage:
#   . .\scripts\claw-mcp-worker.ps1          # dot-source functions
#   powershell -File .\scripts\claw-mcp-worker.ps1 -Demo   # run self-test
#
# Note: the MCP tools default to session "default"; this worker always passes
# profile=work, which is the live Clawbrowser session.
# ---------------------------------------------------------------------------
param(
  [switch]$Demo
)
$ErrorActionPreference = 'Stop'

# MCP hub base. Override via env if the harness runs on another port.
$script:McpBase = if ($env:HARNESS_MCP_BASE) { $env:HARNESS_MCP_BASE }
  else { 'http://127.0.0.1:38888/api/mcp' }
$script:McpServer = 'clawbrowser'
$script:McpProfile = 'work'

# Core RPC helper: call one clawbrowser MCP tool with args, return text content.
function Invoke-ClawMcp {
  param(
    [Parameter(Mandatory)][string]$Tool,
    [hashtable]$ArgsObject = @{},
    [string]$Profile = $script:McpProfile
  )
  $argsMerged = @{ profile = $Profile }
  foreach ($k in $ArgsObject.Keys) { $argsMerged[$k] = $ArgsObject[$k] }
  $body = @{ serverId = $script:McpServer; tool = $Tool; args = $argsMerged } |
    ConvertTo-Json -Depth 6
  try {
    $r = Invoke-RestMethod -Uri "$($script:McpBase)/call" -Method Post `
      -ContentType 'application/json' -Body $body
  } catch {
    throw "MCP call '$Tool' failed: $($_.Exception.Message)"
  }
  if ($r.isError -or $r.error) { throw "MCP tool '$Tool' error: $($r.error)" }
  return ($r.content | Where-Object { $_.type -eq 'text' } |
    ForEach-Object { $_.text }) -join "`n"
}

# High-level worker functions ----------------------------------------------
function Open-ClawPage  { param([string]$Url,[switch]$NewTab)
  Invoke-ClawMcp -Tool 'open' -ArgsObject @{ url = $Url; new_tab = [bool]$NewTab } }
function Wait-ClawPage   { param([string]$Selector='',[string]$Text='',[int]$Timeout=15)
  Invoke-ClawMcp -Tool 'wait' -ArgsObject @{ selector=$Selector; text=$Text; timeout=$Timeout } }
function Get-ClawState  { Invoke-ClawMcp -Tool 'state' | ConvertFrom-Json }
function Find-ClawElement {
  param([string]$Tag='',[string]$Type='')
  $s = Get-ClawState
  $s.elements | Where-Object {
    ($Tag -eq '' -or $_.tag -eq $Tag) -and ($Type -eq '' -or $_.type -eq $Type)
  } | Select-Object -First 1
}
function Set-ClawText    { param([Parameter(Mandatory)][int]$ElementId,[Parameter(Mandatory)][string]$Text)
  Invoke-ClawMcp -Tool 'input' -ArgsObject @{ element_id=$ElementId; text=$Text } }
function Click-ClawElement { param([Parameter(Mandatory)][int]$ElementId)
  Invoke-ClawMcp -Tool 'click' -ArgsObject @{ element_id=$ElementId } }
function Scroll-ClawPage { param([int]$Amount=500) Invoke-ClawMcp -Tool 'scroll' -ArgsObject @{ amount=$Amount } }
function Get-ClawTabs   { Invoke-ClawMcp -Tool 'tabs_list' | ConvertFrom-Json }
function Capture-ClawShot {
  param([string]$OutPath='',[switch]$FullPage)
  $txt = Invoke-ClawMcp -Tool 'screenshot' -ArgsObject @{ full_page=[bool]$FullPage }
  if ($OutPath -and $txt -match '^[A-Za-z0-9+/=\r\n]+$') {
    $bytes = [Convert]::FromBase64String(($txt -replace '\s',''))
    [IO.File]::WriteAllBytes($OutPath, $bytes)
    return "saved $OutPath ($($bytes.Length) bytes)"
  }
  return "screenshot content length = $($txt.Length) chars"
}

# Demo / self-test ----------------------------------------------------------
if ($Demo) {
  Write-Host "== Clawbrowser MCP worker self-test ==" -ForegroundColor Cyan
  Write-Host "open httpbin form..."
  Open-ClawPage -Url 'https://httpbin.org/forms/post' | Out-Null
  Wait-ClawPage -Selector 'form' | Out-Null
  $g = Get-ClawState
  Write-Host "page: $($g.page.url) | elements: $($g.elements.Count)"
  $cust = Find-ClawElement -Tag 'input'
  $btn = Find-ClawElement -Tag 'button'
  Write-Host "fill + submit (input $($cust.id) -> button $($btn.id))..."
  Set-ClawText -ElementId $cust.id -Text 'Worker Ada' | Out-Null
  Click-ClawElement -ElementId $btn.id | Out-Null
  Start-Sleep -Seconds 2
  $g2 = Get-ClawState
  Write-Host "after submit: $($g2.page.url)"
  $shot = Join-Path $env:TEMP 'claw_worker_demo.png'
  Write-Host (Capture-ClawShot -OutPath $shot)
  Write-Host "tabs: $((Get-ClawTabs).tabs.Count)"
  Write-Host "== self-test done ==" -ForegroundColor Green
}
