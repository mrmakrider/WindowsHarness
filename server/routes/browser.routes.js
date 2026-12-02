/**
 * routes/browser.routes.js
 *
 * Dedicated Browser endpoints (ported from AndroidHarness repowiki/42), extracted
 * from server/index.js. Scoped to the authenticated user's Playwright context
 * via getBrowserController(req.scope?.dataDir).
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { getBrowserController } from '../browser/browserController.js';
import * as cookieImporter from '../browser/cookieImport.js';
import { configManager, configStore } from '../config.js';
import { isBlockedProxyHost } from '../lib/security.js';

function checkSafeBrowseUrl(rawUrl, { allowAboutBlank = false } = {}) {
  const s = String(rawUrl || '').trim();
  if (allowAboutBlank && (s === 'about:blank' || !s)) return { ok: true };
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { ok: false, error: 'Invalid URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http and https URLs are allowed' };
  }
  const rawHostMatch = s.match(/^https?:\/\/([^/:?#]+)/i);
  const rawHost = rawHostMatch ? rawHostMatch[1].replace(/^\[|\]$/g, '') : parsed.hostname;
  if (isBlockedProxyHost(rawHost) || isBlockedProxyHost(parsed.hostname)) {
    return { ok: false, error: 'Target host is blocked by proxy security policy' };
  }
  return { ok: true, parsed };
}

export function createBrowserRouter({ toolRegistry }) {
  const router = Router();
  const getController = req => getBrowserController(req?.scope?.dataDir, toolRegistry?.workspaceRoot);

  router.get('/state', (req, res) => {
    const ctrl = getController(req);
    const latestPath = ctrl.getLatestScreenshotPath
      ? ctrl.getLatestScreenshotPath()
      : path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
    res.json({
      ...ctrl.latestState,
      hasScreenshot: fs.existsSync(latestPath),
    });
  });

  router.get('/preview', (req, res) => {
    const ctrl = getController(req);
    if (ctrl.lastFrameData) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Content-Type', 'image/jpeg');
      return res.send(Buffer.from(ctrl.lastFrameData, 'base64'));
    }
    const latestPath = ctrl.getLatestScreenshotPath
      ? ctrl.getLatestScreenshotPath()
      : path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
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
    const ctrl = getController(req);
    res.json({ logs: ctrl.consoleLogs });
  });

  router.post('/navigate', async (req, res) => {
    try {
      const check = checkSafeBrowseUrl(req.body?.url, { allowAboutBlank: true });
      if (!check.ok) {
        return res.status(403).json({ error: check.error });
      }
      const ctrl = getController(req);
      const result = await ctrl.navigate(req.body.url);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/open-external', async (req, res) => {
    try {
      const ctrl = getController(req);
      const targetUrl = req.body?.url || (ctrl.page && !ctrl.page.isClosed() ? ctrl.page.url() : ctrl.latestState?.url);
      const check = checkSafeBrowseUrl(targetUrl, { allowAboutBlank: false });
      if (!check.ok) {
        return res.status(403).json({ error: check.error });
      }
      const result = await ctrl.openExternal({ url: targetUrl });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/new-tab', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.openNewTab(req.body.url);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/tabs', async (req, res) => {
    try {
      const ctrl = getController(req);
      res.json(await ctrl.listTabs());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/switch-tab', async (req, res) => {
    try {
      const ctrl = getController(req);
      res.json(await ctrl.switchToTab(req.body.index));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/close-tab', async (req, res) => {
    try {
      const ctrl = getController(req);
      res.json(await ctrl.closeTab(req.body.index));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/click', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.click({
        id: req.body.id,
        selector: req.body.selector,
        button: req.body.button,
        clickCount: req.body.clickCount,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/back', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.back();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/forward', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.forward();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/refresh', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.refresh();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/screenshot', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.screenshot();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/mode', (req, res) => {
    const ctrl = getController(req);
    res.json({ headless: ctrl.isHeadless });
  });

  router.post('/mode', async (req, res) => {
    try {
      const headless = req.body.headless !== false;
      const ctrl = getController(req);
      const result = await ctrl.setHeadlessMode(headless);
      const mgr = req.scope?.dataDir ? configStore.getForUser(req.scope.userId, req.scope.dataDir) : configManager;
      mgr.saveSettings({ browserHeadless: headless });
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
      const ctrl = getController(req);
      await ctrl.ensureBrowser();
      const result = await cookieImporter.importCookiesIntoController(ctrl, { domains });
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
      const ctrl = getController(req);
      const result = await ctrl.clickCoords({ x, y, button, clickCount });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/mouse', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.dispatchMouseEvent(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/mouse-move', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.humanMouseMove(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/drag', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.drag(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/hover', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.hover(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/wheel', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.mouseWheel(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/mouse-button', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.mouseButton(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/wait-popup', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.waitForNewTab(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/oauth-approve', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.approveOAuth(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/key-event', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.dispatchKeyEvent(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/paste', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.pasteText(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/selection', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.getSelection();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/viewport', async (req, res) => {
    try {
      const { width, height } = req.body;
      const ctrl = getController(req);
      const result = await ctrl.setViewport({ width, height });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/screencast/start', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.startScreencast(req.body);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/screencast/stop', async (req, res) => {
    try {
      const ctrl = getController(req);
      const result = await ctrl.stopScreencast();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/frame', (req, res) => {
    const ctrl = getController(req);
    if (ctrl.lastFrameData) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Content-Type', 'image/jpeg');
      return res.send(Buffer.from(ctrl.lastFrameData, 'base64'));
    }
    res.redirect('/api/browser/preview');
  });

  router.post('/type', async (req, res) => {
    try {
      const { text, pressEnter } = req.body;
      const ctrl = getController(req);
      const result = await ctrl.typeText({ text, pressEnter });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/scroll', async (req, res) => {
    try {
      const { direction, amount } = req.body;
      const ctrl = getController(req);
      const result = await ctrl.scroll({ direction, amount });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/select', async (req, res) => {
    try {
      const { id, selector, value } = req.body;
      const ctrl = getController(req);
      const result = await ctrl.selectOption({ id, selector, value });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/key', async (req, res) => {
    try {
      const { keys } = req.body;
      const ctrl = getController(req);
      const result = await ctrl.keyCombination({ keys });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/text', async (req, res) => {
    try {
      const { selector, include_links, max_length } = req.query;
      const ctrl = getController(req);
      const result = await ctrl.getText({
        selector,
        include_links: include_links !== 'false',
        max_length: max_length ? Number(max_length) : 8000,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/readability', async (req, res) => {
    try {
      const ctrl = getController(req);
      const maxLength = req.query.max_length ? Number(req.query.max_length) : 12000;
      const result = await ctrl.getReadability({ maxLength });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/proxy', async (req, res) => {
    const target = req.query.url;
    const check = checkSafeBrowseUrl(target);
    if (!check.ok) {
      return res.status(check.error.includes('blocked') ? 403 : 400).send(check.error);
    }
    try {
      const fetchResp = await fetch(target, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (fetchResp.url) {
        const redirCheck = checkSafeBrowseUrl(fetchResp.url);
        if (!redirCheck.ok) {
          return res.status(403).send(redirCheck.error);
        }
      }
      let html = await fetchResp.text();
      const safeHref = String(target).replace(
        /[&"<>']/g,
        ch => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;', "'": '&#39;' })[ch],
      );
      const baseTag = `<base href="${safeHref}">`;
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
