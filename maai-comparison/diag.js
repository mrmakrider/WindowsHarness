const fs = require('fs');
const path = require('path');
const log = path.join(__dirname, 'diag.log');
fs.writeFileSync(log, 'diag ran ' + new Date().toISOString() + '\n');
console.log('diag done');
