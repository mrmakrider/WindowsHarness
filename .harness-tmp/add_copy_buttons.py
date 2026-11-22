path = 'public/js/agent.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

# 1. Add copy button to user messages
old_user = '''  row.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">${escapeHtml(text)}</div><div class="chatgpt-bubble-meta">${ts}</div></div>`;'''

new_user = '''  row.innerHTML = `<div class="chatgpt-bubble"><button class="chatgpt-bubble-copy" onclick="copyBubbleText(this)" title="Copy message">Copy</button><div class="chatgpt-bubble-content">${escapeHtml(text)}</div><div class="chatgpt-bubble-meta">${ts}</div></div>`;'''

if old_user in content:
    content = content.replace(old_user, new_user)
    print('Added copy button to user messages')
else:
    print('User message pattern not found')

# 2. Add copy button to assistant bubbles
old_assistant = '''  const parent = ensureAssistantBody();
  if (!currentAssistantBubble) {
    currentAssistantBubble = document.createElement('div');
    currentAssistantBubble.className = 'chatgpt-bubble-content';
    parent.appendChild(currentAssistantBubble);
  }'''

new_assistant = '''  const parent = ensureAssistantBody();
  if (!currentAssistantBubble) {
    currentAssistantBubble = document.createElement('div');
    currentAssistantBubble.className = 'chatgpt-bubble-content';
    parent.appendChild(currentAssistantBubble);
    // Add copy button to assistant bubble
    const copyBtn = document.createElement('button');
    copyBtn.className = 'chatgpt-bubble-copy';
    copyBtn.onclick = () => copyBubbleText(copyBtn);
    copyBtn.title = 'Copy message';
    copyBtn.textContent = 'Copy';
    parent.insertBefore(copyBtn, currentAssistantBubble);
  }'''

if old_assistant in content:
    content = content.replace(old_assistant, new_assistant)
    print('Added copy button to assistant messages')
else:
    print('Assistant message pattern not found')

with open(path, 'w', encoding='utf-8') as f:
    f.write(content)

print('Done')
