const http = require('http');

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, data }));
    }).on('error', reject);
  });
}

async function run() {
  console.log('Testing Windows Harness History System...');
  
  // 1. Check index.html
  const htmlRes = await fetchUrl('http://127.0.0.1:38888/');
  console.log('1. Index.html HTTP Status:', htmlRes.status);
  console.log('   - Has history tab button:', htmlRes.data.includes('data-tab="history"'));
  console.log('   - Has history panel section:', htmlRes.data.includes('id="panel-history"'));
  console.log('   - Has history list grid:', htmlRes.data.includes('id="historyTabListContainer"'));
  console.log('   - Has history badge:', htmlRes.data.includes('id="historySessionsCountBadge"'));

  // 2. Check app.js
  const appJsRes = await fetchUrl('http://127.0.0.1:38888/app.js');
  console.log('2. App.js HTTP Status:', appJsRes.status);
  console.log('   - Has loadHistoryTab:', appJsRes.data.includes('loadHistoryTab'));
  console.log('   - Has renderHistoryTabSessions:', appJsRes.data.includes('renderHistoryTabSessions'));
  console.log('   - Has setupHistoryTab:', appJsRes.data.includes('setupHistoryTab'));
  console.log('   - Has resumeArchivedSession:', appJsRes.data.includes('resumeArchivedSession'));

  // 3. Check /api/sessions endpoint
  const sessionsRes = await fetchUrl('http://127.0.0.1:38888/api/sessions');
  console.log('3. Sessions API HTTP Status:', sessionsRes.status);
  const sessions = JSON.parse(sessionsRes.data);
  console.log('   - Total saved sessions in history:', sessions.length);
  if (sessions.length > 0) {
    console.log('   - Latest session title:', sessions[0].title);
    console.log('   - Latest session id:', sessions[0].id);
    console.log('   - Latest session messages count:', sessions[0].messages ? sessions[0].messages.length : 0);
  }
}

run().catch(console.error);
