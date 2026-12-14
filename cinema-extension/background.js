// FubasCord Cinema: liga a página do FubasCord (bridge.js) à aba do filme (agent.js).
// A "aba do telão" é a que a roda controla. Ela é escolhida assim:
//   1. a aba aberta pelo catálogo do FubasCord;
//   2. ou a aba em que você clicou no ícone da extensão;
//   3. ou, se nenhuma foi escolhida, a primeira aba que começar a tocar um vídeo.
const VERSION = chrome.runtime.getManifest().version;
const pages = new Set();
const agents = new Map();   // port -> { tabId, frameId, status, at }
const tabMeta = new Map();  // tabId -> { title, url }
let telaoTab = null;
let restored = false;

async function restore() {
  if (restored) return;
  restored = true;
  try {
    const { telaoTab: saved } = await chrome.storage.session.get('telaoTab');
    if (Number.isInteger(saved)) {
      await chrome.tabs.get(saved).then(() => { telaoTab = saved; }).catch(() => {});
    }
  } catch (e) { /* sem storage.session */ }
}

function broadcast(msg) {
  for (const p of pages) {
    try { p.postMessage(msg); } catch (e) { pages.delete(p); }
  }
}

async function setTelao(tabId) {
  const old = telaoTab;
  if (old !== tabId) releaseDebugger();
  telaoTab = Number.isInteger(tabId) ? tabId : null;
  try { await chrome.storage.session.set({ telaoTab }); } catch (e) {}
  if (old !== null && old !== telaoTab) chrome.action.setBadgeText({ tabId: old, text: '' }).catch(() => {});
  if (telaoTab !== null) {
    chrome.action.setBadgeBackgroundColor({ tabId: telaoTab, color: '#ffb84a' }).catch(() => {});
    chrome.action.setBadgeText({ tabId: telaoTab, text: 'ON' }).catch(() => {});
  }
  sendCombinedStatus();
}

// Frame do telão que tem o vídeo (o mais recente que respondeu)
function telaoAgent() {
  let best = null;
  for (const [port, info] of agents) {
    if (info.tabId !== telaoTab || !info.status?.hasVideo) continue;
    if (!best || info.at > best.info.at) best = { port, info };
  }
  return best;
}

function sendCombinedStatus() {
  const a = telaoAgent();
  const meta = tabMeta.get(telaoTab) || {};
  const secretFocus = dbg.tabId === telaoTab && dbg.secret;
  if (!a) {
    broadcast({ type: 'status', hasVideo: false, title: meta.title || '', url: meta.url || '', secretFocus });
    return;
  }
  const s = a.info.status;
  broadcast({
    type: 'status', hasVideo: true, secretFocus,
    position: s.position, duration: s.duration, paused: s.paused, rate: s.rate,
    title: (a.info.frameId === 0 ? s.title : '') || meta.title || '',
    url: (a.info.frameId === 0 ? s.url : '') || meta.url || ''
  });
}

function openInTelao(url) {
  let ok = false;
  try { ok = new URL(url).protocol === 'https:'; } catch (e) {}
  if (!ok) return;
  const done = (tab) => { if (tab?.id !== undefined) setTelao(tab.id); broadcast({ type: 'opened' }); };
  if (telaoTab !== null) {
    chrome.tabs.update(telaoTab, { url, active: true }).then(done).catch(() => chrome.tabs.create({ url, active: true }).then(done));
  } else {
    chrome.tabs.create({ url, active: true }).then(done);
  }
}

chrome.runtime.onConnect.addListener(async (port) => {
  await restore();
  if (port.name === 'page') {
    pages.add(port);
    port.onDisconnect.addListener(() => pages.delete(port));
    port.onMessage.addListener((m) => {
      if (!m || typeof m !== 'object') return;
      if (m.type === 'hello') {
        port.postMessage({ type: 'ready', version: VERSION });
        sendCombinedStatus();
      } else if (m.type === 'input') {
        handleInput(m.input, m.by, m.byName).then((res) => port.postMessage({ type: 'input-result', ...res, by: m.by, byName: m.byName }));
      } else if (m.type === 'command') {
        if (m.action === 'open') { openInTelao(String(m.value || '')); return; }
        const a = telaoAgent();
        if (a) a.port.postMessage({ type: 'command', action: m.action, value: m.value });
      }
    });
    port.postMessage({ type: 'ready', version: VERSION });
    return;
  }

  if (port.name === 'agent') {
    const tabId = port.sender?.tab?.id;
    if (tabId === undefined) return;
    const info = { tabId, frameId: port.sender.frameId || 0, status: null, at: 0 };
    agents.set(port, info);
    port.onDisconnect.addListener(() => {
      agents.delete(port);
      if (tabId === telaoTab) sendCombinedStatus();
    });
    port.onMessage.addListener((m) => {
      if (!m || typeof m !== 'object') return;
      if (m.type === 'status') {
        if (info.frameId === 0 && (m.title || m.url)) tabMeta.set(tabId, { title: m.title || '', url: m.url || '' });
        info.status = m;
        info.at = Date.now();
        if (telaoTab === null && m.hasVideo && m.paused === false && m.duration > 60) setTelao(tabId);
        if (tabId === telaoTab) sendCombinedStatus();
      } else if (m.type === 'event' && tabId === telaoTab) {
        broadcast({ type: 'event', action: m.action, user: true, position: m.position, paused: m.paused });
      }
    });
  }
});

// Clique no ícone: esta aba vira (ou deixa de ser) o telão
chrome.action.onClicked.addListener(async (tab) => {
  await restore();
  await setTelao(telaoTab === tab.id ? null : tab.id);
});

// ------------------------------------------------------------ mexer na aba (controle remoto)
// Usa o protocolo do DevTools para que cliques e teclas cheguem como se fossem do mouse e do
// teclado de verdade (vários sites ignoram cliques simulados por script). Enquanto estiver
// ligado, o Chrome mostra a faixa "FubasCord Cinema começou a depurar este navegador".
const dbg = { tabId: null, secret: false, idleTimer: null, pollTimer: null };
const KEYS = {
  Enter: [13, 'Enter', '\r'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'], Tab: [9, 'Tab'], Escape: [27, 'Escape'],
  Space: [32, 'Space', ' ', ' '], ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'],
  ArrowRight: [39, 'ArrowRight'], PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'], Home: [36, 'Home'], End: [35, 'End']
};
const SECRET_EXPR = `(() => {
  let a = document.activeElement;
  try { while (a && (a.shadowRoot?.activeElement || a.contentDocument?.activeElement)) a = a.shadowRoot?.activeElement || a.contentDocument.activeElement; } catch (e) {}
  if (!a) return false;
  const ac = String(a.autocomplete || a.getAttribute?.('autocomplete') || '');
  return a.type === 'password' || /password|one-time-code|cc-number|cc-csc/i.test(ac) || /senha|password|cvv|cvc/i.test(String(a.name || '') + ' ' + String(a.id || ''));
})()`;

const cdp = (method, params = {}) => chrome.debugger.sendCommand({ tabId: dbg.tabId }, method, params);

async function ensureDebugger() {
  if (telaoTab === null) return false;
  if (dbg.tabId === telaoTab) return true;
  releaseDebugger();
  try {
    await chrome.debugger.attach({ tabId: telaoTab }, '1.3');
  } catch (e) {
    if (!/already attached/i.test(String(e?.message))) return false;
  }
  dbg.tabId = telaoTab;
  dbg.pollTimer = setInterval(pollSecret, 1000);
  return true;
}

function releaseDebugger() {
  clearInterval(dbg.pollTimer);
  clearTimeout(dbg.idleTimer);
  const t = dbg.tabId;
  dbg.tabId = null;
  dbg.secret = false;
  if (t !== null) chrome.debugger.detach({ tabId: t }).catch(() => {});
}

chrome.debugger.onDetach.addListener((src) => {
  if (src.tabId === dbg.tabId) { clearInterval(dbg.pollTimer); dbg.tabId = null; dbg.secret = false; sendCombinedStatus(); }
});

async function isSecretFocused() {
  try {
    const r = await cdp('Runtime.evaluate', { expression: SECRET_EXPR, returnByValue: true });
    return Boolean(r?.result?.value);
  } catch (e) {
    return false;
  }
}

async function pollSecret() {
  if (dbg.tabId === null) return;
  const s = await isSecretFocused();
  if (s !== dbg.secret) { dbg.secret = s; sendCombinedStatus(); }
}

async function viewport() {
  const m = await cdp('Page.getLayoutMetrics');
  const v = m.cssVisualViewport || m.visualViewport || {};
  return { w: v.clientWidth || 1280, h: v.clientHeight || 720 };
}

async function key(name) {
  const k = KEYS[name];
  if (!k) return;
  const [vk, code, text, keyName] = k;
  const base = { key: keyName || code, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text, unmodifiedText: text } : {}) });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

async function handleInput(inp) {
  if (!inp || typeof inp !== 'object') return { ok: false, reason: 'invalid' };
  if (telaoTab === null) return { ok: false, reason: 'no-tab' };
  if (inp.kind === 'nav') {
    if (inp.nav === 'back') await chrome.tabs.goBack(telaoTab).catch(() => {});
    else if (inp.nav === 'forward') await chrome.tabs.goForward(telaoTab).catch(() => {});
    else if (inp.nav === 'reload') await chrome.tabs.reload(telaoTab).catch(() => {});
    return { ok: true };
  }
  if (!(await ensureDebugger())) return { ok: false, reason: 'debugger' };
  clearTimeout(dbg.idleTimer);
  dbg.idleTimer = setTimeout(releaseDebugger, 5 * 60 * 1000); // 5 min sem ninguém mexer: solta a aba
  try {
    if (inp.kind === 'click' || inp.kind === 'wheel') {
      const x = Number(inp.x); const y = Number(inp.y);
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return { ok: false, reason: 'invalid' };
      const vp = await viewport();
      const px = Math.round(x * vp.w); const py = Math.round(y * vp.h);
      if (inp.kind === 'wheel') {
        await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: px, y: py, deltaX: Number(inp.dx) || 0, deltaY: Number(inp.dy) || 0 });
      } else {
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
        await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', clickCount: 1 });
        await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', clickCount: 1 });
        setTimeout(pollSecret, 150);
      }
    } else if (inp.kind === 'text') {
      // Senha nunca pelo controle remoto: quem projeta digita no próprio teclado
      if (await isSecretFocused()) { dbg.secret = true; sendCombinedStatus(); return { ok: false, reason: 'password' }; }
      const text = String(inp.text || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200);
      if (text) await cdp('Input.insertText', { text });
    } else if (inp.kind === 'key') {
      await key(inp.key);
      setTimeout(pollSecret, 150);
    } else {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'debugger' };
  }
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  tabMeta.delete(tabId);
  await restore();
  if (tabId === telaoTab) setTelao(null);
});
