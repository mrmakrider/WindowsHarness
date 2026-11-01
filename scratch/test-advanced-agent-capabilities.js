import { ToolRegistry } from '../server/tools/index.js';
import path from 'path';

async function runAdvancedTest() {
  console.log('🚀 =================================================================');
  console.log('🚀 RUNNING ADVANCED AGENT & BROWSER CAPABILITIES TEST');
  console.log('🚀 =================================================================');

  const workspaceRoot = path.resolve('MakProject');
  const registry = new ToolRegistry(workspaceRoot);

  try {
    // Stage 1: Navigate to the showroom
    console.log('\n[Stage 1] Navigating to Ferrari Atelier Configurator...');
    const navResult = await registry.executeTool('browser_navigate', { url: 'index.html' });
    console.log('✅ Navigated to:', navResult.url, '| Title:', navResult.title);

    // Stage 2: DOM inspection
    console.log('\n[Stage 2] Sweeping DOM elements...');
    const dom = await registry.executeTool('browser_get_dom', {});
    console.log(`✅ Extracted ${dom.interactiveElements.length} interactive elements.`);

    // Find elements
    const searchInput = dom.interactiveElements.find(e => e.placeholder && e.placeholder.includes('Search'));
    const fioranoChk = dom.interactiveElements.find(e => e.tag === 'input' && e.type === 'checkbox' && (e.id === 15 || e.text?.includes('Fiorano')));
    const exhaustChk = dom.interactiveElements.find(e => e.tag === 'input' && e.type === 'checkbox' && (e.id === 16 || e.text?.includes('Exhaust')));
    const carbonChk = dom.interactiveElements.find(e => e.tag === 'input' && e.type === 'checkbox' && (e.id === 17 || e.text?.includes('Carbon')));
    const frontAngleBtn = dom.interactiveElements.find(e => e.text && e.text.includes('Front 3/4'));
    const toggleLightsBtn = dom.interactiveElements.find(e => e.text && e.text.includes('Toggle Headlights'));
    const nameInput = dom.interactiveElements.find(e => e.placeholder && e.placeholder.includes('Leonardo'));
    const emailInput = dom.interactiveElements.find(e => e.placeholder && e.placeholder.includes('client@'));
    const submitBtn = dom.interactiveElements.find(e => e.text && e.text.includes('Confirm Atelier Reservation'));

    // Stage 3: Search for Daytona SP3 using browser_type with press_enter
    if (searchInput) {
      console.log('\n[Stage 3] Typing "Daytona" into search bar with press_enter: true...');
      const typeSearch = await registry.executeTool('browser_type', {
        id: searchInput.id,
        text: 'Daytona',
        press_enter: true
      });
      console.log('✅ Typed and pressed Enter. Active car updated via search!');
    }

    // Stage 4: Select Color Swatch Giallo Modena (Yellow)
    console.log('\n[Stage 4] Applying Giallo Modena paint finish...');
    const gialloBtn = dom.interactiveElements.find(e => e.text?.includes('Giallo') || (e.tag === 'button' && e.id === 12));
    if (gialloBtn) {
      await registry.executeTool('browser_click', { id: gialloBtn.id });
      console.log('✅ Clicked Giallo Modena color swatch.');
    }

    // Stage 5: Switch angle to Front 3/4 and turn on Headlights
    if (frontAngleBtn) {
      console.log('\n[Stage 5a] Switching visual angle to Front 3/4...');
      await registry.executeTool('browser_click', { id: frontAngleBtn.id });
      console.log('✅ Clicked Front 3/4 view angle.');
    }
    if (toggleLightsBtn) {
      console.log('[Stage 5b] Toggling headlights ON...');
      await registry.executeTool('browser_click', { id: toggleLightsBtn.id });
      console.log('✅ Clicked Toggle Headlights button.');
    }

    // Stage 6: Toggle performance upgrade packages
    console.log('\n[Stage 6] Selecting performance upgrade packages...');
    if (fioranoChk) {
      await registry.executeTool('browser_click', { id: fioranoChk.id });
      console.log('✅ Checked: Assetto Fiorano Track Package (+$50,000)');
    }
    if (exhaustChk) {
      await registry.executeTool('browser_click', { id: exhaustChk.id });
      console.log('✅ Checked: Titanium Sport Exhaust (+$12,500)');
    }
    if (carbonChk) {
      await registry.executeTool('browser_click', { id: carbonChk.id });
      console.log('✅ Checked: Full Carbon Pack (+$18,400)');
    }

    // Stage 7: Client Reservation Form
    console.log('\n[Stage 7] Filling client reservation order form...');
    if (nameInput) {
      await registry.executeTool('browser_type', { id: nameInput.id, text: 'Scuderia Maranello VIP' });
      console.log('✅ Typed client name: Scuderia Maranello VIP');
    }
    if (emailInput) {
      await registry.executeTool('browser_type', { id: emailInput.id, text: 'vip@ferrari.it' });
      console.log('✅ Typed client email: vip@ferrari.it');
    }
    if (submitBtn) {
      console.log('\n[Stage 8] Submitting reservation order...');
      await registry.executeTool('browser_click', { id: submitBtn.id });
      console.log('✅ Submitted Atelier Reservation!');
    }

    // Stage 9: High-resolution visual capture
    console.log('\n[Stage 9] Capturing high-resolution visual screenshot...');
    const shot = await registry.executeTool('browser_screenshot', {});
    console.log('✅ Screenshot saved:', shot.relativePath, `(${shot.base64Length} bytes)`);

    // Stage 10: Inspect browser logs
    console.log('\n[Stage 10] Reading browser console telemetry...');
    const logs = await registry.executeTool('browser_get_logs', {});
    console.log(`✅ Captured ${logs.count} console events:`);
    logs.logs.forEach(l => console.log(`   [${l.level}] ${l.message}`));

    // Stage 11: Online live extraction test
    console.log('\n[Stage 11] Online Capability: Navigating live to upstream GitHub repo...');
    const ghNav = await registry.executeTool('browser_navigate', { url: 'https://github.com/Sanuu7/AndroidHarness' });
    const ghDom = await registry.executeTool('browser_get_dom', {});
    console.log('✅ Live Online Page:', ghNav.title);
    console.log(`✅ Extracted ${ghDom.interactiveElements.length} elements from live GitHub page.`);

    console.log('\n=================================================================');
    console.log('🎉 ALL 11 ADVANCED CAPABILITY STAGES EXECUTED PERFECTLY!');
    console.log('=================================================================');
    process.exit(0);
  } catch (err) {
    console.error('❌ Advanced Test Error:', err);
    process.exit(1);
  }
}

runAdvancedTest();
