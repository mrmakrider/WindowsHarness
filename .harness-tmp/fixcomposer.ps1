$path = 'public/js/composer.js'
$content = Get-Content $path -Raw

# Replace all old class references with new chatgpt classes
$content = $content -replace 'message-row message-assistant', 'chatgpt-message assistant'
$content = $content -replace 'class="bubble-body"><div class="bubble-text"', 'class="chatgpt-bubble"><div class="chatgpt-bubble-content"'
$content = $content -replace 'querySelector\(\'\.bubble-text\'\)', "querySelector('.chatgpt-bubble-content')"
$content = $content -replace 'querySelector\(\"\.bubble-text\"\)', "querySelector('.chatgpt-bubble-content')"

Set-Content $path $content
Write-Host "Replacements done"