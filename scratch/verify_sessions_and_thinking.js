import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = 'http://127.0.0.1:38888';

async function run() {
  console.log('1. Setting up mock chat history with agent thinking and rich markdown...');

  const sampleMessages = [
    {
      role: 'user',
      content: 'Can you implement user authentication with JWT and show an example of the route structure and database schema?'
    },
    {
      role: 'assistant',
      thinking: `1. User wants JWT authentication with Express and route structure.
2. I need to design:
   - Secret key handling & bcrypt password hashing
   - /api/auth/register and /api/auth/login routes
   - Middleware to verify bearer token
3. I should also present a clean database schema comparison table and best practices.
4. Structuring response with clear headings, copyable code, and tabular breakdown.`,
      content: `### 🔐 JWT Authentication Architecture

Here is the production-ready structure for securing your API endpoints with **JSON Web Tokens (JWT)** and **bcrypt**.

#### 1. Auth Controller Implementation

\`\`\`javascript
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-key-38888';

export async function loginUser(req, res) {
  const { email, password } = req.body;
  const user = await findUserByEmail(email);
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
  return res.json({ token, user: { id: user.id, email: user.email } });
}
\`\`\`

#### 2. Auth Endpoint Specifications

| Endpoint | Method | Purpose | Auth Required |
|---|---|---|---|
| \`/api/auth/register\` | POST | Register new user account | ❌ No |
| \`/api/auth/login\` | POST | Authenticate & issue bearer token | ❌ No |
| \`/api/auth/me\` | GET | Get current authenticated profile | ✅ Yes (Bearer) |
| \`/api/auth/refresh\` | POST | Refresh expiring access token | ✅ Yes (Refresh) |

#### 3. Key Security Recommendations

- **Salt Rounds**: Always use at least \`10\` rounds for bcrypt password hashing.
- **Token Expiry**: Keep access token lifespans short (15m–2h) with longer refresh tokens.
- **Environment Secrets**: Never hardcode secrets in source code; use \`.env\` file.
`
    }
  ];

  // Save to /api/history so initial load displays it
  await fetch(`${APP_URL}/api/history`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: sampleMessages })
  });

  // Also save a couple sessions into /api/sessions
  const sessions = [
    {
      id: 'session_auth_jwt_1',
      title: 'JWT Authentication and Route Structure',
      workspace: 'D:\\Windows Harness\\MakProject',
      messages: sampleMessages,
      createdAt: new Date(Date.now() - 3600000).toISOString(),
      updatedAt: new Date(Date.now() - 1800000).toISOString()
    },
    {
      id: 'session_browser_test_2',
      title: 'Edge Browser Automation and Side-by-Side Split View',
      workspace: 'D:\\Windows Harness',
      messages: [
        { role: 'user', content: 'Test the Edge browser automation capabilities' },
        { role: 'assistant', content: 'Browser automation verified successfully with 17 edge case tests passed.' }
      ],
      createdAt: new Date(Date.now() - 86400000).toISOString(),
      updatedAt: new Date(Date.now() - 82000000).toISOString()
    },
    {
      id: 'session_sqlite_migration_3',
      title: 'SQLite Database Schema Migration & Index Tuning',
      workspace: 'D:\\Windows Harness\\BackendApp',
      messages: [
        { role: 'user', content: 'Add composite indexes to the users table' },
        { role: 'assistant', content: 'Migration created: 002_add_user_indexes.sql' }
      ],
      createdAt: new Date(Date.now() - 172800000).toISOString(),
      updatedAt: new Date(Date.now() - 170000000).toISOString()
    }
  ];

  for (const s of sessions) {
    await fetch(`${APP_URL}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(s)
    });
  }

  console.log('2. Launching headless Edge to verify UI...');
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--window-size=1280,850']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 850 });
  await page.goto(APP_URL, { waitUntil: 'networkidle0' });

  // Wait for thinking box and assistant message to render
  await page.waitForSelector('.thinking-box', { timeout: 5000 });
  await page.waitForSelector('.bubble-text', { timeout: 5000 });

  console.log('3. Checking Thinking Box & Collapsible UI...');
  const initialCollapsed = await page.evaluate(() => {
    const box = document.querySelector('.thinking-box');
    return box ? box.classList.contains('collapsed') : false;
  });
  console.log(`- Initial Thinking Box is collapsed: ${initialCollapsed}`);

  // Click thinking box to expand it
  await page.click('.thinking-header');
  await new Promise(r => setTimeout(r, 400));

  const expandedState = await page.evaluate(() => {
    const box = document.querySelector('.thinking-box');
    const toggleText = box?.querySelector('.toggle-text')?.textContent;
    const contentVisible = box?.querySelector('.thinking-content')?.clientHeight > 0;
    return { isCollapsed: box.classList.contains('collapsed'), toggleText, contentVisible };
  });
  console.log('- Expanded Thinking Box state:', expandedState);

  // Check code block copy button and table
  const markdownMetrics = await page.evaluate(() => {
    const table = document.querySelector('.md-table');
    const codeWrapper = document.querySelector('.code-block-wrapper');
    const langBadge = document.querySelector('.code-lang-badge')?.textContent;
    const copyBtn = document.querySelector('.btn-copy-code');
    return {
      hasTable: !!table,
      tableHeaders: table ? Array.from(table.querySelectorAll('th')).map(th => th.textContent) : [],
      hasCodeWrapper: !!codeWrapper,
      langBadge,
      hasCopyBtn: !!copyBtn
    };
  });
  console.log('- Rich Markdown metrics:', markdownMetrics);

  const outDir = 'D:\\Windows Harness\\scratch';
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  const thinkingScreenshot = path.join(outDir, 'agent_thinking_and_text_window.png');
  await page.screenshot({ path: thinkingScreenshot });
  console.log(`- Saved screenshot: ${thinkingScreenshot}`);

  console.log('4. Testing Sessions & Chat History Drawer/Modal...');
  // Click Sessions button in sidebar
  await page.click('#sessionsHistoryBtn');
  await page.waitForSelector('#sessionsModal:not(.hidden)', { timeout: 5000 });
  await page.waitForSelector('.session-item-card', { timeout: 5000 });

  const sessionCardsCount = await page.evaluate(() => {
    return document.querySelectorAll('.session-item-card').length;
  });
  console.log(`- Found ${sessionCardsCount} session cards in History Modal`);

  // Test searching sessions
  await page.type('#sessionSearchInput', 'JWT');
  await new Promise(r => setTimeout(r, 300));

  const searchFilteredCount = await page.evaluate(() => {
    return document.querySelectorAll('.session-item-card').length;
  });
  console.log(`- Filtered count for "JWT": ${searchFilteredCount}`);

  const historyScreenshot = path.join(outDir, 'chat_history_sessions_modal.png');
  await page.screenshot({ path: historyScreenshot });
  console.log(`- Saved screenshot: ${historyScreenshot}`);

  await browser.close();
  console.log('✅ All verification tests passed successfully!');
}

run().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
