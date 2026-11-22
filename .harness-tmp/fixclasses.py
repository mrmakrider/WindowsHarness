path = 'public/js/composer.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

# Replace all remaining old class references - handle both patterns
content = content.replace(".bubble-text').innerHTML", ".chatgpt-bubble-content').innerHTML")
content = content.replace(".bubble-text).innerHTML", ".chatgpt-bubble-content).innerHTML")

remaining = content.count('bubble-text') + content.count('bubble-body') + content.count('message-row')
with open(path, 'w', encoding='utf-8') as f:
    f.write(content)

print(f'Done. Remaining old class refs: {remaining}')
