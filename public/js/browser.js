// --- Dedicated Automated Browser (Microsoft Edge) Frontend Logic ---
let activeBrowserDrawerTab = 'elements';
let isBrowserScreencastActive = false;
let latestBrowserElements = [];
let isInspectOverlayActive = false;
let viewportScaleMode = 'fit'; // 'fit' | 'fill' | 'native'
let currentViewportWidth = 1280;
let currentViewportHeight = 800;
let isMouseDownOnViewport = false;
let dragStartX = 0;
let dragStartY = 0;
let lastMouseMoveThrottled = 0;

function handleBrowserFrame(payload) {
  if (!payload || !payload.data) return;
  const imgEl = document.getElementById('browserLiveScreenshot');
  if (imgEl) {
    imgEl.src = `data:image/jpeg;base64,${payload.data}`;
    const emptyOverlay = document.getElementById('browserEmptyOverlay');
    if (emptyOverlay) emptyOverlay.classList.add('hidden');
  }
}

function startBrowserScreencast() {
  isBrowserScreencastActive = true;
  const w = currentViewportWidth || 1280;
  const h = currentViewportHeight || 800;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: 'browser_start_screencast',
        payload: { format: 'jpeg', quality: 80, maxWidth: w, maxHeight: h, everyNthFrame: 1 },
      }),
    );
  } else {
    fetch('/api/browser/screencast/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'jpeg', quality: 80, maxWidth: w, maxHeight: h }),
    }).catch(() => {});
  }
}

function stopBrowserScreencast() {
  isBrowserScreencastActive = false;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_stop_screencast' }));
  } else {
    fetch('/api/browser/screencast/stop', { method: 'POST' }).catch(() => {});
  }
}

function sendBrowserMouseEvent(mouseData) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_mouse_event', payload: mouseData }));
  } else {
    fetch('/api/browser/mouse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mouseData),
    }).catch(() => {});
  }
}

function sendBrowserKeyEvent(keyData) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_key_event', payload: keyData }));
  } else {
    fetch('/api/browser/key-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(keyData),
    }).catch(() => {});
  }
}

function sendBrowserPaste(text) {
  if (!text) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_paste', payload: { text } }));
  } else {
    fetch('/api/browser/paste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }).catch(() => {});
  }
}

function getViewportPageCoords(e, imgEl) {
  if (!imgEl) return null;
  const rect = imgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;

  const currentW = currentViewportWidth || 1280;
  const currentH = currentViewportHeight || 800;
  const naturalW = imgEl.naturalWidth && imgEl.naturalWidth > 10 ? imgEl.naturalWidth : currentW;
  const naturalH = imgEl.naturalHeight && imgEl.naturalHeight > 10 ? imgEl.naturalHeight : currentH;

  // Allow clicking anywhere within bounds, clamped if slightly outside
  const clientX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
  const clientY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

  const pageX = Math.round((clientX / rect.width) * naturalW);
  const pageY = Math.round((clientY / rect.height) * naturalH);

  return {
    x: Math.max(0, Math.min(naturalW, pageX)),
    y: Math.max(0, Math.min(naturalH, pageY)),
    localX: clientX,
    localY: clientY,
    naturalW,
    naturalH,
    scaleX: rect.width / naturalW,
    scaleY: rect.height / naturalH,
  };
}

function getMouseButtonName(btnCode) {
  if (btnCode === 2) return 'right';
  if (btnCode === 1) return 'middle';
  return 'left';
}

function setupDedicatedBrowser() {
  const navBtn = document.getElementById('browserNavigateBtn');
  const backBtn = document.getElementById('browserBackBtn');
  const fwdBtn = document.getElementById('browserForwardBtn');
  const reloadBtn = document.getElementById('browserReloadBtn');
  const shotBtn = document.getElementById('browserScreenshotBtn');
  const domBtn = document.getElementById('browserDomBtn');
  const urlInput = document.getElementById('browserUrlInput');
  const askAgentBtn = document.getElementById('browserAskAgentBtn');
  if (askAgentBtn) {
    askAgentBtn.addEventListener('click', () => {
      const titleEl = document.getElementById('browserPageTitle');
      const urlVal = urlInput.value.trim() || 'about:blank';
      const title = titleEl ? titleEl.textContent.trim() : '';
      const text = `Please inspect the web page currently open in my Web Preview and give me a concise summary of its content, purpose, and notable interactive elements.\n\n• Title: ${title}\n• URL: ${urlVal}`;
      const composer = document.getElementById('composerInput');
      if (composer) {
        composer.value = text;
        handleSendPrompt();
      } else {
        showToast('Composer not available.', 'warning');
      }
    });
  }
  const importCookiesBtn = document.getElementById('browserImportCookiesBtn');
  if (importCookiesBtn) {
    importCookiesBtn.addEventListener('click', async () => {
      let domains = null;
      try {
        const storesRes = await fetch('/api/browser/cookies/stores');
        const storesData = await storesRes.json();
        const stores = (storesData.stores || []).map((s) => `${s.vendor} · ${s.profile}`);
        const promptText =
          'Optionally enter domains to import (comma-separated, e.g. deepseek.com, chatgpt.com). ' +
          `Leave empty to import all cookies from your real browser.\n\nAvailable profiles:\n${stores.join('\n') || '(none found)'}`;
        const typed = await showPrompt(promptText, { title: 'Import cookies from my browser' });
        if (typed === null) return;
        if (typed.trim()) {
          domains = typed.split(',').map((d) => d.trim()).filter(Boolean);
        }
      } catch (e) {
        showToast('Could not read browser profiles.', 'warning');
        return;
      }
      showToast('Importing cookies from your browser…', 'info');
      try {
        const res = await fetch('/api/browser/cookies/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ domains }),
        });
        const data = await res.json();
        if (data.success) {
          showToast(`Imported ${data.injected} cookie(s). Reload the page to use them.`, 'success');
        } else {
          showToast(`Import failed: ${data.error || 'unknown error'}`, 'error');
        }
      } catch (e) {
        showToast('Cookie import failed.', 'error');
      }
    });
  }
  const sessionView = document.getElementById('browserSessionView');
  const iframeView = document.getElementById('previewFrame');
  const btnSession = document.getElementById('btnViewSession');
  const btnIframe = document.getElementById('btnViewIframe');
  const imgEl = document.getElementById('browserLiveScreenshot');
  const renderArea = document.getElementById('browserRenderArea');
  const wrapper = document.getElementById('browserViewportWrapper');
  const keyCapture = document.getElementById('browserKeyCapture');
  const kbdBadge = document.getElementById('browserKbdStatusBadge');
  const coordBadge = document.getElementById('browserCoordBadge');
  const dragBox = document.getElementById('browserDragBox');
  const hoverTooltip = document.getElementById('browserHoverTooltip');

  // Quick Action Buttons
  const btnTab = document.getElementById('btnQuickTab');
  const btnEnter = document.getElementById('btnQuickEnter');
  const btnBackspace = document.getElementById('btnQuickBackspace');
  const btnSelectAll = document.getElementById('btnQuickSelectAll');
  const btnPaste = document.getElementById('btnQuickPaste');
  const btnEsc = document.getElementById('btnQuickEsc');
  const btnInspect = document.getElementById('btnToggleInspectOverlay');
  const btnScale = document.getElementById('btnToggleViewportScale');
  const resSelect = document.getElementById('browserResSelect');

  // Directional Scroll Buttons
  const btnScrollUp = document.getElementById('btnScrollUp');
  const btnScrollDown = document.getElementById('btnScrollDown');
  const btnScrollLeft = document.getElementById('btnScrollLeft');
  const btnScrollRight = document.getElementById('btnScrollRight');
  const btnScrollTop = document.getElementById('btnScrollTop');

  // Floating Scroll Buttons
  const floatScrollTop = document.getElementById('floatScrollTop');
  const floatScrollUp = document.getElementById('floatScrollUp');
  const floatScrollDown = document.getElementById('floatScrollDown');
  const floatScrollBottom = document.getElementById('floatScrollBottom');

  // Helper: Programmatic Viewport Scroll in Any Direction
  function scrollBrowserViewport(direction, amount = 350) {
    if (direction === 'top') {
      fetch('/api/browser/scroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction: 'up', amount: 999999 }),
      })
        .then(r => r.json())
        .then(data => {
          if (data && data.scrollY !== undefined) {
            const statusEl = document.getElementById('browserLiveStatus');
            if (statusEl) statusEl.textContent = `Interactive • ${currentViewportWidth}×${currentViewportHeight} • 0px`;
          }
        })
        .catch(() => {});
      return;
    }
    if (direction === 'bottom') {
      fetch('/api/browser/scroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction: 'down', amount: 999999 }),
      })
        .then(r => r.json())
        .then(data => {
          if (data && data.scrollY !== undefined) {
            const statusEl = document.getElementById('browserLiveStatus');
            if (statusEl)
              statusEl.textContent = `Interactive • ${currentViewportWidth}×${currentViewportHeight} • ${data.scrollY}px`;
          }
        })
        .catch(() => {});
      return;
    }

    let dx = 0;
    let dy = 0;
    if (direction === 'up') dy = -amount;
    else if (direction === 'down') dy = amount;
    else if (direction === 'left') dx = -amount;
    else if (direction === 'right') dx = amount;

    sendBrowserMouseEvent({
      type: 'wheel',
      x: Math.round((currentViewportWidth || 1280) / 2),
      y: Math.round((currentViewportHeight || 800) / 2),
      deltaX: dx,
      deltaY: dy,
    });
  }

  // Hook Scroll Buttons
  if (btnScrollUp) btnScrollUp.onclick = () => scrollBrowserViewport('up', 300);
  if (btnScrollDown) btnScrollDown.onclick = () => scrollBrowserViewport('down', 300);
  if (btnScrollLeft) btnScrollLeft.onclick = () => scrollBrowserViewport('left', 300);
  if (btnScrollRight) btnScrollRight.onclick = () => scrollBrowserViewport('right', 300);
  if (btnScrollTop) btnScrollTop.onclick = () => scrollBrowserViewport('top');

  if (floatScrollTop) floatScrollTop.onclick = () => scrollBrowserViewport('top');
  if (floatScrollUp) floatScrollUp.onclick = () => scrollBrowserViewport('up', 400);
  if (floatScrollDown) floatScrollDown.onclick = () => scrollBrowserViewport('down', 400);
  if (floatScrollBottom) floatScrollBottom.onclick = () => scrollBrowserViewport('bottom');

  // Address bar navigation
  if (navBtn && urlInput) {
    navBtn.onclick = () => navigateBrowser(urlInput.value);
    urlInput.onkeydown = e => {
      if (e.key === 'Enter') navigateBrowser(urlInput.value);
    };
  }

  if (backBtn) backBtn.onclick = () => triggerBrowserAction('/api/browser/back');
  if (fwdBtn) fwdBtn.onclick = () => triggerBrowserAction('/api/browser/forward');
  if (reloadBtn) reloadBtn.onclick = () => triggerBrowserAction('/api/browser/refresh');
  if (shotBtn) shotBtn.onclick = () => triggerBrowserAction('/api/browser/screenshot');
  if (domBtn) {
    domBtn.onclick = () => {
      const drawer = document.getElementById('browserDrawer');
      if (drawer) {
        drawer.classList.toggle('hidden');
      }
      refreshBrowserState();
    };
  }

  // Multi-tab support: new-tab button + tab strip
  const newTabBtn = document.getElementById('browserNewTabBtn');
  if (newTabBtn) newTabBtn.onclick = () => openNewTab();
  refreshTabs();

  // Focus & Keyboard Capture on Viewport
  const activateKeyboard = () => {
    if (kbdBadge) {
      kbdBadge.classList.add('active');
      kbdBadge.textContent = '🟢 Keyboard Active • Typing into page';
    }
    if (wrapper) wrapper.classList.add('has-keyboard-focus');
    if (keyCapture) keyCapture.focus({ preventScroll: true });
  };

  const deactivateKeyboard = () => {
    if (kbdBadge) {
      kbdBadge.classList.remove('active');
      kbdBadge.textContent = '⌨️ Click screen to type';
    }
    if (wrapper) wrapper.classList.remove('has-keyboard-focus');
  };

  if (wrapper) {
    wrapper.addEventListener('focus', activateKeyboard);
    wrapper.addEventListener('blur', deactivateKeyboard);
  }

  // --- Interactive Mouse Handlers on Viewport Image ---
  if (imgEl && wrapper && renderArea) {
    // 1. Mouse Down on Viewport Image
    imgEl.addEventListener('mousedown', e => {
      activateKeyboard();
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      isMouseDownOnViewport = true;
      dragStartX = coords.localX;
      dragStartY = coords.localY;

      createClickRipple(coords.localX, coords.localY);

      sendBrowserMouseEvent({
        type: 'mousedown',
        x: coords.x,
        y: coords.y,
        button: getMouseButtonName(e.button),
        clickCount: e.detail || 1,
      });
    });

    // 2. Mouse Move (Dynamic Cursor, Hover & Dragging)
    const handleMouseMove = e => {
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      // Update Coordinate Badge
      if (coordBadge) {
        coordBadge.textContent = `X: ${coords.x}, Y: ${coords.y}`;
        coordBadge.classList.remove('hidden');
      }

      // Drag selection visual box
      if (isMouseDownOnViewport && dragBox) {
        const minX = Math.min(dragStartX, coords.localX);
        const minY = Math.min(dragStartY, coords.localY);
        const width = Math.abs(coords.localX - dragStartX);
        const height = Math.abs(coords.localY - dragStartY);

        dragBox.style.left = `${minX}px`;
        dragBox.style.top = `${minY}px`;
        dragBox.style.width = `${width}px`;
        dragBox.style.height = `${height}px`;
        dragBox.classList.remove('hidden');

        const now = Date.now();
        if (now - lastMouseMoveThrottled > 30) {
          lastMouseMoveThrottled = now;
          sendBrowserMouseEvent({
            type: 'mousemove',
            x: coords.x,
            y: coords.y,
            button: 'left',
          });
        }
      } else {
        // Dynamic cursor update based on indexed elements
        let matchedTag = null;
        if (latestBrowserElements && latestBrowserElements.length > 0) {
          for (const el of latestBrowserElements) {
            const halfW = (el.width || 20) / 2;
            const halfH = (el.height || 20) / 2;
            if (
              coords.x >= el.x - halfW &&
              coords.x <= el.x + halfW &&
              coords.y >= el.y - halfH &&
              coords.y <= el.y + halfH
            ) {
              matchedTag = el;
              break;
            }
          }
        }

        if (matchedTag) {
          const tag = (matchedTag.tag || '').toLowerCase();
          const role = (matchedTag.role || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || role === 'textbox') {
            imgEl.className = 'live-viewport-img cursor-text';
          } else if (tag === 'a' || tag === 'button' || tag === 'select' || role === 'button' || role === 'link') {
            imgEl.className = 'live-viewport-img cursor-pointer';
          } else {
            imgEl.className = 'live-viewport-img';
          }

          if (hoverTooltip && isInspectOverlayActive) {
            hoverTooltip.textContent = `[${matchedTag.id}] <${matchedTag.tag}> ${matchedTag.text || matchedTag.placeholder || ''}`;
            hoverTooltip.classList.remove('hidden');
          }
        } else {
          imgEl.className = 'live-viewport-img';
          if (hoverTooltip) hoverTooltip.classList.add('hidden');
        }

        // Throttled mouse hover
        const now = Date.now();
        if (now - lastMouseMoveThrottled > 70) {
          lastMouseMoveThrottled = now;
          sendBrowserMouseEvent({
            type: 'mousemove',
            x: coords.x,
            y: coords.y,
            button: 'none',
          });
        }
      }
    };
    imgEl.addEventListener('mousemove', handleMouseMove);

    // 3. Mouse Up (Handles clicks, double-clicks, and drags cleanly via mousedown+mouseup)
    const handleMouseUp = e => {
      if (!isMouseDownOnViewport) return;
      const coords = getViewportPageCoords(e, imgEl);
      if (coords) {
        sendBrowserMouseEvent({
          type: 'mouseup',
          x: coords.x,
          y: coords.y,
          button: getMouseButtonName(e.button),
          clickCount: e.detail || 1,
        });
      }
      isMouseDownOnViewport = false;
      if (dragBox) dragBox.classList.add('hidden');
    };
    window.addEventListener('mouseup', handleMouseUp);

    // 4. Right-Click Context Menu
    imgEl.addEventListener('contextmenu', e => {
      e.preventDefault();
      activateKeyboard();
      const coords = getViewportPageCoords(e, imgEl);
      if (coords) {
        createClickRipple(coords.localX, coords.localY);
      }
    });

    // 5. Mouse Wheel Scrolling across Render Area & Viewport (Smooth, bi-directional)
    const handleWheel = e => {
      e.preventDefault();
      const coords = getViewportPageCoords(e, imgEl);
      const x = coords ? coords.x : Math.round((currentViewportWidth || 1280) / 2);
      const y = coords ? coords.y : Math.round((currentViewportHeight || 800) / 2);

      let deltaX = e.deltaX || 0;
      let deltaY = e.deltaY || 0;

      // Shift+Wheel for horizontal scrolling
      if (e.shiftKey && !deltaX && deltaY) {
        deltaX = deltaY;
        deltaY = 0;
      }

      // Normalize line mode or page mode from Windows mice
      if (e.deltaMode === 1) {
        // Lines
        deltaX *= 24;
        deltaY *= 24;
      } else if (e.deltaMode === 2) {
        // Pages
        deltaX *= 400;
        deltaY *= 400;
      }

      sendBrowserMouseEvent({
        type: 'wheel',
        x,
        y,
        deltaX,
        deltaY,
      });
    };
    renderArea.addEventListener('wheel', handleWheel, { passive: false });

    // 6. Mouse Leave
    renderArea.addEventListener('mouseleave', () => {
      if (coordBadge) coordBadge.classList.add('hidden');
      if (dragBox) dragBox.classList.add('hidden');
      if (hoverTooltip) hoverTooltip.classList.add('hidden');
    });
  }

  // --- Interactive Physical Keyboard Handlers ---
  const handleKeyInteraction = e => {
    // If typing in address bar or an external input, ignore
    if (e.target && e.target.id === 'browserUrlInput') return;

    // Intercept keys that navigate or scroll the host page
    const interceptedKeys = [
      'Backspace',
      'Tab',
      'Enter',
      'Escape',
      'Delete',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'PageUp',
      'PageDown',
      ' ',
    ];

    const isModifierAction =
      (e.ctrlKey || e.metaKey) && ['a', 'c', 'v', 'x', 'z', 'y'].includes((e.key || '').toLowerCase());
    const isPrintable = e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

    if (interceptedKeys.includes(e.key) || isModifierAction || isPrintable) {
      e.preventDefault();
    }

    // Prevent duplicate propagation
    e.stopPropagation();

    // Directional scroll shortcuts when viewport is active
    if (e.key === 'ArrowDown') scrollBrowserViewport('down', 120);
    else if (e.key === 'ArrowUp') scrollBrowserViewport('up', 120);
    else if (e.key === 'ArrowLeft') scrollBrowserViewport('left', 120);
    else if (e.key === 'ArrowRight') scrollBrowserViewport('right', 120);
    else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) scrollBrowserViewport('down', 500);
    else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) scrollBrowserViewport('up', 500);
    else if (e.key === 'Home') scrollBrowserViewport('top');
    else if (e.key === 'End') scrollBrowserViewport('bottom');

    // Ctrl+V paste handling
    if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard
          .readText()
          .then(text => {
            if (text) sendBrowserPaste(text);
          })
          .catch(() => {
            sendBrowserKeyEvent({ type: 'keydown', key: 'v', ctrlKey: true });
          });
      } else {
        sendBrowserKeyEvent({ type: 'keydown', key: 'v', ctrlKey: true });
      }
      return;
    }

    // Ctrl shortcut handling
    if (isModifierAction) {
      sendBrowserKeyEvent({
        type: 'keydown',
        key: e.key,
        code: e.code,
        ctrlKey: true,
      });
      return;
    }

    // Printable character input
    if (isPrintable) {
      sendBrowserKeyEvent({
        type: 'keydown',
        key: e.key,
        code: e.code,
        text: e.key,
      });
      return;
    }

    // Functional & special keys
    if (e.key) {
      sendBrowserKeyEvent({
        type: 'keydown',
        key: e.key,
        code: e.code,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
      });
    }
  };

  // Attach keydown ONLY to wrapper to avoid duplicate events bubbling from keyCapture
  if (wrapper) wrapper.addEventListener('keydown', handleKeyInteraction);
  if (keyCapture) {
    keyCapture.addEventListener('paste', e => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData)?.getData('text');
      if (text) sendBrowserPaste(text);
    });
    keyCapture.addEventListener('input', e => {
      // Clear keyCapture without typing duplicate characters into browser
      e.target.value = '';
    });
  }

  // --- Quick Action Buttons Setup ---
  if (btnTab)
    btnTab.onclick = () => {
      activateKeyboard();
      sendBrowserKeyEvent({ key: 'Tab' });
    };
  if (btnEnter)
    btnEnter.onclick = () => {
      activateKeyboard();
      sendBrowserKeyEvent({ key: 'Enter' });
    };
  if (btnBackspace)
    btnBackspace.onclick = () => {
      activateKeyboard();
      sendBrowserKeyEvent({ key: 'Backspace' });
    };
  if (btnSelectAll)
    btnSelectAll.onclick = () => {
      activateKeyboard();
      sendBrowserKeyEvent({ key: 'a', ctrlKey: true });
    };
  if (btnEsc)
    btnEsc.onclick = () => {
      activateKeyboard();
      sendBrowserKeyEvent({ key: 'Escape' });
    };
  if (btnPaste) {
    btnPaste.onclick = async () => {
      activateKeyboard();
      try {
        if (navigator.clipboard && navigator.clipboard.readText) {
          const text = await navigator.clipboard.readText();
          if (text) sendBrowserPaste(text);
        } else {
          const text = await showPrompt('Paste text to send into browser:', { title: 'Paste to Browser' });
          if (text) sendBrowserPaste(text);
        }
      } catch (err) {
        const text = await showPrompt('Paste text to send into browser:', { title: 'Paste to Browser' });
        if (text) sendBrowserPaste(text);
      }
    };
  }

  // Inspect Elements Overlay Toggle
  if (btnInspect) {
    btnInspect.onclick = () => {
      isInspectOverlayActive = !isInspectOverlayActive;
      btnInspect.classList.toggle('active', isInspectOverlayActive);
      const overlay = document.getElementById('browserElementsOverlay');
      if (overlay) {
        overlay.classList.toggle('hidden', !isInspectOverlayActive);
        if (isInspectOverlayActive) {
          renderBrowserElementsOverlay(latestBrowserElements);
        }
      }
    };
  }

  // Viewport Resolution Selector
  if (resSelect) {
    resSelect.onchange = async () => {
      const val = resSelect.value;
      const [w, h] = val.split('x').map(Number);
      if (w && h) {
        currentViewportWidth = w;
        currentViewportHeight = h;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_set_viewport', payload: { width: w, height: h } }));
        } else {
          await fetch('/api/browser/viewport', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ width: w, height: h }),
          }).catch(() => {});
        }
        const statusEl = document.getElementById('browserLiveStatus');
        if (statusEl) statusEl.textContent = `Interactive • ${w}×${h}`;
        refreshBrowserState();
      }
    };
  }

  // Viewport Scale Toggle (Cycles: Fit Aspect -> Fill Window -> 1:1 Native)
  if (btnScale && renderArea) {
    btnScale.onclick = () => {
      if (viewportScaleMode === 'fit') {
        viewportScaleMode = 'fill';
        btnScale.textContent = '⛶ Fill Window';
        renderArea.className = 'browser-render-area mode-fill';
      } else if (viewportScaleMode === 'fill') {
        viewportScaleMode = 'native';
        btnScale.textContent = '⛶ 1:1 Native';
        renderArea.className = 'browser-render-area mode-native';
      } else {
        viewportScaleMode = 'fit';
        btnScale.textContent = '⛶ Fit Aspect';
        renderArea.className = 'browser-render-area mode-fit';
      }
      if (isInspectOverlayActive) {
        renderBrowserElementsOverlay(latestBrowserElements);
      }
    };
  }

  // View toggle: Agent Session vs Transparent Proxy Iframe
  if (btnSession && btnIframe) {
    btnSession.onclick = () => {
      btnSession.classList.add('active');
      btnIframe.classList.remove('active');
      sessionView.classList.remove('hidden');
      iframeView.classList.add('hidden');
      startBrowserScreencast();
    };
    btnIframe.onclick = () => {
      btnIframe.classList.add('active');
      btnSession.classList.remove('active');
      sessionView.classList.add('hidden');
      iframeView.classList.remove('hidden');
      stopBrowserScreencast();
      const val = (urlInput.value || '').trim();
      if (val && val !== 'about:blank') {
        if (val.startsWith('http://') || val.startsWith('https://')) {
          iframeView.src = `/api/browser/proxy?url=${encodeURIComponent(val)}`;
        } else {
          iframeView.src = val;
        }
      }
    };
  }

  // Drawer tabs
  document.querySelectorAll('.drawer-tab').forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll('.drawer-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.drawer-tab-content').forEach(c => c.classList.add('hidden'));
      tab.classList.add('active');
      activeBrowserDrawerTab = tab.dataset.drawertab;
      const targetContent = document.getElementById(`drawertab-${activeBrowserDrawerTab}`);
      if (targetContent) targetContent.classList.remove('hidden');
    };
  });

  const closeDrawer = document.getElementById('closeDrawerBtn');
  if (closeDrawer) {
    closeDrawer.onclick = () => {
      const drawer = document.getElementById('browserDrawer');
      drawer.classList.toggle('hidden');
    };
  }
}

function createClickRipple(x, y) {
  const overlay = document.getElementById('browserClickOverlay');
  if (!overlay) return;
  const ripple = document.createElement('div');
  ripple.className = 'click-ripple';
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  overlay.appendChild(ripple);
  setTimeout(() => ripple.remove(), 650);
}

async function navigateBrowser(targetUrl) {
  if (!targetUrl) return;
  const statusEl = document.getElementById('browserLiveStatus');
  if (statusEl) statusEl.textContent = 'Navigating...';

  try {
    const res = await fetch('/api/browser/navigate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl }),
    });
    const data = await res.json();
    if (data.success) {
      updateBrowserUI(data);
      refreshTabs();
    }
  } catch (err) {
    console.error('Browser navigation failed:', err);
  } finally {
    if (statusEl) statusEl.textContent = 'Interactive • 1280×800';
  }
}

async function triggerBrowserAction(endpoint) {
  try {
    const res = await fetch(endpoint, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      updateBrowserUI(data);
      refreshTabs();
    }
  } catch (err) {
    console.error(`Browser action ${endpoint} error:`, err);
  }
}

// ── Multi-tab support ─────────────────────────────────────────────────
async function refreshTabs() {
  const strip = document.getElementById('browserTabStrip');
  if (!strip) return;
  try {
    const res = await fetch('/api/browser/tabs');
    const data = await res.json();
    const tabs = Array.isArray(data.tabs) ? data.tabs : [];
    if (!tabs.length) {
      strip.classList.add('hidden');
      strip.innerHTML = '';
      return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML = '';
    tabs.forEach(t => {
      const tab = document.createElement('button');
      tab.className = 'browser-tab' + (t.active ? ' active' : '');
      tab.title = t.url || 'blank';
      const title = (t.title || t.url || '(blank)').slice(0, 40);
      tab.innerHTML = `<span class="tab-idx">${t.index + 1}</span><span class="tab-title"></span>`;
      tab.querySelector('.tab-title').textContent = title;
      tab.addEventListener('click', () => { if (!t.active) switchTab(t.index); });
      const closeBtn = document.createElement('span');
      closeBtn.className = 'tab-close';
      closeBtn.textContent = '×';
      closeBtn.title = 'Close tab';
      closeBtn.addEventListener('click', e => { e.stopPropagation(); closeTab(t.index); });
      tab.appendChild(closeBtn);
      strip.appendChild(tab);
    });
    const addBtn = document.createElement('button');
    addBtn.className = 'browser-tab-add';
    addBtn.textContent = '+';
    addBtn.title = 'Open new tab';
    addBtn.addEventListener('click', () => openNewTab());
    strip.appendChild(addBtn);
  } catch (err) {
    strip.classList.add('hidden');
  }
}

async function openNewTab(url) {
  const urlInput = document.getElementById('browserUrlInput');
  const target = url || (urlInput && urlInput.value.trim()) || undefined;
  try {
    await fetch('/api/browser/new-tab', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: target }),
    });
  } catch (e) { /* ignore */ }
  await refreshTabs();
  await refreshBrowserState();
}

async function switchTab(index) {
  try {
    await fetch('/api/browser/switch-tab', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index }),
    });
  } catch (e) { /* ignore */ }
  await refreshTabs();
  await refreshBrowserState();
}

async function closeTab(index) {
  try {
    await fetch('/api/browser/close-tab', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index }),
    });
  } catch (e) { /* ignore */ }
  await refreshTabs();
  await refreshBrowserState();
}

async function refreshBrowserState() {
  try {
    const res = await fetch('/api/browser/state');
    const state = await res.json();
    updateBrowserUI(state);
  } catch (err) {}
}

function updateBrowserUI(state) {
  if (!state) return;

  const urlInput = document.getElementById('browserUrlInput');
  const titleEl = document.getElementById('browserPageTitle');
  const statusEl = document.getElementById('browserLiveStatus');
  const imgEl = document.getElementById('browserLiveScreenshot');
  const emptyOverlay = document.getElementById('browserEmptyOverlay');
  const countEl = document.getElementById('domElementsCount');

  if (urlInput && state.url && state.url !== 'about:blank') {
    urlInput.value = state.url;
  }
  if (titleEl) {
    titleEl.textContent = state.title || state.url || 'Microsoft Edge Viewport';
  }
  if (statusEl) {
    const w = state.viewportWidth || currentViewportWidth || 1280;
    const h = state.viewportHeight || currentViewportHeight || 800;
    const scrollInfo =
      state.scrollY !== undefined && state.scrollY !== null && state.scrollY > 0 ? ` • Scroll: ${state.scrollY}px` : '';
    statusEl.textContent = `Interactive • ${w}×${h}${scrollInfo}`;
  }
  if (imgEl && !isBrowserScreencastActive) {
    imgEl.src = `/api/browser/preview?t=${Date.now()}`;
    if (emptyOverlay) emptyOverlay.classList.add('hidden');
  }

  // Update elements list in drawer & interactive overlay
  if (state.interactiveElements) {
    latestBrowserElements = state.interactiveElements;
    if (countEl) countEl.textContent = state.interactiveElements.length;
    renderBrowserDomElements(state.interactiveElements);
    if (isInspectOverlayActive) {
      renderBrowserElementsOverlay(state.interactiveElements);
    }
  }
}

function renderBrowserElementsOverlay(elements) {
  const overlay = document.getElementById('browserElementsOverlay');
  const imgEl = document.getElementById('browserLiveScreenshot');
  if (!overlay || !imgEl) return;
  overlay.innerHTML = '';
  if (!isInspectOverlayActive || !elements || elements.length === 0) return;

  const rect = imgEl.getBoundingClientRect();
  const naturalW = imgEl.naturalWidth && imgEl.naturalWidth > 10 ? imgEl.naturalWidth : currentViewportWidth || 1280;
  const naturalH = imgEl.naturalHeight && imgEl.naturalHeight > 10 ? imgEl.naturalHeight : currentViewportHeight || 800;
  const scaleX = rect.width / naturalW;
  const scaleY = rect.height / naturalH;

  elements.forEach(el => {
    if (!el.inViewport) return;
    const tag = document.createElement('div');
    tag.className = 'element-highlight-tag';
    const left = (el.x - (el.width || 20) / 2) * scaleX;
    const top = (el.y - (el.height || 20) / 2) * scaleY;
    const width = (el.width || 20) * scaleX;
    const height = (el.height || 20) * scaleY;

    tag.style.left = `${left}px`;
    tag.style.top = `${top}px`;
    tag.style.width = `${width}px`;
    tag.style.height = `${height}px`;

    const badge = document.createElement('span');
    badge.className = 'element-highlight-badge';
    badge.textContent = `[${el.id}] ${el.tag}`;
    tag.appendChild(badge);

    overlay.appendChild(tag);
  });
}

function renderBrowserDomElements(elements) {
  const container = document.getElementById('domElementsList');
  const countEl = document.getElementById('domElementsCount');
  if (countEl) countEl.textContent = elements.length;
  if (!container) return;

  if (elements.length === 0) {
    container.innerHTML = '<p class="empty-hint">No interactive DOM elements found on page.</p>';
    return;
  }

  container.innerHTML = elements
    .map(
      el => `
    <div class="dom-element-row" title="Click to dispatch browser_click on [${el.id}]" onclick="dispatchBrowserClick(${el.id})">
      <span class="dom-tag-id">[${el.id}]</span>
      <span class="dom-tag-name">&lt;${escapeHtml(el.tag)}${el.type ? ` type="${el.type}"` : ''}&gt;</span>
      <span class="dom-tag-text">${escapeHtml(el.text || el.placeholder || el.name || el.ariaLabel || el.href || '')}</span>
      ${!el.inViewport ? '<span style="font-size:10px; color:#f59e0b; margin-left:auto;">[out-of-view]</span>' : ''}
    </div>
  `,
    )
    .join('');
}

async function dispatchBrowserClick(id) {
  try {
    const res = await fetch('/api/browser/click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    const data = await res.json();
    if (data.success) {
      updateBrowserUI(data);
    }
  } catch (err) {
    console.error('Click error:', err);
  }
}

function appendBrowserConsoleLog(log) {
  const container = document.getElementById('browserConsoleLogsList');
  const countEl = document.getElementById('consoleLogsCount');
  if (!container) return;

  if (container.querySelector('.empty-hint')) {
    container.innerHTML = '';
  }

  const row = document.createElement('div');
  row.style.cssText = 'padding: 3px 6px; border-bottom: 1px solid rgba(255,255,255,0.05); font-size: 11px;';
  const color = log.level === 'ERROR' ? '#f87171' : log.level === 'WARN' ? '#fbbf24' : '#94a3b8';
  row.innerHTML = `<span style="color:${color}; font-weight:700;">[${log.level}]</span> <span style="color:#e2e8f0;">${escapeHtml(log.message)}</span>`;
  container.appendChild(row);
  if (countEl) countEl.textContent = container.children.length;
}

// --- Side-by-Side Split Mode & Native Edge Window Support ---
let isSplitModeActive = false;

function setupSplitMode() {
  const toggleBtn = document.getElementById('toggleSplitViewBtn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => toggleSplitMode());
  }

  // Hotkey: Ctrl+B to toggle Side-by-Side view anytime
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
      e.preventDefault();
      toggleSplitMode();
    }
  });

  // Native Edge visible window toggle
  const nativeBtn = document.getElementById('btnToggleNativeEdge');
  if (nativeBtn) {
    nativeBtn.addEventListener('click', toggleNativeEdgeWindow);
    checkNativeEdgeStatus();
  }
}

function toggleSplitMode(forceState) {
  const main = document.querySelector('.app-main');
  const toggleBtn = document.getElementById('toggleSplitViewBtn');
  const btnText = document.getElementById('splitViewBtnText');

  isSplitModeActive = forceState !== undefined ? forceState : !isSplitModeActive;

  if (isSplitModeActive) {
    main.classList.add('split-mode');
    if (toggleBtn) toggleBtn.classList.add('active-split');
    if (btnText) btnText.textContent = 'Exit Split';
    // Ensure both chat and preview panels are active simultaneously
    document.getElementById('panel-chat').classList.add('active');
    document.getElementById('panel-preview').classList.add('active');
    refreshBrowserState();
    startBrowserScreencast();
  } else {
    main.classList.remove('split-mode');
    if (toggleBtn) toggleBtn.classList.remove('active-split');
    if (btnText) btnText.textContent = 'Side-by-Side';
    // Restore single active tab
    const activeTab = document.querySelector('.nav-tab.active');
    const tabName = activeTab ? activeTab.dataset.tab : 'chat';
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    const target = document.getElementById(`panel-${tabName}`);
    if (target) target.classList.add('active');
    if (tabName !== 'preview') {
      stopBrowserScreencast();
    }
  }
}

async function checkNativeEdgeStatus() {
  const btn = document.getElementById('btnToggleNativeEdge');
  if (!btn) return;
  try {
    const res = await fetch('/api/browser/mode');
    const data = await res.json();
    if (!data.headless) {
      btn.classList.add('active');
      btn.textContent = '🖥️ Native Edge (Visible)';
      btn.style.color = '#38bdf8';
    } else {
      btn.classList.remove('active');
      btn.textContent = '🖥️ Native Edge';
      btn.style.color = '';
    }
  } catch (e) {}
}

async function toggleNativeEdgeWindow() {
  const btn = document.getElementById('btnToggleNativeEdge');
  try {
    const statusRes = await fetch('/api/browser/mode');
    const statusData = await statusRes.json();
    const newHeadless = !statusData.headless;

    const res = await fetch('/api/browser/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ headless: newHeadless }),
    });
    const result = await res.json();
    if (!result.headless) {
      if (btn) {
        btn.classList.add('active');
        btn.textContent = '🖥️ Native Edge (Visible)';
        btn.style.color = '#38bdf8';
      }
      appendAssistantNotification(
        '🌐 **Microsoft Edge Native Window Opened Side-by-Side on Desktop.**\nYou can now see the agent control the browser directly in the visible Edge window.',
      );
    } else {
      if (btn) {
        btn.classList.remove('active');
        btn.textContent = '🖥️ Native Edge';
        btn.style.color = '';
      }
      appendAssistantNotification(
        '🌐 **Microsoft Edge set to Headless.** Embedded side-by-side preview continues streaming.',
      );
    }
    refreshBrowserState();
  } catch (err) {
    console.error('Failed to toggle native Edge window:', err);
  }
}

