import os

files = ['public/js/history.js', 'public/js/agent.js', 'public/js/composer.js', 'public/js/imagegen.js', 'public/js/rendering.js']

replacements = [
    # history.js specific
    ("matchedCard.querySelector('.tool-name-badge')", "matchedCard.querySelector('.chatgpt-tool-name')"),
    ("textContent.replace(/^⚡\\\\s*/, '')", "textContent.replace(/^⚡\\\\s*/, '')"),
    
    # General old -> new mappings
    ("message-row message-assistant", "chatgpt-message assistant"),
    ("message-row message-user", "chatgpt-message user"),
    ("class=\"bubble-body\"><div class=\"bubble-text\"", "class=\"chatgpt-bubble\"><div class=\"chatgpt-bubble-content\""),
    ("class=\"bubble-body\">", "class=\"chatgpt-bubble\""),
    ("class=\"bubble-text\"", "class=\"chatgpt-bubble-content\""),
    ("querySelector('.bubble-text')", "querySelector('.chatgpt-bubble-content')"),
    ("querySelector('.bubble-body')", "querySelector('.chatgpt-bubble')"),
    ("class=\"thinking-box collapsed\"", "class=\"chatgpt-thinking collapsed\""),
    ("class=\"thinking-header\"", "class=\"chatgpt-thinking-header\""),
    ("class=\"thinking-title\"", "class=\"chatgpt-thinking-title\""),
    ("class=\"thinking-brain-icon\"", "class=\"chatgpt-thinking-brain\""),
    ("class=\"thinking-label\"", "class=\"chatgpt-thinking-label\""),
    ("class=\"thinking-timer\"", "class=\"chatgpt-thinking-timer\""),
    ("class=\"thinking-content\"", "class=\"chatgpt-thinking-content\""),
    ("class=\"tool-card\"", "class=\"chatgpt-tool-card\""),
    ("class=\"tool-header\"", "class=\"chatgpt-tool-header\""),
    ("class=\"tool-body\"", "class=\"chatgpt-tool-body\""),
    ("class=\"tool-name-badge\"", "class=\"chatgpt-tool-name\""),
    ("class=\"tool-status\"", "class=\"chatgpt-tool-status\""),
    ("class=\"tool-action-pill\"", "class=\"chatgpt-tool-action-pill\""),
    ("class=\"bubble-copy-btn\"", "class=\"chatgpt-bubble-copy\""),
    ("injected-tag-badge", "chatgpt-injected-tag-badge"),
]

for filepath in files:
    if not os.path.exists(filepath):
        print(f"SKIP: {filepath} not found")
        continue
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    original = content
    for old, new in replacements:
        content = content.replace(old, new)
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        print(f"UPDATED: {filepath}")
    else:
        print(f"NO CHANGE: {filepath}")

print("\nDone.")
