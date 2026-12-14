// Agente do telão: roda em cada aba e frame. Acha o vídeo principal, conta para a
// extensão onde ele está (tempo, pausa, título) e obedece os comandos da roda.
(() => {
  if (window.__fubasCinemaAgent) return;
  window.__fubasCinemaAgent = true;

  const isTop = window === window.top;
  const isNetflix = /(^|\.)netflix\.com$/.test(location.hostname);
  let port = null;
  let dead = false;
  let video = null;
  let suppressUntil = 0;
  let lastStatusJson = '';
  let lastStatusAt = 0;
  let tick = 0;

  // ------------------------------------------------------------ conexão com a extensão
  function connect() {
    if (dead || port) return port;
    try {
      port = chrome.runtime.connect({ name: 'agent' });
    } catch (e) {
      dead = true;
      return null;
    }
    port.onMessage.addListener(onCommand);
    port.onDisconnect.addListener(() => { port = null; lastStatusJson = ''; });
    return port;
  }
  function send(msg) {
    if (!connect()) return;
    try { port.postMessage(msg); } catch (e) { port = null; }
  }

  // ------------------------------------------------------------ achar o vídeo
  function collectVideos(root, out, depth = 0) {
    root.querySelectorAll('video').forEach(v => out.push(v));
    if (out.length || depth > 3) return out;
    // Disney+ e outros guardam o player dentro de shadow DOM
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) collectVideos(el.shadowRoot, out, depth + 1);
      if (out.length) break;
    }
    return out;
  }

  function score(v) {
    const r = v.getBoundingClientRect();
    const area = Math.max(0, r.width) * Math.max(0, r.height);
    if (area < 200 * 110) return -1;
    if (!(v.readyState > 0) && !v.currentSrc) return -1;
    let s = area;
    if (!v.paused) s *= 3;
    if (Number.isFinite(v.duration) && v.duration > 120) s *= 2;
    return s;
  }

  function pickVideo() {
    if (video && video.isConnected && score(video) > 0 && (tick % 5 !== 0)) return video;
    const list = collectVideos(document, []);
    let best = null;
    let bestScore = 0;
    for (const v of list) {
      const s = score(v);
      if (s > bestScore) { best = v; bestScore = s; }
    }
    if (best !== video) attach(best);
    return video;
  }

  function attach(v) {
    if (video) ['play', 'pause', 'seeked'].forEach(ev => video.removeEventListener(ev, onMediaEvent));
    video = v;
    if (video) ['play', 'pause', 'seeked'].forEach(ev => video.addEventListener(ev, onMediaEvent));
  }

  // Alguém mexeu direto no player do site
  function onMediaEvent(e) {
    if (Date.now() < suppressUntil) { sendStatus(true); return; }
    const action = e.type === 'seeked' ? 'seek' : e.type;
    send({ type: 'event', action, user: true, position: video?.currentTime || 0, paused: video?.paused !== false });
    sendStatus(true);
  }

  // ------------------------------------------------------------ título bonito
  const TITLE_SELECTORS = [
    '[data-uia="video-title"]',                                   // Netflix
    '.atvwebplayersdk-title-text',                                // Prime Video
    '.atvwebplayersdk-subtitle-text',
    '[data-testid="title-field"]',                                // Max
    'h1.title', '[data-t="show-title-link"]', 'h1.heading--nKNOf' // Crunchyroll
  ];
  function pageTitle() {
    const ms = navigator.mediaSession?.metadata;
    if (ms?.title) return [ms.title, ms.artist].filter(Boolean).join(' · ');
    const parts = [];
    for (const sel of TITLE_SELECTORS) {
      const el = document.querySelector(sel);
      const t = el?.textContent?.replace(/\s+/g, ' ').trim();
      if (t && !parts.includes(t)) parts.push(t);
      if (parts.length >= 2) break;
    }
    if (parts.length) return parts.join(' · ');
    return String(document.title || '')
      .replace(/\s*[|\-–—]\s*(Netflix|Prime Video|Crunchyroll|Disney\+|Max|YouTube|Twitch)\s*$/i, '')
      .replace(/^\(\d+\)\s*/, '')
      .trim();
  }

  function hasBigIframe() {
    for (const f of document.querySelectorAll('iframe')) {
      const r = f.getBoundingClientRect();
      if (r.width >= 400 && r.height >= 225) return true;
    }
    return false;
  }

  // ------------------------------------------------------------ status
  function sendStatus(force = false) {
    const v = pickVideo();
    // Aba ou frame sem vídeo não precisa nem conectar. A página de cima de um player em iframe
    // (Crunchyroll) conecta para mandar o título.
    if (!v && !port && (!isTop || !hasBigIframe())) return;
    const status = v ? {
      type: 'status',
      hasVideo: true,
      position: Number(v.currentTime) || 0,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      paused: v.paused,
      rate: v.playbackRate || 1,
      top: isTop
    } : { type: 'status', hasVideo: false, top: isTop };
    if (isTop) { status.title = pageTitle().slice(0, 140); status.url = location.href; }
    const json = JSON.stringify({ ...status, position: Math.round((status.position || 0) * 2) / 2 });
    const now = Date.now();
    // Tocando: manda a cada segundo. Parado e igual: a cada 5 s.
    if (!force && json === lastStatusJson && (status.paused !== false || !status.hasVideo) && now - lastStatusAt < 5000) return;
    lastStatusJson = json;
    lastStatusAt = now;
    send(status);
  }

  // ------------------------------------------------------------ comandos
  let nfSeq = 0;
  function netflix(cmd, ms) {
    return new Promise((resolve) => {
      const id = ++nfSeq;
      const onReply = (e) => {
        if (e.source !== window || e.data?.source !== 'fubas-netflix' || e.data.id !== id) return;
        window.removeEventListener('message', onReply);
        resolve(Boolean(e.data.ok));
      };
      window.addEventListener('message', onReply);
      window.postMessage({ source: 'fubas-agent', id, cmd, ms }, '*');
      setTimeout(() => { window.removeEventListener('message', onReply); resolve(false); }, 600);
    });
  }

  async function onCommand(m) {
    if (!m || m.type !== 'command') return;
    const v = pickVideo();
    if (!v) return;
    suppressUntil = Date.now() + 1500;
    const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
    let target = null;
    if (m.action === 'seek') target = Number(m.value);
    if (m.action === 'skip') target = (Number(v.currentTime) || 0) + Number(m.value);
    try {
      if (target !== null && Number.isFinite(target)) {
        target = Math.max(0, Math.min(target, dur - 1));
        if (isNetflix && await netflix('seek', target * 1000)) { /* ok */ }
        else v.currentTime = target;
      } else if (m.action === 'play') {
        if (!(isNetflix && await netflix('play'))) await v.play();
      } else if (m.action === 'pause') {
        if (!(isNetflix && await netflix('pause'))) v.pause();
      }
    } catch (e) { /* o site recusou (ex.: autoplay); o status mostra o estado real */ }
    setTimeout(() => sendStatus(true), 250);
  }

  // ------------------------------------------------------------ loop
  setInterval(() => { tick++; sendStatus(false); }, 1000);
  if (isTop) setTimeout(() => sendStatus(true), 500);
})();
