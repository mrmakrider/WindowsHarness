$path = 'public/js/composer.js'
$content = Get-Content $path -Raw
$content = $content -replace '\.bubble-text\)', '.chatgpt-bubble-content)'
$content = $content -replace 'class="bubble-body"><div class="bubble-text"', 'class="chatgpt-bubble"><div class="chatgpt-bubble-content"'
Set-Content $path $content
Write-Host "Done. Remaining bubble-text: " ($content -split 'bubble-text').Length
