$path = 'public/js/agent.js'
$content = Get-Content $path -Raw

# Replace innerHTML for injected user message
$content = $content -replace '<div class="bubble-body">', '<div class="chatgpt-bubble">'
$content = $content -replace '<div class="injected-tag-badge">⚡ Sent to active agent run</div>\n      <div class="bubble-text">', '<div class="chatgpt-tag-badge">⚡ Sent to active agent run</div>\n      <div class="chatgpt-bubble-content">'
$content = $content -replace '</div>\n    </div>\n  `;', '</div>\n      <div class="chatgpt-bubble-meta">' + (Get-Date).ToString('HH:mm') + '</div>\n    </div>\n  `;'

# Replace className for user messages
$content = $content -replace "row.className = 'message-row message-user message-user-injected';", "row.className = 'chatgpt-message user';"

Set-Content $path $content
Write-Host "Done"