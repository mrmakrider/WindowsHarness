$ErrorActionPreference = 'SilentlyContinue'
$js = Get-Content 'public/app.js' -Raw

# innerHTML template class= references (double quotes inside JS strings)
Write-Host "=== class=\"...\" inside JS strings ==="
$cls = [regex]::Matches($js, 'class="([^"]+)"') | ForEach-Object { $_.Groups[1].Value -split '\s+' } | Where-Object { $_ } | Sort-Object -Unique
$cls

Write-Host ""
Write-Host "=== class='...' inside JS strings ==="
$cls2 = [regex]::Matches($js, "class='([^']+)'") | ForEach-Object { $_.Groups[1].Value -split '\s+' } | Where-Object { $_ } | Sort-Object -Unique
$cls2

Write-Host ""
Write-Host "=== toggle split mode function + isSplitModeActive ==="
Select-String -Path 'public/app.js' -Pattern "function toggleSplitMode|isSplitModeActive|splitMode" | Select-Object -First 20 | ForEach-Object { "$($_.LineNumber): $($_.Line.Trim())" }
