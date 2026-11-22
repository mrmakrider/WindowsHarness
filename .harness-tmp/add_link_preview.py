path = 'public/js/rendering.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

# Find the insertion point - after source citation cards block, before '// 13. Horizontal Rule'
marker = "// 13. Horizontal Rule"

idx = content.find(marker)
print('Found marker:', idx > -1)
if idx > -1:
    insert = '''  // 12c. Link Preview Cards (ChatGPT-style link previews)
  // Detect standalone URLs on their own line and enrich them
  html = html.replace(/\\n(https?:\\/\\/[^\\s<]+)\\n/gm, (match, url) => {
    const token = `%%%LINK_PREVIEW_${Date.now()}_${Math.random().toString(36).slice(2)}%%%`;
    window.__pendingLinkPreviews = window.__pendingLinkPreviews || [];
    window.__pendingLinkPreviews.push({ token, url });
    return `\\n${token}\\n`;
  });

'''

    new_content = content[:idx] + insert + content[idx:]
    with open(path, 'w', encoding='utf-8') as f:
        f.write(new_content)
    print('Inserted link preview code')
else:
    print('Marker not found')
