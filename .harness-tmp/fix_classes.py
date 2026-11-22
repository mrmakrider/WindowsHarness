import sys

path = 'public/js/composer.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

# Replace all old class references with new chatgpt classes
content = content.replace("message-row message-assistant", "chatgpt-message assistant")
content = content.replace(".bubble-text')", ".chatgpt-bubble-content')")
content = content.replace('class="bubble-body"><div class="bubble-text"', 'class="chatgpt-bubble"><div class="chatgpt-bubble-content"')

with open(path, 'w', encoding='utf-8') as f:
    f.write(content)

print("Done")
print("Remaining bubble-text:", content.count("bubble-text"))
print("Remaining bubble-body:", content.count("bubble-body"))
print("Remaining message-row:", content.count("message-row"))
