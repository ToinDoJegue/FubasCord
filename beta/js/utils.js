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

export function showToast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

export function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
}

export function formatMessageText(raw) {
  let safe = escapeHtml(raw);
  safe = safe.replace(/`([^`]+)`/g, '<code class="bg-[#1e1f22] px-1.5 py-0.5 rounded text-xs font-mono text-[#eb459e]">$1</code>');
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong class="text-white font-semibold">$1</strong>');
  safe = safe.replace(/\*([^*]+)\*/g, '<em class="italic">$1</em>');
  safe = safe.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="text-[#00a8fc] hover:underline">$1</a>');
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
