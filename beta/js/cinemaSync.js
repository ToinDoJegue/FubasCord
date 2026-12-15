// =========================================================================
// SALA DE CINEMA: funções puras (sem DOM nem Firebase), fáceis de testar
// =========================================================================

// Serviços que o catálogo conhece. O filme passa na tela de quem transmite;
// os links servem para a extensão abrir o título no navegador do transmissor.
export const SERVICES = {
  netflix: {
    id: 'netflix', home: 'https://www.netflix.com/browse', name: 'Netflix', color: '#e50914', tmdbId: 8, tmdbNames: ['netflix'],
    hosts: ['netflix.com'],
    search: (q) => `https://www.netflix.com/search?q=${encodeURIComponent(q)}`
  },
  prime: {
    id: 'prime', home: 'https://www.primevideo.com/', name: 'Prime Video', color: '#00a8e1', tmdbId: 119, tmdbNames: ['amazon prime video'],
    hosts: ['primevideo.com', 'amazon.com', 'amazon.com.br'],
    search: (q) => `https://www.primevideo.com/search/?phrase=${encodeURIComponent(q)}`
  },
  crunchyroll: {
    id: 'crunchyroll', home: 'https://www.crunchyroll.com/', name: 'Crunchyroll', color: '#f47521', tmdbId: 283, tmdbNames: ['crunchyroll'],
    hosts: ['crunchyroll.com'],
    search: (q) => `https://www.crunchyroll.com/search?q=${encodeURIComponent(q)}`
  },
  disney: {
    id: 'disney', home: 'https://www.disneyplus.com/', name: 'Disney+', color: '#1f6dff', tmdbId: 337, tmdbNames: ['disney plus', 'disney+'],
    hosts: ['disneyplus.com'],
    search: (q) => `https://www.disneyplus.com/search?q=${encodeURIComponent(q)}`
  },
  max: {
    id: 'max', home: 'https://play.max.com/', name: 'Max', color: '#2f46ff', tmdbId: 1899, tmdbNames: ['max', 'hbo max'],
    hosts: ['max.com', 'hbomax.com'],
    search: (q) => `https://play.max.com/search?q=${encodeURIComponent(q)}`
  }
};

// Botões "Abrir streaming": a aba abre no navegador de quem projeta (com a extensão)
export const OPEN_TARGETS = [
  ...Object.values(SERVICES).map(s => ({ id: s.id, name: s.name, color: s.color, url: s.home })),
  { id: 'youtube', name: 'YouTube', color: '#ff0033', url: 'https://www.youtube.com/' }
];

export const serviceFromUrl = (url) => {
  let h = '';
  try { h = new URL(String(url || '')).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return null; }
  return Object.values(SERVICES).find(s => s.hosts.some(x => h === x || h.endsWith('.' + x))) || null;
};

// Nome curto do site que está no telão (para mostrar "Netflix", "YouTube", "player")
export function siteLabel(url) {
  const svc = serviceFromUrl(url);
  if (svc) return svc.name;
  try {
    const h = new URL(String(url || '')).hostname.replace(/^www\./, '');
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return 'YouTube';
    if (/(^|\.)twitch\.tv$/.test(h)) return 'Twitch';
    return h || 'player';
  } catch (e) {
    return 'player';
  }
}

export function fmtClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

// Onde o player do transmissor deve estar agora. O transmissor grava o estado só quando muda
// (e a cada 15 s); quem assiste soma o tempo desde que recebeu a última atualização.
export function estimatePosition(status, receivedAt, now) {
  if (!status) return 0;
  const base = Math.max(0, Number(status.position) || 0);
  if (status.paused) return base;
  const elapsed = Math.max(0, (Number(now) - Number(receivedAt || now)) / 1000) * (Number(status.rate) || 1);
  const dur = Number(status.duration);
  const pos = base + elapsed;
  return Number.isFinite(dur) && dur > 0 ? Math.min(pos, dur) : pos;
}

// Comandos que qualquer pessoa da sala pode mandar para o player de quem transmite
export const CINEMA_ACTIONS = ['play', 'pause', 'toggle', 'seek', 'skip', 'open'];

export function normalizeCommand(raw) {
  if (!raw || !CINEMA_ACTIONS.includes(raw.action)) return null;
  const cmd = { id: String(raw.id || ''), action: raw.action, by: String(raw.by || ''), byName: String(raw.byName || raw.by || 'alguém').slice(0, 40) };
  if (raw.action === 'seek') {
    const v = Number(raw.value);
    if (!Number.isFinite(v) || v < 0) return null;
    cmd.value = v;
  } else if (raw.action === 'skip') {
    const v = Number(raw.value);
    if (!Number.isFinite(v) || v === 0 || Math.abs(v) > 600) return null;
    cmd.value = v;
  } else if (raw.action === 'open') {
    try {
      const u = new URL(String(raw.value || ''));
      if (!/^https:$/.test(u.protocol)) return null;
      cmd.value = u.href;
    } catch (e) {
      return null;
    }
  }
  return cmd.id ? cmd : null;
}

// Frase do aviso que aparece no telão ("Ana pausou", "Rafa voltou 10s")
export function describeCommand(cmd) {
  if (!cmd) return '';
  const who = cmd.byName || cmd.by || 'Alguém';
  switch (cmd.action) {
    case 'play': return `${who} deu play`;
    case 'pause': return `${who} pausou`;
    case 'toggle': return `${who} ${cmd.result === 'pause' ? 'pausou' : 'deu play'}`;
    case 'skip': return `${who} ${cmd.value < 0 ? 'voltou' : 'avançou'} ${Math.abs(Math.round(cmd.value))}s`;
    case 'seek': return `${who} pulou para ${fmtClock(cmd.value)}`;
    case 'open': return `${who} abriu outro título`;
    case 'blocked': return `${who} tentou digitar numa senha. Senha só no teclado de quem projeta.`;
    default: return '';
  }
}

// Qualidade da transmissão no telão. Filme é 24 fps: 30 fps bastam, e os bits vão para a nitidez.
// Cada espectador recebe uma cópia (conexão direta), então a resolução cai com muita gente.
export function cinemaQualityPlan({ peers = 1, rtt = 0, res = 'auto' } = {}) {
  let height = res === '720' ? 720 : res === '1080' ? 1080 : (peers <= 4 && rtt <= 200 ? 1080 : 720);
  const fps = 30;
  let bitrate = height >= 1080 ? 6000000 : 3500000;
  if (res === 'auto' && rtt > 250) bitrate = Math.round(bitrate * 0.7);
  return { height, fps, bitrate, audioBitrate: 192000, degradation: 'maintain-resolution' };
}

// Áudio do filme em estéreo e com bitrate alto. O navegador só manda Opus estéreo
// quando o outro lado anuncia stereo=1 no SDP, então ajustamos a descrição recebida.
export function preferStereoOpus(sdp, maxAverageBitrate = 192000) {
  if (typeof sdp !== 'string' || !sdp) return sdp;
  const pts = [...sdp.matchAll(/^a=rtpmap:(\d+) opus\/48000(?:\/2)?\r?$/gim)].map(m => m[1]);
  if (!pts.length) return sdp;
  let out = sdp;
  for (const pt of pts) {
    const re = new RegExp(`^(a=fmtp:${pt} )([^\\r\\n]*)`, 'm');
    out = out.replace(re, (_all, head, params) => {
      const kv = params.split(';').map(s => s.trim()).filter(Boolean).filter(p => !/^(stereo|sprop-stereo|maxaveragebitrate)=/i.test(p));
      kv.push('stereo=1', 'sprop-stereo=1', `maxaveragebitrate=${maxAverageBitrate}`);
      return head + kv.join(';');
    });
  }
  return out;
}

// ------------------------------------------------------------------ controle remoto da aba
// Quem assiste clica, rola e digita na aba transmitida. Posições vão de 0 a 1 (fração da imagem).
export const REMOTE_KEYS = ['Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];
const REMOTE_NAV = ['back', 'forward', 'reload'];
const frac = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 1 ? Math.round(n * 10000) / 10000 : null; };

export function normalizeInput(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').slice(0, 40);
  switch (raw.kind) {
    case 'click': {
      const x = frac(raw.x); const y = frac(raw.y);
      return x === null || y === null ? null : { id, kind: 'click', x, y, double: Boolean(raw.double) };
    }
    case 'wheel': {
      const x = frac(raw.x); const y = frac(raw.y);
      const dy = Math.max(-3000, Math.min(3000, Math.round(Number(raw.dy) || 0)));
      const dx = Math.max(-3000, Math.min(3000, Math.round(Number(raw.dx) || 0)));
      return x === null || y === null || (!dx && !dy) ? null : { id, kind: 'wheel', x, y, dx, dy };
    }
    case 'text': {
      const text = String(raw.text || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200);
      return text ? { id, kind: 'text', text } : null;
    }
    case 'key':
      return REMOTE_KEYS.includes(raw.key) ? { id, kind: 'key', key: raw.key } : null;
    case 'nav':
      return REMOTE_NAV.includes(raw.nav) ? { id, kind: 'nav', nav: raw.nav } : null;
    default:
      return null;
  }
}

// Ponto clicado no <video> → fração da imagem transmitida (descontando as faixas pretas)
export function videoFraction(clientX, clientY, rect, videoWidth, videoHeight) {
  if (!rect || !(videoWidth > 0) || !(videoHeight > 0) || !(rect.width > 0) || !(rect.height > 0)) return null;
  const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
  const w = videoWidth * scale;
  const h = videoHeight * scale;
  const x = (clientX - (rect.left + (rect.width - w) / 2)) / w;
  const y = (clientY - (rect.top + (rect.height - h) / 2)) / h;
  return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y };
}
