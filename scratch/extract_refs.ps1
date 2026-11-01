$ErrorActionPreference = 'SilentlyContinue'
$js = Get-Content 'public/app.js' -Raw
$html = Get-Content 'public/index.html' -Raw

# 1. All getElementById / querySelector('#...') ids
$idMatches = [regex]::Matches($js, "getElementById\('([^']+)'\)|querySelector\('#([^']+)'\)")
$jsIds = @()
foreach ($m in $idMatches) {
  if ($m.Groups[1].Value) { $jsIds += $m.Groups[1].Value } else { $jsIds += $m.Groups[2].Value }
}
$htmlIds = [regex]::Matches($html, 'id="([^"]+)"') | ForEach-Object { $_.Groups[1].Value }

Write-Host "=== JS ids MISSING from HTML (dynamic/injected, expected): ==="
$jsIds | Where-Object { $_ -notin $htmlIds } | Sort-Object -Unique

Write-Host ""
Write-Host "=== querySelector / querySelectorAll class+attr selectors: ==="
$sels = [regex]::Matches($js, "querySelectorAll\('([^']+)'\)|querySelector\('([^']+)'\)") | ForEach-Object { if ($_.Groups[1].Value) { $_.Groups[1].Value } else { $_.Groups[2].Value } }
$sels | Where-Object { $_ -notmatch '^#' } | Sort-Object -Unique

Write-Host ""
Write-Host "=== className assignments in JS: ==="
$cls = [regex]::Matches($js, "className\s*=\s*'([^']+)'") | ForEach-Object { $_.Groups[1].Value }
$cls | Sort-Object -Unique

Write-Host ""
Write-Host "=== classList toggles in JS: ==="
$cl = [regex]::Matches($js, "classList\.(?:add|remove|toggle)\('([^']+)'\)") | ForEach-Object { $_.Groups[1].Value }
$cl | Sort-Object -Unique
