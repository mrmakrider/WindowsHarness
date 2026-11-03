/**
 * ChatBridge Continuity Bridge (client-side userscript)
 * ------------------------------------------------------------------
 * A floating control injected into claude.ai / chatgpt.com / gemini.google.com
 * that turns any live conversation into a portable "resume token" you can carry
 * to another account or other site and continue without losing context.
 *
 * - Runs entirely inside the online page (server-side conversations).
 * - No local account vault, no automation, no extra login needed.
 * - Reads the active conversation from the DOM, compresses it, and can re-seed
 *   another chat composer.
 *
 * Load it via bookmarklet:
 *   javascript:(()=>{const s=document.createElement('script');s.src='<HOST>/chatbridge/bridge.js';document.body.appendChild(s)})()
 */
(function () {
  "use strict";
  if (window.__ChatBridge) return;

  var HOST = location.hostname.toLowerCase();
  var PROVIDER =
    HOST.indexOf("claude.ai") !== -1 ? "claude"
    : HOST.indexOf("chatgpt.com") !== -1 || HOST.indexOf("openai.com") !== -1 ? "chatgpt"
    : HOST.indexOf("gemini.google.com") !== -1 ? "gemini"
    : HOST.indexOf("qwen.ai") !== -1 ? "qwen"
    : HOST.indexOf("deepseek.com") !== -1 || HOST.indexOf("deep-seek.ai") !== -1 ? "deepseek"
    : null;
  if (!PROVIDER) return;

  var SEL = {
    claude: {
      user: '[data-testid="user-message"]',
      assistant: '[class*="font-claude-message"], [class*="message"][class*="assistant"]',
    },
    chatgpt: {
      all: '[data-message-author-role]',
      user: '[data-message-author-role="user"]',
      assistant: '[data-message-author-role="assistant"]',
    },
    gemini: {
      user: ".query-text",
      assistant: ".model-response-text",
    },
    qwen: {
      user: '[data-role="user"], .user-message, [class*="user-message"]',
      assistant: '.assistant-message, [class*="assistant-message"]',
    },
    deepseek: {
      user: '.msg.msg-user .msg-content, .msg.msg-user',
      assistant: '.msg.msg-assistant .msg-content, .msg.msg-assistant',
    },
  }[PROVIDER];

  var RECENT_TURNS = 8;
  var OLD_TRUNCATE = 160;
  var LS_KEY = "cb_thread_" + PROVIDER;

  /* ---------- extraction ---------- */
  function extractTranscript() {
    var msgs = [];
    if (PROVIDER === "chatgpt") {
      // Strategy 1: classic data-message-author-role markup
      var classic = document.querySelectorAll('[data-message-author-role]');
      if (classic.length) {
        Array.prototype.slice.call(classic).forEach(function (el) {
          var role = el.getAttribute("data-message-author-role");
          var t = (el.innerText || "").trim();
          if ((role === "user" || role === "assistant") && t) {
            msgs.push({ role: role, content: t });
          }
        });
      } else {
        // Strategy 2: Octane layout — OL > LI turns; user copy flagged in [data-user-message-copy]
        var userP = document.querySelector("[data-user-message-copy]");
        var turnList = null;
        if (userP) {
          var el = userP.parentElement;
          while (el) {
            if (el.tagName === "OL") { turnList = el; break; }
            el = el.parentElement;
          }
        }
        if (turnList) {
          Array.prototype.slice.call(turnList.querySelectorAll(":scope > li")).forEach(function (li) {
            var u = li.querySelector("[data-user-message-copy]");
            if (u) {
              var tu = (u.innerText || "").trim();
              if (tu) msgs.push({ role: "user", content: tu });
            } else {
              var txt = (li.innerText || "").trim();
              var uc = li.querySelector("[data-user-message-copy]");
              var content = txt;
              if (uc) content = content.split(uc.innerText || "").join("");
              content = content.trim();
              if (content) msgs.push({ role: "assistant", content: content });
            }
          });
        }
      }
    } else {
      if (SEL.all) {
        document.querySelectorAll(SEL.all).forEach(function (el) {
          var role = el.getAttribute("data-message-author-role");
          var text = (el.innerText || "").trim();
          if ((role === "user" || role === "assistant") && text) {
            msgs.push({ role: role, content: text });
          }
        });
      } else {
        document.querySelectorAll(SEL.user).forEach(function (el) {
          var t = (el.innerText || "").trim();
          if (t) msgs.push({ role: "user", content: t });
        });
        document.querySelectorAll(SEL.assistant).forEach(function (el) {
          var t = (el.innerText || "").trim();
          if (t) msgs.push({ role: "assistant", content: t });
        });
      }
    }
    // dedupe consecutive identical
    var out = [];
    for (var i = 0; i < msgs.length; i++) {
      var last = out[out.length - 1];
      if (last && last.role === msgs[i].role && last.content === msgs[i].content) continue;
      out.push(msgs[i]);
    }
    return out;
  }

  function truncate(s, n) {
    return s.length > n ? s.slice(0, n) + " …" : s;
  }

  /* ---------- resume token ---------- */
  function buildResume(history) {
    if (!history.length) return "(no messages detected on this page)";
    var hasOlder = history.length > RECENT_TURNS;
    var older = hasOlder ? history.slice(0, history.length - RECENT_TURNS) : [];
    var recent = history.slice(-RECENT_TURNS);
    var lines = [];
    lines.push("CONTINUING A PREVIOUS CONVERSATION (ChatBridge resume). Reply seamlessly, no greeting.");
    if (older.length) {
      lines.push("");
      lines.push("=== Earlier part (compressed) ===");
      older.forEach(function (t) {
        var who = t.role === "user" ? "User" : "Assistant";
        lines.push(who + ": " + truncate(t.content, OLD_TRUNCATE));
      });
    }
    if (recent.length) {
      lines.push("");
      lines.push("=== Most recent exchange (verbatim) ===");
      recent.forEach(function (t) {
        var who = t.role === "user" ? "User" : "Assistant";
        lines.push("[" + who + "] " + t.content);
      });
    }
    return lines.join("\n");
  }

  /* ---------- seed the composer on this page ---------- */
  function seedComposer(prompt, send) {
    var composer = null;
    if (PROVIDER === "chatgpt") composer = document.querySelector('textarea[name="prompt"], #prompt-textarea');
    else if (PROVIDER === "claude") composer = document.querySelector('div[contenteditable="true"], .ProseMirror, textarea');
    else if (PROVIDER === "gemini") composer = document.querySelector('rich-textarea div[contenteditable="true"], .ql-editor, textarea');
    if (!composer) return false;
    if (typeof composer.value === "string") {
      composer.value = prompt;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (composer.innerText !== undefined) {
      composer.focus();
      document.execCommand("selectAll", false, null);
      document.execCommand("insertText", false, prompt);
    }
    var btn = null;
    if (PROVIDER === "chatgpt") btn = document.querySelector('button[data-testid="send-button"], button[aria-label="Send prompt"]');
    else if (PROVIDER === "gemini") btn = document.querySelector('button[aria-label*="Send"]');
    else if (PROVIDER === "claude") btn = document.querySelector('button[aria-label*="Send"]');
    if (send && btn) btn.click();
    return true;
  }

  /* ---------- UI ---------- */
  function addStyles() {
    var st = document.createElement("style");
    st.textContent =
      ".cb-fab{position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#4f8cff;color:#fff;border:0;border-radius:999px;padding:12px 16px;font:600 14px/1 system-ui;cursor:pointer;box-shadow:0 6px 22px rgba(0,0,0,.35)}" +
      ".cb-fab:hover{filter:brightness(1.08)}" +
      ".cb-panel{position:fixed;right:18px;bottom:74px;width:420px;max-width:92vw;background:#101318;color:#e6e9ef;border:1px solid #2a2f3a;border-radius:14px;z-index:2147483647;font:13px/1.5 system-ui;box-shadow:0 12px 40px rgba(0,0,0,.5);padding:14px}" +
      ".cb-panel h3{margin:0 0 6px;font-size:13px;color:#8b93a5;text-transform:uppercase;letter-spacing:.6px}" +
      ".cb-panel textarea{width:100%;height:150px;background:#1d212b;color:#e6e9ef;border:1px solid #2a2f3a;border-radius:8px;padding:8px;font:12px/1.4 ui-monospace,Consolas,monospace;resize:vertical}" +
      ".cb-row{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}" +
      ".cb-btn{flex:1;background:#1d212b;color:#e6e9ef;border:1px solid #2a2f3a;border-radius:8px;padding:7px 10px;cursor:pointer;font-size:12px}" +
      ".cb-btn:hover{border-color:#4f8cff}" +
      ".cb-btn.primary{background:#4f8cff;border-color:#4f8cff;color:#fff}" +
      ".cb-meta{font-size:11px;color:#8b93a5;margin-top:8px}";
    document.head.appendChild(st);
  }

  function showPanel() {
    if (window.__cbPanelShown) return;
    window.__cbPanelShown = true;
    addStyles();
    var history = extractTranscript();
    try { localStorage.setItem(LS_KEY, JSON.stringify(history)); } catch (e) {}

    var panel = document.createElement("div");
    panel.className = "cb-panel";
    panel.innerHTML =
      "<h3>⛓ ChatBridge — " + PROVIDER + " continuity</h3>" +
      "<textarea readonly></textarea>" +
      '<div class="cb-row">' +
      '<button class="cb-btn primary" data-act="copy">Copy resume</button>' +
      '<button class="cb-btn" data-act="seed">Insert into composer</button>' +
      '<button class="cb-btn" data-act="json">Copy JSON</button>' +
      '<button class="cb-btn" data-act="close">Close</button>' +
      "</div>" +
      '<div class="cb-meta"></div>';

    document.body.appendChild(panel);
    var ta = panel.querySelector("textarea");
    var meta = panel.querySelector(".cb-meta");
    var resume = buildResume(history);
    ta.value = resume;
    meta.textContent = "Detected " + history.length + " message(s) · " + PROVIDER + " · resume keeps last " + Math.min(RECENT_TURNS, history.length) + " verbatim.";

    panel.addEventListener("click", function (e) {
      var act = e.target.getAttribute && e.target.getAttribute("data-act");
      if (act === "close") { panel.remove(); window.__cbPanelShown = false; }
      else if (act === "copy") {
        navigator.clipboard.writeText(ta.value).then(function () {
          meta.textContent = "✓ Resume copied to clipboard.";
        }, function () {
          ta.select(); document.execCommand("copy");
          meta.textContent = "✓ Resume copied (fallback).";
        });
      }
      else if (act === "json") {
        navigator.clipboard.writeText(JSON.stringify(history)).then(function () {
          meta.textContent = "✓ JSON copied.";
        });
      }
      else if (act === "seed") {
        var ok = seedComposer(ta.value, true);
        meta.textContent = ok ? "✓ Seeded the composer (sent)." : "⚠ Could not find composer — paste manually.";
      }
    });
  }

  var fab = document.createElement("button");
  fab.className = "cb-fab";
  fab.textContent = "⛓ Bridge";
  fab.onclick = showPanel;
  document.body.appendChild(fab);

  window.__ChatBridge = {
    provider: PROVIDER,
    extract: extractTranscript,
    resume: function () { return buildResume(extractTranscript()); },
    seed: seedComposer,
    open: showPanel,
  };
})();
