path = 'public/js/history.js'
with open(path, 'rb') as f:
    content = f.read()

content = content.replace(b'.tool-name-badge', b'.chatgpt-tool-name')

with open(path, 'wb') as f:
    f.write(content)

print('Done')
