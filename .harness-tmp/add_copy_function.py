path = 'public/js/agent.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

# Add copyBubbleText function after appendUserMessage
marker = 'function ensureAssistantBody() {'
insert = '''// Copy text content from a chat bubble
window.copyBubbleText = function (btn) {
  const bubble = btn.closest('.chatgpt-bubble');
  if (!bubble) return;
  const content = bubble.querySelector('.chatgpt-bubble-content');
  if (!content) return;
  const text = content.textContent || content.innerText || '';
  navigator.clipboard.writeText(text).then(() => {
    const original = btn.textContent;
    btn.textContent = 'Copied!';
    btn.classList.add('copied');
    setTimeout(() => {
      btn.textContent = original;
      btn.classList.remove('copied');
    }, 1500);
  });
};

'''

if marker in content:
    content = content.replace(marker, insert + marker, 1)
    print('Added copyBubbleText function')
else:
    print('Marker not found')

with open(path, 'w', encoding='utf-8') as f:
    f.write(content)

print('Done')
