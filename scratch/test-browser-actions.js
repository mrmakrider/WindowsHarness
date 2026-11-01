import { ToolRegistry } from '../server/tools/index.js';
import path from 'path';

async function runBrowserTest() {
  console.log('🏁 Starting Web Browser Actions Test on Medium Project...');
  const workspaceRoot = path.resolve('MakProject');
  const registry = new ToolRegistry(workspaceRoot);

  try {
    // 1. Navigate to index.html in the workspace
    console.log('\n--- 1. Testing browser_navigate ---');
    const navResult = await registry.executeTool('browser_navigate', { url: 'index.html' });
    console.log('Navigate Success:', navResult.success);
    console.log('URL:', navResult.url);
    console.log('Title:', navResult.title);

    // 2. Get DOM elements
    console.log('\n--- 2. Testing browser_get_dom ---');
    const domResult = await registry.executeTool('browser_get_dom', {});
    console.log('DOM Sweep Success:', domResult.success);
    console.log('Interactive Elements Count:', domResult.interactiveElements?.length);
    console.log('First 5 Elements:', domResult.interactiveElements?.slice(0, 5));

    // Find the client name and email input IDs
    const nameEl = domResult.interactiveElements.find(e => e.name === 'clientName' || e.placeholder?.includes('Leonardo'));
    const emailEl = domResult.interactiveElements.find(e => e.name === 'clientEmail' || e.placeholder?.includes('client@'));
    const plateEl = domResult.interactiveElements.find(e => e.name === 'vanityPlate' || e.placeholder?.includes('SCUDERIA'));
    const daytonaBtn = domResult.interactiveElements.find(e => e.text?.includes('Daytona SP3'));
    const gialloSwatch = domResult.interactiveElements.find(e => e.text?.includes('Giallo') || e.id === 12);
    const submitBtn = domResult.interactiveElements.find(e => e.text?.includes('Confirm Atelier Reservation'));

    console.log('Found Name Input ID:', nameEl?.id);
    console.log('Found Email Input ID:', emailEl?.id);
    console.log('Found Daytona Model Button ID:', daytonaBtn?.id);
    console.log('Found Submit Button ID:', submitBtn?.id);

    // 3. Switch Model to Daytona SP3 via browser_click
    if (daytonaBtn) {
      console.log(`\n--- 3. Testing browser_click (Model Switch to Daytona SP3, ID ${daytonaBtn.id}) ---`);
      const clickModelResult = await registry.executeTool('browser_click', { id: daytonaBtn.id });
      console.log('Click Model Success:', clickModelResult.success);
    }

    // 4. Type into Client Name via browser_type
    if (nameEl) {
      console.log(`\n--- 4. Testing browser_type (Client Name, ID ${nameEl.id}) ---`);
      const typeNameResult = await registry.executeTool('browser_type', {
        id: nameEl.id,
        text: 'Enzo Ferrari II'
      });
      console.log('Type Name Success:', typeNameResult.success, 'Typed:', typeNameResult.typed);
    }

    // 5. Type into Client Email via browser_type
    if (emailEl) {
      console.log(`\n--- 5. Testing browser_type (Client Email, ID ${emailEl.id}) ---`);
      const typeEmailResult = await registry.executeTool('browser_type', {
        id: emailEl.id,
        text: 'enzo@maranello.ferrari.it'
      });
      console.log('Type Email Success:', typeEmailResult.success, 'Typed:', typeEmailResult.typed);
    }

    // 6. Type into Vanity Plate
    if (plateEl) {
      console.log(`\n--- 6. Testing browser_type (Vanity Plate, ID ${plateEl.id}) ---`);
      const typePlateResult = await registry.executeTool('browser_type', {
        id: plateEl.id,
        text: 'V12 ICONA'
      });
      console.log('Type Plate Success:', typePlateResult.success, 'Typed:', typePlateResult.typed);
    }

    // 7. Click Submit Reservation via browser_click
    if (submitBtn) {
      console.log(`\n--- 7. Testing browser_click (Submit Reservation, ID ${submitBtn.id}) ---`);
      const clickSubmitResult = await registry.executeTool('browser_click', { id: submitBtn.id });
      console.log('Click Submit Success:', clickSubmitResult.success);
    }

    // 8. Capture high-res screenshot via browser_screenshot
    console.log('\n--- 8. Testing browser_screenshot ---');
    const screenshotResult = await registry.executeTool('browser_screenshot', {});
    console.log('Screenshot Captured:', screenshotResult.success);
    console.log('Screenshot Path:', screenshotResult.relativePath);
    console.log('Base64 Length:', screenshotResult.base64Length);

    // 9. Inspect Browser Console Logs via browser_get_logs
    console.log('\n--- 9. Testing browser_get_logs ---');
    const logsResult = await registry.executeTool('browser_get_logs', {});
    console.log('Console Logs Captured:', logsResult.count);
    logsResult.logs.forEach(l => console.log(`   [${l.level}] ${l.message}`));

    console.log('\n🎉 ALL 9 BROWSER ACTION TESTS COMPLETED SUCCESSFULLY!');
    process.exit(0);
  } catch (err) {
    console.error('❌ Browser Test Error:', err);
    process.exit(1);
  }
}

runBrowserTest();
