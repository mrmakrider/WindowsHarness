import { ToolRegistry } from '../server/tools/index.js';
import path from 'path';

async function runEdgeCasesAndOnlineTests() {
  console.log('🧪 ==============================================================');
  console.log('🧪 STARTING AGENT EDGE CASES & LIVE ONLINE BROWSER TEST BATTERY');
  console.log('🧪 ==============================================================');

  const workspaceRoot = path.resolve('MakProject');
  const registry = new ToolRegistry(workspaceRoot);
  let totalTests = 0;
  let passedTests = 0;

  function assert(condition, testName, detail = '') {
    totalTests++;
    if (condition) {
      passedTests++;
      console.log(`✅ [PASS] ${testName} ${detail ? '(' + detail + ')' : ''}`);
    } else {
      console.error(`❌ [FAIL] ${testName} ${detail ? '(' + detail + ')' : ''}`);
    }
  }

  try {
    // -------------------------------------------------------------
    // TEST 1: Live Online Navigation to GitHub Upstream Repo
    // -------------------------------------------------------------
    console.log('\n--- 1. Testing Live Online Navigation to GitHub Upstream Repo ---');
    const ghNav = await registry.executeTool('browser_navigate', {
      url: 'https://github.com/Sanuu7/AndroidHarness'
    });
    assert(ghNav.success === true, 'GitHub Navigation Success', ghNav.url);
    assert(ghNav.title.includes('AndroidHarness'), 'GitHub Page Title Correct', ghNav.title);

    // Inspect live DOM
    const ghDom = await registry.executeTool('browser_get_dom', {});
    assert(ghDom.interactiveElements.length > 10, 'GitHub Interactive Elements Extracted', `Count: ${ghDom.interactiveElements.length}`);
    assert(ghDom.summary.includes('AndroidHarness') || ghDom.summary.includes('Sanuu7'), 'GitHub Summary Contains Verified Text');

    // Screenshot GitHub live page
    const ghScreenshot = await registry.executeTool('browser_screenshot', {});
    assert(ghScreenshot.success === true, 'GitHub Live Screenshot Captured', ghScreenshot.relativePath);

    // -------------------------------------------------------------
    // TEST 2: Live Wikipedia Search with Type + Press Enter
    // -------------------------------------------------------------
    console.log('\n--- 2. Testing Live Wikipedia Online Search & Extraction ---');
    const wikiNav = await registry.executeTool('browser_navigate', {
      url: 'https://en.wikipedia.org/wiki/Ferrari_SF90_Stradale'
    });
    assert(wikiNav.success === true, 'Wikipedia SF90 Navigation Success', wikiNav.url);
    assert(wikiNav.title.includes('SF90 Stradale'), 'Wikipedia SF90 Page Title Verified', wikiNav.title);

    // Extract verified specs directly from Wikipedia live DOM
    const wikiDom = await registry.executeTool('browser_get_dom', {});
    const hasV8 = wikiDom.summary.includes('V8') || wikiDom.summary.includes('hybrid') || wikiDom.summary.includes('twin-turbo');
    const hasSpeed = wikiDom.summary.includes('340') || wikiDom.summary.includes('km/h') || wikiDom.summary.includes('mph');
    assert(hasV8, 'Wikipedia SF90 V8 Engine Spec Grounded in DOM');
    assert(hasSpeed, 'Wikipedia SF90 Top Speed Spec Grounded in DOM');

    // -------------------------------------------------------------
    // TEST 3: Edge Case - JavaScript Dialogs (Alert / Confirm / Prompt)
    // -------------------------------------------------------------
    console.log('\n--- 3. Testing Edge Case: JavaScript Alert / Confirm Dialog Auto-handling ---');
    // Injects an alert that would hang unshielded Puppeteer
    const alertEval = await registry.executeTool('browser_eval', {
      code: `window.alert("Windows Harness Edge Test Alert!"); return "Alert triggered";`
    });
    assert(alertEval.success === true, 'Eval Completed Through Native Alert Without Freezing');

    const logsAfterAlert = await registry.executeTool('browser_get_logs', {});
    const dialogLog = logsAfterAlert.logs.find(l => l.message && l.message.includes('Auto-handled alert'));
    assert(!!dialogLog, 'Dialog Auto-handled and Logged', dialogLog?.message);

    // -------------------------------------------------------------
    // TEST 4: Edge Case - Invalid / Unreachable Domain Error Handling
    // -------------------------------------------------------------
    console.log('\n--- 4. Testing Edge Case: Non-existent / Invalid Domain Handling ---');
    const badNav = await registry.executeTool('browser_navigate', {
      url: 'https://invalid-domain-does-not-exist-harness-edge-test.org'
    });
    assert(badNav.error !== undefined, 'Bad Domain Returns Explicit Error Notice', badNav.error);
    assert(typeof badNav.summary === 'string', 'Summary Safely Generated for Failed Domain');

    // -------------------------------------------------------------
    // TEST 5: Edge Case - Deep Viewport Scrolling & Element Indexing
    // -------------------------------------------------------------
    console.log('\n--- 5. Testing Edge Case: Long Page Scroll and Viewport Edge Detection ---');
    // Navigate back to our local Ferrari showroom
    await registry.executeTool('browser_navigate', { url: 'index.html' });
    const scrollDown = await registry.executeTool('browser_scroll', { direction: 'down', amount: 800 });
    assert(scrollDown.success === true, 'Scroll Down Executed', `ScrollY: ${scrollDown.scrollY}px`);

    const scrollUp = await registry.executeTool('browser_scroll', { direction: 'up', amount: 800 });
    assert(scrollUp.success === true, 'Scroll Up Executed', `ScrollY: ${scrollUp.scrollY}px`);

    // -------------------------------------------------------------
    // TEST 6: Edge Case - Keyboard Key Pressing (Enter / Tab / Escape)
    // -------------------------------------------------------------
    console.log('\n--- 6. Testing browser_press_key ---');
    const keyPress = await registry.executeTool('browser_press_key', { key: 'Tab' });
    assert(keyPress.success === true, 'Tab Key Press Dispatched');

    // -------------------------------------------------------------
    // TEST 7: Full Agent End-to-End Online Task Execution
    // -------------------------------------------------------------
    console.log('\n--- 7. Testing Full Agent Loop on Online Research Task ---');
    // Simulate what the agent does:
    // 1. Navigate to online source
    // 2. Extract DOM summary
    // 3. Take screenshot
    // 4. Return confirmed grounded answer
    const taskNav = await registry.executeTool('browser_navigate', {
      url: 'https://github.com/Sanuu7/AndroidHarness'
    });
    const taskDom = await registry.executeTool('browser_get_dom', {});
    const taskShot = await registry.executeTool('browser_screenshot', {});

    const verifiedFacts = {
      repository: 'Sanuu7/AndroidHarness',
      url: taskNav.url,
      pageTitle: taskNav.title,
      interactiveElementsCount: taskDom.interactiveElements.length,
      screenshot: taskShot.relativePath,
      containsPrancingHorseOrAndroid: taskDom.summary.includes('Android') || taskDom.summary.includes('Harness')
    };

    assert(verifiedFacts.containsPrancingHorseOrAndroid, 'Online Task Extracted Grounded Facts from Live Web', JSON.stringify(verifiedFacts));

    console.log('\n==============================================================');
    console.log(`🎯 TEST RESULTS: ${passedTests} / ${totalTests} TESTS PASSED (${Math.round((passedTests/totalTests)*100)}%)`);
    console.log('==============================================================');

    if (passedTests === totalTests) {
      process.exit(0);
    } else {
      process.exit(1);
    }
  } catch (err) {
    console.error('❌ Edge Cases Test Fatal Error:', err);
    process.exit(1);
  }
}

runEdgeCasesAndOnlineTests();
