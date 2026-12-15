// =========================================================================
// UTILITÁRIOS, FORMATAÇÃO E ÁUDIO DE INTERFACE
// =========================================================================
import { state } from './state.js';

export function normUser(u) {
  return String(u || '').trim().toLowerCase();
}

export function isCurrentUserAdmin() {
  return Boolean(state.currentUser && state.currentUser.isAdmin === true);
}

export function logNetEvent(cat, msg) {
  const now = new Date();
  const t = now.toTimeString().split(' ')[0] + '.' + String(now.getMilliseconds()).padStart(3, '0');
  state.netEventLogs.push({ t, cat, msg });
  if (state.netEventLogs.length > 80) state.netEventLogs.shift();
}

export function copyTextSafe(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch (e) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
      return true;
    }
    return false;
  }
}

export function formatBytesCompact(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

export function playTone(freq, duration = 0.12, type = 'sine', delay = 0) {
  if (state.isDeafened) return;
  try {
    if (!state.audioCtx) state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = state.audioCtx.createOscillator();
    const gain = state.audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, state.audioCtx.currentTime + delay);
    gain.gain.setValueAtTime(0.06, state.audioCtx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.001, state.audioCtx.currentTime + delay + duration);
    osc.connect(gain);
    gain.connect(state.audioCtx.destination);
    osc.start(state.audioCtx.currentTime + delay);
    osc.stop(state.audioCtx.currentTime + delay + duration);
  } catch (e) {}
}

// Sons de aviso: alguém entrou ou saiu da sua roda de voz, ou chegou mensagem
export const playPeerJoinSound = () => { playTone(587, 0.09, 'sine', 0); playTone(784, 0.12, 'sine', 0.09); };
export const playPeerLeaveSound = () => { playTone(659, 0.09, 'sine', 0); playTone(440, 0.14, 'sine', 0.09); };
export const playMessageSound = () => { playTone(988, 0.07, 'triangle', 0); playTone(1319, 0.1, 'triangle', 0.07); };

export function showToast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

// Ícone em traço do sprite definido no index.html (ex: ic('trash', 'w-4 h-4'))
export function ic(name, cls = 'w-4 h-4') {
  return `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

// ---------- Avatares: foto de perfil ou inicial do apelido ----------
const isSafePhoto = (p) => typeof p === 'string' && /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(p);

export function avatarParts(key, fallback = {}) {
  const k = normUser(key);
  const u = state.usersMap[k] || (state.currentUser && normUser(state.currentUser.username) === k ? state.currentUser : {}) || {};
  const name = String(u.name || fallback.name || k || '?').trim();
  return {
    photo: isSafePhoto(u.photo) ? u.photo : (isSafePhoto(fallback.photo) ? fallback.photo : ''),
    color: u.color || fallback.color || '#6f7dff',
    letter: (Array.from(name)[0] || '?').toUpperCase()
  };
}

// Retorna o HTML do avatar. `cls` define tamanho e fonte; `attrs` permite data-* extras.
export function avatarHtml(key, fallback = {}, cls = 'w-8 h-8 text-sm', attrs = '') {
  const { photo, color, letter } = avatarParts(key, fallback);
  if (photo) {
    return `<div ${attrs} class="${cls} rounded-full overflow-hidden shrink-0 bg-[#0f1326]"><img src="${photo}" alt="" class="w-full h-full object-cover pointer-events-none" draggable="false" /></div>`;
  }
  return `<div ${attrs} style="background:${escapeHtml(color)}" class="${cls} rounded-full flex items-center justify-center font-display font-bold text-white shrink-0 select-none">${escapeHtml(letter)}</div>`;
}

// Pinta um elemento de avatar já existente no HTML (barra do usuário, cartão de sessão salva)
export function paintAvatarEl(el, user) {
  if (!el || !user) return;
  const { photo, color, letter } = avatarParts(user.username, user);
  el.classList.add('overflow-hidden', 'font-display');
  if (photo) {
    el.style.backgroundColor = '#0f1326';
    el.innerHTML = `<img src="${photo}" alt="" class="w-full h-full object-cover pointer-events-none" draggable="false" />`;
  } else {
    el.style.backgroundColor = color;
    el.textContent = letter;
  }
}

// Reduz e recorta a imagem em quadrado para virar foto de perfil leve (~10-20 KB)
export function imageFileToAvatarDataUrl(file, size = 192) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('Arquivo não é uma imagem'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Imagem inválida'));
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        canvas.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- Temas de fundo ----------
export const THEMES = [
  { id: 'pervinca', name: 'Pervinca', bg: '#0b0e1a', a: '#6f7dff', b: '#b4b0ff' },
  { id: 'aurora', name: 'Aurora', bg: '#06131a', a: '#2ee6b8', b: '#7a6cff' },
  { id: 'por-do-sol', name: 'Pôr do sol', bg: '#160b16', a: '#ff6b8b', b: '#ffae5c' },
  { id: 'oceano', name: 'Oceano', bg: '#05101f', a: '#3aa8ff', b: '#36e0e0' },
  { id: 'galaxia', name: 'Galáxia', bg: '#0a0716', a: '#a66bff', b: '#ff7ad9' },
  { id: 'grafite', name: 'Grafite', bg: '#0d0e12', a: '#8a8fa3', b: '#5c6070' }
];
const THEME_KEY = 'fubascord_theme';

export function applyTheme(themeId) {
  const theme = THEMES.find(t => t.id === themeId) || THEMES[0];
  document.body.dataset.theme = theme.id;
  try { localStorage.setItem(THEME_KEY, theme.id); } catch (e) {}
  return theme.id;
}

export function getSavedTheme() {
  try { return localStorage.getItem(THEME_KEY) || THEMES[0].id; } catch (e) { return THEMES[0].id; }
}

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
}

// Texto para virar argumento JS dentro de onclick="f(...)": gera "texto" com aspas e escapes,
// e depois escapa para HTML. Use SEM aspas em volta: onclick="f(${jsStr(x)})".
// (escapeHtml sozinho não basta: o navegador desfaz &#39; antes de rodar o JS.)
export function jsStr(s) {
  return escapeHtml(JSON.stringify(String(s ?? '')));
}

// Mesmo critério para @usuário no cadastro, no login e na sessão salva
export function sanitizeUsername(u) {
  return normUser(u).replace(/[^a-z0-9._-]/g, '');
}

// Imagem enviada no chat: só data URL de imagem (o envio sempre gera JPEG)
export const isSafeChatImage = (p) => typeof p === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(p);

export function formatMessageText(raw) {
  let safe = escapeHtml(raw);
  safe = safe.replace(/`([^`]+)`/g, '<code class="bg-[#0f1326] px-1.5 py-0.5 rounded text-xs font-mono text-[#ff78c4]">$1</code>');
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong class="text-white font-semibold">$1</strong>');
  safe = safe.replace(/\*([^*]+)\*/g, '<em class="italic">$1</em>');
  // Pontuação no fim ("veja https://x.com.") fica fora do link
  safe = safe.replace(/(https?:\/\/[^\s<]+?)([.,!?:)\]]*)(?=\s|<|$)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="text-[#5cc6ff] hover:underline">$1</a>$2');
  return safe;
}

export async function hashPassword(pw) {
  const data = new TextEncoder().encode('fubascord_salt_' + pw);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function applyRegistrationLockUI() {
  const closedBanner = document.getElementById('register-closed-banner');
  const fieldsWrap = document.getElementById('register-fields-wrap');
  if (!closedBanner || !fieldsWrap) return;

  const hasAnyAdmin = Object.values(state.usersMap).some(u => u && u.isAdmin === true);
  const isClosed = hasAnyAdmin && state.securityConfig.registrationsOpen === false;

  if (isClosed) {
    closedBanner.classList.remove('hidden');
    fieldsWrap.classList.add('hidden');
  } else {
    closedBanner.classList.add('hidden');
    fieldsWrap.classList.remove('hidden');
  }
}

// =========================================================================
// SALAS: visibilidade, quem administra e quem entra em cada roda de voz
// visibility 'private' = só o dono (ownerId) e os convidados (members) veem
// allowedRoles na roda de voz = só esses cargos veem e entram (vazio = todos)
// =========================================================================
export const ROOM_PHOTO_RE = /^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/=]+$/i;
const meKey = () => normUser(state.currentUser?.username);

export function isPrivateServer(srv) {
  return srv?.visibility === 'private';
}

export function isServerOwner(srv) {
  return Boolean(srv && meKey() && normUser(srv.ownerId) === meKey());
}

export function canSeeServer(srv) {
  if (!srv) return false;
  if (!isPrivateServer(srv)) return true;
  const me = meKey();
  if (!me) return false;
  return isServerOwner(srv) || (Array.isArray(srv.members) && srv.members.map(normUser).includes(me));
}

export function canManageServer(srv) {
  if (!srv || !state.currentUser) return false;
  if (isPrivateServer(srv)) return isServerOwner(srv) || (isCurrentUserAdmin() && canSeeServer(srv));
  return isCurrentUserAdmin();
}

export function visibleServers() {
  return Object.values(state.serversMap).filter(canSeeServer);
}

export function voiceAllowedRoles(ch) {
  return Array.isArray(ch?.allowedRoles) ? ch.allowedRoles.filter(Boolean) : [];
}

export function canAccessVoice(srv, ch) {
  const allowed = voiceAllowedRoles(ch);
  if (!allowed.length) return true;
  if (canManageServer(srv)) return true;
  const myRole = srv?.memberRoles?.[meKey()];
  return Boolean(myRole && allowed.includes(myRole));
}

export function roomPhotoSrc(srv) {
  // GIF grande: guardado em pedaços, juntado em state.roomPhotoCache quando termina de baixar
  if (srv?.photoId && srv?.photoChunks > 0) {
    const cached = state.roomPhotoCache?.[srv.photoId];
    return typeof cached === 'string' && ROOM_PHOTO_RE.test(cached) ? cached : '';
  }
  return typeof srv?.photo === 'string' && ROOM_PHOTO_RE.test(srv.photo) ? srv.photo : '';
}

// ------------------------------------------------------------------ sala de cinema
// Telão: roda de voz com kind 'cinema'. Quem transmite é o projetor, e todo mundo controla o player.
export const CINEMA_KIND = 'cinema';
export const isCinemaChannel = (ch) => ch?.kind === CINEMA_KIND;
export const isCinemaServer = (srv) => srv?.kind === CINEMA_KIND;

// Servidor e roda de voz em que eu estou agora
export function connectedVoiceContext() {
  if (!state.connectedVoiceChannelId) return { serverId: null, server: null, channel: null };
  const serverId = state.connectedVoiceServerId || state.voiceStatesMap[meKey()]?.serverId || state.activeServerId;
  const server = state.serversMap[serverId] || null;
  const channel = server?.channels?.find(c => c.id === state.connectedVoiceChannelId) || null;
  return { serverId, server, channel };
}

export const inCinemaChannel = () => isCinemaChannel(connectedVoiceContext().channel);
