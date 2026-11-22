$path = 'public/css/chat.css'
$content = Get-Content $path -Raw

$insert = @"

/* Tag badge (e.g. injected/queued messages) */
.chatgpt-tag-badge {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--accent-3);
  margin-bottom: 6px;
  display: block;
}

/* Latest-response marker on the most recent assistant message */
.chatgpt-latest-badge {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--accent-2);
  margin-bottom: 8px;
  display: block;
}

/* AI disclaimer under latest assistant response */
.chatgpt-disclaimer {
  font-size: 11px;
  color: var(--text-3);
  margin-top: 6px;
  margin-bottom: 0;
  text-align: left;
  font-style: italic;
}
@

$marker = '/*
   * ChatGPT-style "Think" indicator
   */'
# Find the thinking indicator comment
$idx = $content.IndexOf('/* ChatGPT-style "Think" indicator */')
if ($idx -ge 0) {
    $content = $content.Insert($idx, $insert)
    Set-Content $path $content
    Write-Host "Inserted CSS classes at index $idx"
} else {
    Write-Host "Marker not found, appending at end"
    Add-Content -Path $path -Value $insert
}