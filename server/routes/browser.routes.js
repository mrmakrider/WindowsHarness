/**
 * routes/browser.routes.js
 *
 * Dedicated Browser endpoints (ported from AndroidHarness repowiki/42), extracted
 * from server/index.js. browserController, cookieImporter and configManager are
 * module-level singletons imported directly; toolRegistry is an instance
 * constructed inside server/index.js and is injected.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { browserController } from '../browser/browserController.js';
import * as cookieImporter from '../browser/cookieImport.js';
import { configManager } from '../config.js';

export function createBrowserRouter({ toolRegistry }) {
  const router = Router();

  router.get('/state', (req, res) => {
    const latestPath = path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
    res.json({
      ...browserController.latestState,
      hasScreenshot: fs.existsSync(latestPath),
    });
  });

  router.get('/preview', (req, res) => {
    if (browserController.lastFrameData) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Content-Type', 'image/jpeg');
      return res.send(Buffer.from(browserController.lastFrameData, 'base64'));
    }
    const latestPath = path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
    if (fs.existsSync(latestPath)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Content-Type', 'image/png');
      return res.sendFile(latestPath);
    }
    // Return 1x1 transparent png placeholder if no screenshot captured yet
    const blankPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64',
    );
    res.setHeader('Content-Type', 'image/png');
    res.send(blankPng);
  });

  router.get('/logs', (req, res) => {
    res.json({ logs: browserController.consoleLogs });
  });

  router.post('/navigate', async (req, res) => {
    try {
      const result = await browserController.navigate(req.body.url);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/new-tab', async (req, res) => {
    try {
      const result = await browserController.openNewTab(req.body.url);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/tabs', async (req, res) => {
    try {
      res.json(await browserController.listTabs());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/switch-tab', async (req, res) => {
    try {
      res.json(await browserController.switchToTab(req.body.index));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/close-tab', async (req, res) => {
    try {
      res.json(await browserController.closeTab(req.body.index));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/click', async (req, res) => {
    try {
      const result = await browserController.click({ id: req.body.id, selector: req.body.selector });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/back', async (req, res) => {
    try {
      const result = await browserController.back();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/forward', async (req, res) => {
    try {
      const result = await browserController.forward();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/refresh', async (req, res) => {
    try {
      const result = await browserController.refresh();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/screenshot', async (req, res) => {
    try {
      const result = await browserController.screenshot();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/mode', (req, res) => {
    res.json({ headless: browserController.isHeadless });
  });

  router.post('/mode', async (req, res) => {
    try {
      const headless = req.body.headless !== false;
      const result = await browserController.setHeadlessMode(headless);
      configManager.saveSettings({ browserHeadless: headless });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Cookie import from the user's real Edge/Chrome profile.
  router.get('/cookies/stores', (req, res) => {
    try {
      const stores = cookieImporter.findCookieStores();
      res.json({ stores });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/cookies/import', async (req, res) => {
    try {
      const { domains } = req.body || {};
      await browserController.ensureBrowser();
      const result = await cookieImporter.importCookiesIntoController(browserController, { domains });
      res.json({ success: true, ...result });
    } catch (err) {
      // A locked source browser is a recoverable condition, not a server fault — 409.
      const locked = /locked|running|could not read|close edge/i.test(String(err.message));
      res.status(locked ? 409 : 500).json({ error: err.message });
    }
  });

  // Interactive Browser Viewport Endpoints
  router.post('/click-coords', async (req, res) => {
    try {
      const { x, y, button, clickCount } = req.body;
      const result = await browserController.clickCoords({ x, y, button, clickCount });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/mouse', async (req, res) => {
    try {
      const result = await browserController.dispatchMouseEvent(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/mouse-move', async (req, res) => {
    try {
      const result = await browserController.humanMouseMove(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/drag', async (req, res) => {
    try {
      const result = await browserController.drag(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/wait-popup', async (req, res) => {
    try {
      const result = await browserController.waitForNewTab(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/oauth-approve', async (req, res) => {
    try {
      const result = await browserController.approveOAuth(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/key-event', async (req, res) => {
    try {
      const result = await browserController.dispatchKeyEvent(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/paste', async (req, res) => {
    try {
      const result = await browserController.pasteText(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/selection', async (req, res) => {
    try {
      const result = await browserController.getSelection();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/viewport', async (req, res) => {
    try {
      const { width, height } = req.body;
      const result = await browserController.setViewport({ width, height });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/screencast/start', async (req, res) => {
    try {
      const result = await browserController.startScreencast(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/screencast/stop', async (req, res) => {
    try {
      const result = await browserController.stopScreencast();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/frame', (req, res) => {
    if (browserController.lastFrameData) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Content-Type', 'image/jpeg');
      return res.send(Buffer.from(browserController.lastFrameData, 'base64'));
    }
    res.redirect('/api/browser/preview');
  });

  router.post('/type', async (req, res) => {
    try {
      const { text, pressEnter } = req.body;
      const result = await browserController.typeText({ text, pressEnter });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/scroll', async (req, res) => {
    try {
      const { direction, amount } = req.body;
      const result = await browserController.scroll({ direction, amount });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/select', async (req, res) => {
    try {
      const { id, selector, value } = req.body;
      const result = await browserController.selectOption({ id, selector, value });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/key', async (req, res) => {
    try {
      const { keys } = req.body;
      const result = await browserController.keyCombination({ keys });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/text', async (req, res) => {
    try {
      const { selector, include_links, max_length } = req.query;
      const result = await browserController.getText({
        selector,
        include_links: include_links !== 'false',
        max_length: max_length ? Number(max_length) : 8000,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/proxy', async (req, res) => {
    const target = req.query.url;
    if (!target || !target.startsWith('http')) return res.status(400).send('Invalid url');
    try {
      const fetchResp = await fetch(target, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      let html = await fetchResp.text();
      const baseTag = `<base href="${target}">`;
      html = html.replace(/<head>/i, `<head>${baseTag}`);
      // Strip meta CSP tags from the proxied HTML to allow evaluation and rendering
      html = html.replace(/<meta[^>]*http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '');
      res.removeHeader('X-Frame-Options');
      res.removeHeader('Content-Security-Policy');
      res.setHeader(
        'Content-Security-Policy',
        "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval' blob:; style-src * 'unsafe-inline';",
      );
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(html);
    } catch (e) {
      res.status(500).send(`Proxy error: ${e.message}`);
    }
  });

  return router;
}
