const fs = require('fs');
let c = fs.readFileSync('public/js/composer.js', 'utf8');
c = c.replace(/message-row message-assistant/g, 'chatgpt-message assistant');
c = c.replace(/\.bubble-text\)/g, '.chatgpt-bubble-content)');
c = c.replace(/class="bubble-body"><div class="bubble-text"/g, 'class="chatgpt-bubble"><div class="chatgpt-bubble-content"');
fs.writeFileSync('public/js/composer.js', c);
console.log('Done');
