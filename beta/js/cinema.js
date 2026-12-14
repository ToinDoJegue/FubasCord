// =========================================================================
// SALA DE CINEMA (TELÃO)
// Quem tem o filme transmite a tela (aba da Netflix, Prime, Crunchyroll, YouTube,
// um player de vídeo...). A extensão "FubasCord Cinema", instalada no navegador de
// quem transmite, deixa qualquer pessoa da roda dar play, pausar, voltar e avançar.
//
// Documento cinema/{servidor__roda}:
//   host, hostName      quem está projetando agora
//   hostHasExt          se a extensão respondeu no navegador de quem transmite
//   status              { position, duration, paused, rate, title, url, site, hasVideo }
//                       gravado quando muda (e a cada 15 s); quem assiste estima o resto
//   cmd                 último comando mandado por alguém da roda (o transmissor executa)
//   lastAction          o que aconteceu de fato, para o aviso "Ana pausou" no telão
//   next                título escolhido no catálogo para ver em seguida
// =========================================================================
import { state } from './state.js';
import {
  normUser, escapeHtml, showToast, ic, jsStr, isCurrentUserAdmin,
  connectedVoiceContext, isCinemaChannel
} from './utils.js';
import { docPath, colPath, getDoc, setDoc, addDoc, deleteDoc, onSnapshot } from './firebase.js';
import { openModal } from './modals.js';
import {
  SERVICES, OPEN_TARGETS, serviceFromUrl, siteLabel, fmtClock, estimatePosition, normalizeCommand, describeCommand,
  normalizeInput, videoFraction
} from './cinemaSync.js';

export const CINEMA_EXTENSION_URL = 'https://github.com/ToinDoJegue/FubasCord/tree/main/cinema-extension';
const HELP_SEEN_KEY = 'fubascord.cinemaHelpSeen';
const STATUS_HEARTBEAT_MS = 15000;
const MIN_PUBLISH_GAP_MS = 700;

let cinemaKey = null;
let cinemaDoc = null;
let unsubscribe = null;
let firstSnapshot = true;
let statusReceivedAt = 0;      // hora local em que o status do transmissor chegou
let statusJson = '';
let lastNoticeId = null;
const handledCmdIds = new Set();
let autoWatchedHost = null;
let wasHost = false;
let tickTimer = null;
let dragging = false;
let noticeTimer = null;
let idleTimer = null;

// Extensão no navegador desta pessoa
const ext = { present: false, version: '', status: null, statusAt: 0 };
let lastPublished = null;
let lastPublishAt = 0;
let publishPending = null;

const me = () => normUser(state.currentUser?.username);
const myName = () => state.currentUser?.name || me();
const newId = () => `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function cinemaContext() {
  const ctx = connectedVoiceContext();
  if (!isCinemaChannel(ctx.channel)) return null;
  return { ...ctx, key: `${ctx.serverId}__${ctx.channel.id}` };
}

// Quem está projetando no telão da minha roda
export function cinemaHost() {
  const ctx = cinemaContext();
  if (!ctx) return null;
  const streamers = Object.values(state.voiceStatesMap)
    .filter(v => v.channelId === ctx.channel.id && v.isStreaming)
    .map(v => normUser(v.username));
  if (state.isSharingScreen && !streamers.includes(me())) streamers.push(me());
  if (!streamers.length) return null;
  if (state.isSharingScreen) return me();
  const docHost = normUser(cinemaDoc?.host);
  return streamers.includes(docHost) ? docHost : streamers[0];
}
const iAmHost = () => Boolean(state.isSharingScreen && cinemaHost() === me());

function hostName(host) {
  if (!host) return '';
  if (host === me()) return 'você';
  return state.voiceStatesMap[host]?.name || state.usersMap[host]?.name || cinemaDoc?.hostName || host;
}

// Status mostrado na barra: o da minha extensão se eu projeto, senão o que o transmissor gravou
function viewStatus() {
  if (iAmHost()) return { status: ext.status, at: ext.statusAt, hasExt: ext.present };
  const host = cinemaHost();
  const fromHost = cinemaDoc && normUser(cinemaDoc.host) === host;
  return {
    status: fromHost ? cinemaDoc.status || null : null,
    at: statusReceivedAt,
    hasExt: fromHost ? cinemaDoc.hostHasExt !== false && Boolean(cinemaDoc.status) : false
  };
}

function currentPosition() {
  const { status, at } = viewStatus();
  return estimatePosition(status, at, Date.now());
}

async function writeCinema(patch) {
  if (!cinemaKey) return;
  cinemaDoc = { ...(cinemaDoc || {}), ...patch };
  if (!state.isCloudReady) return;
  await setDoc(docPath('cinema', cinemaKey), patch, { merge: true });
}

// ------------------------------------------------------------------ extensão (ponte via postMessage)
function extSend(msg) {
  window.postMessage({ source: 'fubascord-page', ...msg }, '*');
}

function onWindowMessage(e) {
  if (e.source !== window || !e.data || e.data.source !== 'fubascord-ext') return;
  const d = e.data;
  if (d.type === 'ready') {
    const before = ext.present;
    ext.present = true;
    ext.version = String(d.version || '');
    if (!before) { renderCinema(); if (iAmHost()) publishStatus(true); }
  } else if (d.type === 'status') {
    ext.present = true;
    ext.status = sanitizeStatus(d);
    ext.statusAt = Date.now();
    if (iAmHost()) publishStatus(false);
    renderCinemaControls();
  } else if (d.type === 'event' && d.user) {
    // A pessoa que projeta mexeu direto no player (no site): avisa a roda
    if (!iAmHost()) return;
    const action = ['play', 'pause', 'seek'].includes(d.action) ? d.action : null;
    if (!action) return;
    const done = { id: newId(), action, by: me(), byName: myName(), ...(action === 'seek' ? { value: Number(d.position) || 0 } : {}) };
    showNotice(describeCommand(done));
    writeCinema({ lastAction: { ...done, at: Date.now() } }).catch(() => {});
  } else if (d.type === 'input-result') {
    if (d.ok === false && d.reason === 'password' && iAmHost()) {
      const done = { id: newId(), action: 'blocked', by: String(d.by || ''), byName: String(d.byName || 'Alguém').slice(0, 40) };
      showNotice(describeCommand(done));
      writeCinema({ lastAction: { ...done, at: Date.now() } }).catch(() => {});
    } else if (d.ok === false && d.reason === 'debugger') {
      showToast('O navegador não deixou a extensão controlar a aba. Feche o DevTools dessa aba e tente de novo.');
    }
  } else if (d.type === 'opened') {
    showToast('Abri no navegador de quem transmite. Dê play quando estiver pronto.');
  }
}

function sanitizeStatus(d) {
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    hasVideo: Boolean(d.hasVideo),
    secretFocus: Boolean(d.secretFocus),
    position: Math.max(0, num(d.position)),
    duration: Math.max(0, num(d.duration)),
    paused: d.paused !== false,
    rate: num(d.rate) || 1,
    title: String(d.title || '').slice(0, 140),
    url: /^https?:\/\//.test(String(d.url || '')) ? String(d.url).slice(0, 500) : ''
  };
}

// Transmissor: grava o status quando muda e a cada 15 s
function publishStatus(force) {
  if (!iAmHost() || !cinemaKey) return;
  const s = ext.status;
  const now = Date.now();
  const status = s ? { ...s, site: siteLabel(s.url) } : null;
  const prev = lastPublished;
  const changed = force || !prev !== !status || (status && (
    prev.paused !== status.paused ||
    prev.title !== status.title ||
    prev.url !== status.url ||
    prev.hasVideo !== status.hasVideo ||
    prev.secretFocus !== status.secretFocus ||
    Math.abs((prev.duration || 0) - (status.duration || 0)) > 2 ||
    Math.abs(estimatePosition(prev, lastPublishAt, now) - status.position) > 1.5
  ));
  if (!changed && now - lastPublishAt < STATUS_HEARTBEAT_MS) return;
  if (now - lastPublishAt < MIN_PUBLISH_GAP_MS) {
    clearTimeout(publishPending);
    publishPending = setTimeout(() => publishStatus(true), MIN_PUBLISH_GAP_MS);
    return;
  }
  lastPublished = status;
  lastPublishAt = now;
  writeCinema({ host: me(), hostName: myName(), hostHasExt: ext.present, status }).catch(() => {});
}

// ------------------------------------------------------------------ comandos
export async function cinemaCommand(action, value) {
  if (!cinemaKey) return;
  const host = cinemaHost();
  if (!host) { showToast('O telão está desligado. Alguém precisa transmitir o filme.'); return; }
  const raw = { id: newId(), action, by: me(), byName: myName(), ...(value !== undefined ? { value } : {}) };
  const cmd = normalizeCommand(raw);
  if (!cmd) return;
  if (host === me()) { executeCommand(cmd); return; }
  if (!viewStatus().hasExt) {
    showToast(`${hostName(host)} precisa da extensão FubasCord Cinema para vocês controlarem o player.`);
    return;
  }
  // Mostra na hora, sem esperar o transmissor confirmar
  const st = viewStatus().status;
  if (st && cinemaDoc?.status) {
    const pos = currentPosition();
    const next = { ...cinemaDoc.status, position: pos };
    if (cmd.action === 'toggle') next.paused = !st.paused;
    if (cmd.action === 'play') next.paused = false;
    if (cmd.action === 'pause') next.paused = true;
    if (cmd.action === 'skip') next.position = Math.max(0, pos + cmd.value);
    if (cmd.action === 'seek') next.position = cmd.value;
    cinemaDoc = { ...cinemaDoc, status: next };
    statusReceivedAt = Date.now();
    statusJson = JSON.stringify(next);
    renderCinemaControls();
  }
  try {
    await writeCinema({ cmd: { ...cmd, to: host, at: Date.now() } });
  } catch (err) {
    showToast('Não deu para mandar o comando. Tente de novo.');
  }
}

function allowedOpenUrl(url) {
  if (serviceFromUrl(url)) return true;
  try { return /(^|\.)youtube\.com$/.test(new URL(url).hostname); } catch (e) { return false; }
}

function executeCommand(cmd) {
  if (!cmd || handledCmdIds.has(cmd.id)) return;
  handledCmdIds.add(cmd.id);
  if (handledCmdIds.size > 200) handledCmdIds.delete(handledCmdIds.values().next().value);
  if (!ext.present) {
    if (cmd.by !== me()) showToast(`${cmd.byName} tentou controlar o filme. Instale a extensão FubasCord Cinema para isso funcionar.`);
    else showToast('Instale a extensão FubasCord Cinema neste navegador para controlar o player por aqui.');
    return;
  }
  if (cmd.action === 'open' && !allowedOpenUrl(cmd.value)) return;
  const st = ext.status;
  const done = { ...cmd };
  if (cmd.action === 'toggle') done.result = st?.paused === false ? 'pause' : 'play';
  const action = cmd.action === 'toggle' ? done.result : cmd.action;
  extSend({ type: 'command', action, value: cmd.value });
  showNotice(describeCommand(done));
  writeCinema({ lastAction: { ...done, at: Date.now() } }).catch(() => {});
}

export const cinemaTogglePlay = () => cinemaCommand('toggle');
export const cinemaSkip = (sec) => cinemaCommand('skip', Number(sec));

export const cinemaSeekPreview = (val) => {
  dragging = true;
  const { status } = viewStatus();
  const dur = Number(status?.duration) || 0;
  const el = document.getElementById('cinema-time');
  if (el && dur > 0) el.textContent = `${fmtClock((Number(val) / 1000) * dur)} / ${fmtClock(dur)}`;
};

export const cinemaSeekCommit = (val) => {
  dragging = false;
  const { status } = viewStatus();
  const dur = Number(status?.duration) || 0;
  if (dur > 0) cinemaCommand('seek', Math.round((Number(val) / 1000) * dur));
};

// ------------------------------------------------------------------ aviso no telão
function showNotice(text) {
  const el = document.getElementById('cinema-notice');
  if (!el || !text) return;
  el.textContent = text;
  el.classList.add('is-on');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.remove('is-on'), 2600);
}

// ------------------------------------------------------------------ assinatura do documento
function onCinemaSnapshot(data) {
  const prevHost = normUser(cinemaDoc?.host);
  cinemaDoc = data;
  const newStatusJson = JSON.stringify(data?.status || null);
  if (newStatusJson !== statusJson) { statusJson = newStatusJson; statusReceivedAt = Date.now(); }

  const la = data?.lastAction;
  if (la?.id && la.id !== lastNoticeId) {
    if (!firstSnapshot && la.by !== me()) showNotice(describeCommand(la));
    lastNoticeId = la.id;
  }

  const cmd = data?.cmd;
  if (cmd?.id) {
    if (firstSnapshot) handledCmdIds.add(cmd.id); // comando velho, de antes de eu chegar
    else if (iAmHost() && normUser(cmd.to) === me()) executeCommand(normalizeCommand(cmd));
  }
  firstSnapshot = false;
  if (prevHost !== normUser(data?.host)) renderCinema();
  else { renderCinemaInfo(); renderCinemaControls(); }
}

export function syncCinemaSubscription() {
  const ctx = cinemaContext();
  const key = ctx?.key || null;
  if (key !== cinemaKey) {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    cinemaKey = key;
    cinemaDoc = null;
    statusJson = '';
    firstSnapshot = true;
    autoWatchedHost = null;
    lastPublished = null;
    if (key) {
      extSend({ type: 'hello' });
      if (state.isCloudReady) {
        unsubscribe = onSnapshot(docPath('cinema', key), (snap) => onCinemaSnapshot(snap.exists() ? snap.data() : null),
          (err) => console.warn('Telão indisponível:', err));
      } else {
        firstSnapshot = false;
      }
    }
  }

  // Virei (ou deixei de ser) o projetor
  const host = iAmHost();
  if (host && !wasHost) {
    startInputListener();
    lastPublished = null;
    extSend({ type: 'hello' });
    publishStatus(true);
    if (!ext.present) showToast('Para a roda controlar o filme, instale a extensão FubasCord Cinema neste navegador.');
  } else if (!host && wasHost && cinemaKey) {
    writeCinema({ host: null, status: null, hostHasExt: false }).catch(() => {});
  }
  if (!host) stopInputListener();
  if (!h0() && remoteOn) setRemote(false);
  wasHost = host;

  // Entrou no telão com filme passando: já abre a transmissão
  const h = cinemaHost();
  if (h && h !== me() && autoWatchedHost !== h && !state.watchingStreamId) {
    autoWatchedHost = h;
    setTimeout(() => { if (!state.watchingStreamId && cinemaHost() === h) window.watchMemberStream?.(h); }, 0);
  }
  if (!h) autoWatchedHost = null;

  if (key && !tickTimer) tickTimer = setInterval(() => renderCinemaControls(), 500);
  if (!key && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  renderCinema();
}

// Parou de transmitir no telão: tira o status do documento
export function onCinemaStreamEnded() {
  stopInputListener();
  if (!cinemaKey) return;
  if (wasHost) writeCinema({ host: null, status: null, hostHasExt: false }).catch(() => {});
  wasHost = false;
  renderCinema();
}

// ------------------------------------------------------------------ desenho
export function renderCinema() {
  const ctx = cinemaContext();
  const panel = document.getElementById('cinema-panel');
  const box = document.getElementById('live-player-box');
  box?.classList.toggle('is-cinema', Boolean(ctx));
  if (!panel) return;
  panel.classList.toggle('hidden', !ctx);
  if (!ctx) {
    document.getElementById('cinema-controls')?.classList.add('hidden');
    return;
  }
  renderCinemaInfo();
  renderCinemaControls(true);
}

function extBadge(ok, hostLabel) {
  if (ok) return `<span class="cinema-pill is-ok">${ic('check', 'w-3.5 h-3.5')}Controle liberado para a roda</span>`;
  return `<span class="cinema-pill is-warn">${ic('alert', 'w-3.5 h-3.5')}${hostLabel === 'você' ? 'Sem a extensão: só você controla' : `Sem a extensão no PC de ${escapeHtml(hostLabel)}`}</span>`;
}

function openButtons(compact = false) {
  return OPEN_TARGETS.map(t => `<button type="button" onclick="cinemaOpenStreaming(${jsStr(t.id)})" style="--svc:${t.color}" class="svc-tab ${compact ? '' : '!h-9'}">${escapeHtml(t.name)}</button>`).join('');
}

function renderCinemaInfo() {
  renderRemoteBar();
  const el = document.getElementById('cinema-info');
  if (!el) return;
  const host = cinemaHost();
  const next = cinemaDoc?.next;
  const nextHtml = next?.title ? `
    <div class="cinema-next">
      ${next.poster ? `<img src="${escapeHtml(next.poster)}" alt="" class="w-10 h-14 rounded-lg object-cover shrink-0 bg-black/30" />` : ''}
      <div class="min-w-0 flex-1">
        <p class="text-[11px] font-semibold uppercase tracking-wider text-[#8f96b8]">Próximo no telão</p>
        <p class="text-[13.5px] font-semibold text-white truncate">${escapeHtml(next.title)}${next.year ? ` <span class="text-[#8f96b8] font-normal">(${escapeHtml(next.year)})</span>` : ''}</p>
        <p class="text-[11px] text-[#8f96b8] truncate">${next.service ? `${escapeHtml(SERVICES[next.service]?.name || '')} · ` : ''}escolhido por ${escapeHtml(next.byName || next.by || 'alguém')}</p>
      </div>
      ${host && next.url && allowedOpenUrl(next.url) ? `<button type="button" onclick="cinemaOpenNext()" class="btn btn-primary h-9 px-3 !rounded-full text-xs shrink-0">${ic('play', 'w-3.5 h-3.5')}Abrir ${host === me() ? 'aqui' : `no PC de ${escapeHtml(hostName(host))}`}</button>` : ''}
      <button type="button" onclick="cinemaClearNext()" title="Tirar" aria-label="Tirar o próximo título" class="text-[#6c7397] hover:text-[#ff5a6a] cursor-pointer shrink-0">${ic('x', 'w-4 h-4')}</button>
    </div>` : '';

  if (!host) {
    el.innerHTML = `
      <div class="cinema-off">
        <div class="cinema-off-icon">${ic('film', 'w-8 h-8')}</div>
        <div class="min-w-0">
          <h3 class="font-display font-extrabold text-white text-xl leading-tight">Telão desligado</h3>
          <p class="text-sm text-[#b6bbd6] mt-1">Quem tem o filme abre no navegador e transmite a aba. Com a extensão FubasCord Cinema, todo mundo da roda pode pausar, voltar e avançar.</p>
          <div class="flex flex-wrap gap-2 mt-3">
            <button type="button" onclick="cinemaStartProjecting()" class="btn btn-primary h-10 px-4 !rounded-full text-[13px]">${ic('screen', 'w-4 h-4')}Transmitir o filme</button>
            <button type="button" onclick="openCinemaCatalog()" class="btn btn-soft h-10 px-4 !rounded-full text-[13px]">${ic('search', 'w-4 h-4')}Catálogo</button>
            <button type="button" onclick="openCinemaHelp()" class="btn btn-soft h-10 px-4 !rounded-full text-[13px]">${ic('alert', 'w-4 h-4')}Como funciona</button>
          </div>
          <p class="text-[11px] font-semibold uppercase tracking-wider text-[#8f96b8] mt-4 mb-2">Abrir streaming no navegador com a extensão</p>
          <div class="flex flex-wrap gap-1.5">${openButtons()}</div>
        </div>
      </div>
      ${nextHtml}`;
    return;
  }

  const { status, hasExt } = viewStatus();
  const hl = hostName(host);
  const title = status?.title || (status?.hasVideo === false ? 'Nenhum vídeo tocando na aba' : 'Filme no telão');
  el.innerHTML = `
    <div class="cinema-now">
      <div class="min-w-0 flex-1">
        <p class="text-[11px] font-semibold uppercase tracking-wider text-[#ffb84a] inline-flex items-center gap-1.5">${ic('film', 'w-3.5 h-3.5')}No telão${status?.url ? ` · ${escapeHtml(siteLabel(status.url))}` : ''}</p>
        <p class="text-[15px] font-semibold text-white leading-snug mt-1 line-clamp-2" title="${escapeHtml(title)}">${escapeHtml(title)}</p>
        <p class="text-xs text-[#8f96b8] mt-0.5">Projetando: <span class="text-[#e6e8f5] font-semibold">${escapeHtml(hl)}</span></p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        ${extBadge(hasExt, hl)}
        <button type="button" onclick="openCinemaCatalog()" class="btn btn-soft h-9 px-3 !rounded-full text-xs">${ic('search', 'w-3.5 h-3.5')}Catálogo</button>
        ${!hasExt ? `<button type="button" onclick="openCinemaHelp()" class="btn btn-soft h-9 px-3 !rounded-full text-xs">Instalar extensão</button>` : ''}
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-1.5 mt-3">
      <span class="text-[11px] font-semibold uppercase tracking-wider text-[#8f96b8] mr-1">Abrir na aba do telão</span>
      ${openButtons(true)}
    </div>
    ${nextHtml}`;
}

function renderCinemaControls(force = false) {
  const bar = document.getElementById('cinema-controls');
  if (!bar) return;
  const ctx = cinemaContext();
  const host = ctx ? cinemaHost() : null;
  const watchingHost = host && state.watchingStreamId === host;
  bar.classList.toggle('hidden', !watchingHost);
  if (!watchingHost) return;
  const { status, hasExt } = viewStatus();
  const paused = status ? status.paused : true;
  const dur = Number(status?.duration) || 0;
  const pos = currentPosition();
  const enabled = hasExt && status?.hasVideo !== false;
  bar.classList.toggle('is-disabled', !enabled);

  const playBtn = document.getElementById('cinema-play-btn');
  if (playBtn) {
    const want = paused ? 'play' : 'pause';
    if (force || playBtn.dataset.icon !== want) {
      playBtn.dataset.icon = want;
      playBtn.innerHTML = ic(want, 'w-5 h-5');
      playBtn.title = paused ? 'Play (espaço)' : 'Pausar (espaço)';
      playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pausar');
    }
  }
  if (!dragging) {
    const range = document.getElementById('cinema-seek');
    if (range) {
      range.disabled = !enabled || !(dur > 0);
      range.value = dur > 0 ? String(Math.round((pos / dur) * 1000)) : '0';
      range.style.setProperty('--pct', dur > 0 ? `${((pos / dur) * 100).toFixed(2)}%` : '0%');
    }
    const time = document.getElementById('cinema-time');
    if (time) time.textContent = dur > 0 ? `${fmtClock(pos)} / ${fmtClock(dur)}` : (status ? fmtClock(pos) : '--:--');
  }
  const hint = document.getElementById('cinema-ctrl-hint');
  if (hint) {
    hint.textContent = !hasExt
      ? (host === me() ? 'Instale a extensão para a roda controlar' : `Só ${hostName(host)} controla (sem extensão)`)
      : (status?.hasVideo === false ? 'Nenhum vídeo tocando na aba transmitida' : '');
    hint.classList.toggle('hidden', !hint.textContent);
  }
}

// Barra some sozinha quando o mouse para (tela cheia fica limpa)
function wakeControls() {
  const box = document.getElementById('live-player-box');
  if (!box?.classList.contains('is-cinema')) return;
  box.classList.remove('is-idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => box.classList.add('is-idle'), 3000);
}

// Atalhos: espaço/K play-pause, setas voltam/avançam 10 s
function onKeyDown(e) {
  if (!cinemaKey || state.voiceViewMode !== 'voice' || remoteOn) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (!document.getElementById('modal-overlay')?.classList.contains('hidden')) return;
  const host = cinemaHost();
  if (!host || state.watchingStreamId !== host) return;
  if (e.key === ' ' || e.key.toLowerCase() === 'k') { e.preventDefault(); cinemaTogglePlay(); wakeControls(); }
  else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') { e.preventDefault(); cinemaSkip(-10); wakeControls(); }
  else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') { e.preventDefault(); cinemaSkip(10); wakeControls(); }
}

// ------------------------------------------------------------------ ações dos botões
export const cinemaStartProjecting = async () => {
  if (!state.isSharingScreen) await window.toggleScreenShare?.();
};

export const cinemaOpenNext = () => {
  const url = cinemaDoc?.next?.url;
  if (url) cinemaCommand('open', url);
};

export const cinemaClearNext = () => {
  writeCinema({ next: null }).catch(() => {});
  renderCinemaInfo();
};

export const openCinemaHelp = () => {
  localStorage.setItem(HELP_SEEN_KEY, '1');
  const isElectron = /electron/i.test(navigator.userAgent);
  openModal(`
    <div class="p-6 space-y-5">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3">
          <div class="w-11 h-11 rounded-2xl bg-[#ffb84a]/15 text-[#ffb84a] grid place-items-center">${ic('film', 'w-6 h-6')}</div>
          <div>
            <h3 class="text-lg font-bold text-white">Como funciona o telão</h3>
            <p class="text-xs text-[#8f96b8]">Uma pessoa projeta, todo mundo controla</p>
          </div>
        </div>
        <button type="button" onclick="closeModal()" aria-label="Fechar" class="icon-btn">${ic('x', 'w-5 h-5')}</button>
      </div>

      <ol class="space-y-3 text-sm text-[#d6d9ec] list-decimal pl-5">
        <li><strong class="text-white">Quem vai projetar</strong> abre o FubasCord <strong class="text-white">no Chrome ou no Edge</strong> (o site, não o app do Windows) e instala a extensão <strong class="text-white">FubasCord Cinema</strong>.</li>
        <li>Abre o filme numa aba (Netflix, Prime Video, Crunchyroll, Disney+, Max, YouTube ou qualquer site com vídeo).</li>
        <li>No telão, clica em <strong class="text-white">Transmitir o filme</strong>, escolhe a <strong class="text-white">aba</strong> do filme e marca <strong class="text-white">"Compartilhar áudio da aba"</strong>.</li>
        <li>Pronto: a barra de controle aparece para todo mundo. Espaço pausa, as setas voltam e avançam 10 s.</li>
      </ol>

      <div class="rounded-2xl bg-black/25 border border-white/[0.06] p-4 space-y-1.5">
        <p class="text-sm font-semibold text-white inline-flex items-center gap-1.5">${ic('pointer', 'w-4 h-4 text-[#ffb84a]')}Abrir streaming e mexer na aba</p>
        <p class="text-xs text-[#b6bbd6]">Os botões <strong>Abrir streaming</strong> abrem o serviço no navegador de quem projeta. Se esse navegador já entrou na conta, abre logado. Se pedir login, quem projeta entra uma vez, no PC dele, e fica salvo.</p>
        <p class="text-xs text-[#b6bbd6]">Com <strong>Mexer na aba</strong>, qualquer um da roda clica, rola e busca no catálogo do streaming direto na imagem do telão. Senhas nunca passam pelo controle remoto: o campo de senha fica bloqueado para quem assiste.</p>
        <p class="text-xs text-[#8f96b8]">Enquanto alguém mexe na aba, o Chrome de quem projeta mostra a faixa "FubasCord Cinema começou a depurar este navegador". É assim que os cliques chegam como cliques de verdade. Ela some 5 minutos depois do último clique.</p>
      </div>

      <div class="rounded-2xl bg-black/25 border border-white/[0.06] p-4 space-y-2">
        <p class="text-sm font-semibold text-white">Instalar a extensão (1 minuto)</p>
        <ol class="text-xs text-[#b6bbd6] space-y-1 list-decimal pl-4">
          <li>Baixe o FubasCord do GitHub (botão "Code" → "Download ZIP") e descompacte.</li>
          <li>Abra <span class="font-mono text-[#e6e8f5]">chrome://extensions</span> (ou <span class="font-mono text-[#e6e8f5]">edge://extensions</span>) e ligue o "Modo do desenvolvedor".</li>
          <li>Clique em "Carregar sem compactação" e escolha a pasta <span class="font-mono text-[#e6e8f5]">cinema-extension</span>.</li>
        </ol>
        <a href="${CINEMA_EXTENSION_URL}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-xs font-semibold text-[#a9b2ff] hover:underline">${ic('download', 'w-3.5 h-3.5')}Ver a pasta da extensão no GitHub</a>
        <p class="text-xs ${ext.present ? 'text-[#2ec98a]' : 'text-[#8f96b8]'}">${ext.present ? `Extensão encontrada neste navegador${ext.version ? ` (v${escapeHtml(ext.version)})` : ''}.` : 'A extensão não foi encontrada neste navegador.'}</p>
      </div>

      <div class="rounded-2xl bg-[#ff5a6a]/[0.08] border border-[#ff5a6a]/20 p-4 space-y-1.5">
        <p class="text-sm font-semibold text-white">Tela preta para quem assiste?</p>
        <p class="text-xs text-[#d6d9ec]">Alguns serviços escurecem o vídeo quando a aba é capturada. No navegador de quem projeta, desligue <strong>Configurações → Sistema → "Usar aceleração gráfica quando disponível"</strong> e reinicie o navegador.</p>
      </div>
      ${isElectron ? `<p class="text-xs text-[#ffb84a]">Você está no app do Windows: ele não roda extensões. Para projetar com controle da roda, use o site no Chrome ou no Edge. Para assistir, o app funciona normalmente.</p>` : ''}
      <div class="flex justify-end">
        <button type="button" onclick="closeModal()" class="btn btn-primary h-10 px-4 text-sm">Entendi</button>
      </div>
    </div>
  `, 'max-w-lg');
};

// ------------------------------------------------------------------ catálogo (TMDB)
let tmdbKeyCache;
let providerIdsCache = null;
const catalog = { service: 'netflix', type: 'movie', query: '', page: 1, results: [], total: 1, loading: false, error: '', detail: null };

async function getTmdbKey() {
  if (tmdbKeyCache !== undefined) return tmdbKeyCache;
  try {
    const snap = await getDoc(docPath('settings', 'cinema'));
    tmdbKeyCache = snap.exists() && typeof snap.data().tmdbKey === 'string' ? snap.data().tmdbKey.trim() : '';
  } catch (e) {
    tmdbKeyCache = '';
  }
  return tmdbKeyCache;
}

async function tmdb(path, params = {}) {
  const key = await getTmdbKey();
  if (!key) throw new Error('NO_KEY');
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  url.searchParams.set('language', 'pt-BR');
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== '') url.searchParams.set(k, String(v)); });
  const headers = { accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  const r = await fetch(url, { headers });
  if (r.status === 401) throw new Error('Chave do TMDB recusada. Um admin precisa conferir a chave.');
  if (!r.ok) throw new Error(`O TMDB respondeu ${r.status}.`);
  return r.json();
}

// IDs dos serviços no Brasil (confere pelo nome; usa os conhecidos se a lista falhar)
async function providerIds() {
  if (providerIdsCache) return providerIdsCache;
  const ids = Object.fromEntries(Object.values(SERVICES).map(s => [s.id, s.tmdbId]));
  try {
    const j = await tmdb('/watch/providers/movie', { watch_region: 'BR' });
    for (const s of Object.values(SERVICES)) {
      const hit = (j.results || []).find(p => s.tmdbNames.includes(String(p.provider_name || '').toLowerCase()));
      if (hit?.provider_id) ids[s.id] = hit.provider_id;
    }
  } catch (e) { /* fica com os conhecidos */ }
  providerIdsCache = ids;
  return ids;
}

const posterUrl = (path, size = 'w342') => (path && /^\/[\w.-]+$/.test(path) ? `https://image.tmdb.org/t/p/${size}${path}` : '');
const itemTitle = (it) => it.title || it.name || it.original_title || it.original_name || 'Sem título';
const itemYear = (it) => String(it.release_date || it.first_air_date || '').slice(0, 4);

async function loadCatalog(append = false) {
  catalog.loading = true;
  catalog.error = '';
  if (!append) { catalog.page = 1; catalog.results = []; }
  renderCatalog();
  try {
    let j;
    if (catalog.query) {
      j = await tmdb(`/search/${catalog.type}`, { query: catalog.query, page: catalog.page, include_adult: 'false' });
    } else {
      const ids = await providerIds();
      j = await tmdb(`/discover/${catalog.type}`, {
        with_watch_providers: ids[catalog.service], watch_region: 'BR',
        with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc', page: catalog.page, include_adult: 'false'
      });
    }
    catalog.results = [...catalog.results, ...(j.results || []).filter(r => r.poster_path)];
    catalog.total = Number(j.total_pages) || 1;
  } catch (err) {
    catalog.error = err.message === 'NO_KEY' ? 'NO_KEY' : (err.message || 'Não deu para carregar o catálogo.');
  }
  catalog.loading = false;
  renderCatalog();
}

export const openCinemaCatalog = async () => {
  catalog.detail = null;
  openModal('<div id="cinema-catalog" class="p-5"></div>', 'max-w-4xl');
  if (!catalog.results.length || catalog.error) await loadCatalog();
  else renderCatalog();
};

export const cinemaCatalogService = (id) => {
  if (!SERVICES[id]) return;
  catalog.service = id;
  catalog.query = '';
  catalog.detail = null;
  loadCatalog();
};

export const cinemaCatalogType = (t) => {
  catalog.type = t === 'tv' ? 'tv' : 'movie';
  catalog.detail = null;
  loadCatalog();
};

export const cinemaCatalogSearch = (e) => {
  e.preventDefault();
  catalog.query = (document.getElementById('cinema-catalog-q')?.value || '').trim().slice(0, 80);
  catalog.detail = null;
  loadCatalog();
};

export const cinemaCatalogMore = () => {
  if (catalog.loading || catalog.page >= catalog.total) return;
  catalog.page += 1;
  loadCatalog(true);
};

export const cinemaCatalogBack = () => {
  catalog.detail = null;
  renderCatalog();
};

export const cinemaCatalogOpen = async (id) => {
  const base = catalog.results.find(r => r.id === Number(id));
  if (!base) return;
  catalog.detail = { item: base, providers: null, loading: true };
  renderCatalog();
  try {
    const j = await tmdb(`/${catalog.type}/${base.id}`, { append_to_response: 'watch/providers' });
    const br = j['watch/providers']?.results?.BR || {};
    const ids = await providerIds();
    const flatrate = (br.flatrate || []).map(p => p.provider_id);
    const services = Object.values(SERVICES).filter(s => flatrate.includes(ids[s.id]));
    catalog.detail = { item: { ...base, ...j }, services, link: br.link || '', loading: false };
  } catch (err) {
    catalog.detail = { item: base, services: [], loading: false, error: err.message };
  }
  renderCatalog();
};

export const cinemaPickFromCatalog = async (serviceId) => {
  const it = catalog.detail?.item;
  const svc = SERVICES[serviceId];
  if (!it || !svc || !cinemaKey) {
    if (!cinemaKey) showToast('Entre no telão (a roda de voz de cinema) para escolher o filme.');
    return;
  }
  const title = itemTitle(it);
  const next = {
    title: title.slice(0, 140), year: itemYear(it), service: svc.id, url: svc.search(title),
    poster: posterUrl(it.poster_path, 'w185'), tmdbId: it.id, mediaType: catalog.type,
    by: me(), byName: myName(), at: Date.now()
  };
  try {
    await writeCinema({ next });
    window.closeModal();
    renderCinemaInfo();
    const host = cinemaHost();
    if (host === me()) cinemaCommand('open', next.url);
    else showToast(host ? `${title} vai para o telão quando ${hostName(host)} abrir.` : `${title} ficou como próximo do telão.`);
  } catch (err) {
    showToast('Não deu para escolher esse título agora.');
  }
};

function renderCatalog() {
  const box = document.getElementById('cinema-catalog');
  if (!box) return;
  const head = `
    <div class="flex items-start justify-between gap-3 mb-4">
      <div>
        <h3 class="text-lg font-bold text-white inline-flex items-center gap-2">${ic('film', 'w-5 h-5 text-[#ffb84a]')}Catálogo do telão</h3>
        <p class="text-xs text-[#8f96b8] mt-0.5">O que está nos streamings no Brasil. Quem projeta precisa ter o serviço.</p>
      </div>
      <div class="flex items-center gap-1">
        ${isCurrentUserAdmin() ? `<button type="button" onclick="openCinemaSettingsModal()" title="Chave do TMDB (admin)" class="icon-btn">${ic('settings', 'w-5 h-5')}</button>` : ''}
        <button type="button" onclick="closeModal()" aria-label="Fechar" class="icon-btn">${ic('x', 'w-5 h-5')}</button>
      </div>
    </div>`;

  if (catalog.error === 'NO_KEY') {
    box.innerHTML = head + `
      <div class="rounded-2xl bg-black/25 border border-white/[0.06] p-6 text-center">
        <p class="text-sm text-white font-semibold">O catálogo precisa de uma chave gratuita do TMDB</p>
        <p class="text-xs text-[#8f96b8] mt-1">${isCurrentUserAdmin() ? 'Leva 2 minutos para criar.' : 'Peça para um admin configurar.'}</p>
        ${isCurrentUserAdmin() ? `<button type="button" onclick="openCinemaSettingsModal()" class="btn btn-primary h-10 px-4 text-sm mt-4">Configurar chave</button>` : ''}
      </div>`;
    return;
  }

  const d = catalog.detail;
  if (d) {
    const it = d.item;
    const poster = posterUrl(it.poster_path, 'w342');
    const back = it.backdrop_path ? posterUrl(it.backdrop_path, 'w780') : '';
    const genres = (it.genres || []).map(g => g.name).slice(0, 3).join(' · ');
    const runtime = it.runtime ? `${Math.floor(it.runtime / 60)}h${String(it.runtime % 60).padStart(2, '0')}` : (it.number_of_seasons ? `${it.number_of_seasons} temporada${it.number_of_seasons > 1 ? 's' : ''}` : '');
    box.innerHTML = head + `
      <button type="button" onclick="cinemaCatalogBack()" class="text-xs text-[#a9b2ff] hover:underline cursor-pointer inline-flex items-center gap-1 mb-3">${ic('arrow-left', 'w-3.5 h-3.5')}Voltar</button>
      <div class="cinema-detail" ${back ? `style="--bg-img:url('${escapeHtml(back)}')"` : ''}>
        ${poster ? `<img src="${escapeHtml(poster)}" alt="" class="w-36 sm:w-44 rounded-2xl shadow-2xl shrink-0 self-start" />` : ''}
        <div class="min-w-0 flex-1 space-y-2">
          <h4 class="font-display font-extrabold text-white text-2xl leading-tight">${escapeHtml(itemTitle(it))} ${itemYear(it) ? `<span class="text-[#8f96b8] font-semibold text-lg">${escapeHtml(itemYear(it))}</span>` : ''}</h4>
          <p class="text-xs text-[#b6bbd6]">${[genres, runtime, it.vote_average ? `★ ${Number(it.vote_average).toFixed(1)}` : ''].filter(Boolean).map(escapeHtml).join(' · ')}</p>
          <p class="text-sm text-[#d6d9ec] leading-relaxed line-clamp-6">${escapeHtml(it.overview || 'Sem sinopse em português.')}</p>
          <div class="pt-2">
            ${d.loading ? '<p class="text-xs text-[#8f96b8]">Procurando onde assistir...</p>' : (d.services?.length ? `
              <p class="text-[11px] font-semibold uppercase tracking-wider text-[#8f96b8] mb-2">Passar no telão pelo</p>
              <div class="flex flex-wrap gap-2">
                ${d.services.map(s => `<button type="button" onclick="cinemaPickFromCatalog(${jsStr(s.id)})" style="--svc:${s.color}" class="svc-btn">${ic('play', 'w-3.5 h-3.5')}${escapeHtml(s.name)}</button>`).join('')}
              </div>` : `
              <p class="text-xs text-[#8f96b8]">Não achei esse título nos streamings do telão no Brasil agora.</p>
              <div class="flex flex-wrap gap-2 mt-2">
                ${Object.values(SERVICES).map(s => `<button type="button" onclick="cinemaPickFromCatalog(${jsStr(s.id)})" class="btn btn-soft h-8 px-3 !rounded-full text-[11px]">Procurar no ${escapeHtml(s.name)}</button>`).join('')}
              </div>`)}
            ${d.error ? `<p class="text-xs text-[#ff5a6a] mt-2">${escapeHtml(d.error)}</p>` : ''}
          </div>
        </div>
      </div>
      <p class="text-[10px] text-[#6c7397] mt-3">Dados do TMDB e do JustWatch.</p>`;
    return;
  }

  const tabs = Object.values(SERVICES).map(s => `
    <button type="button" onclick="cinemaCatalogService(${jsStr(s.id)})" style="--svc:${s.color}" class="svc-tab ${!catalog.query && catalog.service === s.id ? 'is-on' : ''}">${escapeHtml(s.name)}</button>`).join('');
  const grid = catalog.results.map(r => `
    <button type="button" onclick="cinemaCatalogOpen(${Number(r.id)})" class="poster-card" title="${escapeHtml(itemTitle(r))}">
      <img src="${escapeHtml(posterUrl(r.poster_path, 'w342'))}" alt="" loading="lazy" />
      <span class="poster-meta"><span class="truncate">${escapeHtml(itemTitle(r))}</span>${itemYear(r) ? `<span class="text-[#8f96b8]">${escapeHtml(itemYear(r))}</span>` : ''}</span>
    </button>`).join('');

  box.innerHTML = head + `
    <div class="flex flex-wrap items-center gap-2 mb-3">
      <div class="flex flex-wrap gap-1.5">${tabs}</div>
      <div class="ml-auto inline-flex rounded-full bg-black/25 border border-white/[0.06] p-0.5">
        <button type="button" onclick="cinemaCatalogType('movie')" class="seg ${catalog.type === 'movie' ? 'is-on' : ''}">Filmes</button>
        <button type="button" onclick="cinemaCatalogType('tv')" class="seg ${catalog.type === 'tv' ? 'is-on' : ''}">Séries e animes</button>
      </div>
    </div>
    <form onsubmit="cinemaCatalogSearch(event)" class="music-add !mt-0 mb-4">
      <span class="pl-2 text-[#6c7397]">${ic('search', 'w-4 h-4')}</span>
      <input id="cinema-catalog-q" type="search" autocomplete="off" value="${escapeHtml(catalog.query)}" placeholder="Buscar filme, série ou anime" class="flex-1 min-w-0 bg-transparent text-[14px] text-[#e6e8f5] placeholder-[#6c7397] outline-none px-2" />
      <button type="submit" class="btn btn-primary h-9 px-4 !rounded-full text-xs shrink-0">Buscar</button>
    </form>
    ${catalog.query ? `<p class="text-xs text-[#8f96b8] mb-3">Resultados para "${escapeHtml(catalog.query)}" · <button type="button" onclick="cinemaCatalogService(${jsStr(catalog.service)})" class="text-[#a9b2ff] hover:underline cursor-pointer">voltar aos populares</button></p>` : ''}
    ${catalog.error ? `<p class="text-sm text-[#ff5a6a] mb-3">${escapeHtml(catalog.error)}</p>` : ''}
    <div class="poster-grid">${grid}</div>
    ${!catalog.loading && !catalog.results.length && !catalog.error ? '<p class="text-sm text-[#8f96b8] py-8 text-center">Nada encontrado.</p>' : ''}
    <div class="flex justify-center mt-4">
      ${catalog.loading ? '<div class="w-7 h-7 border-[3px] border-[#6f7dff] border-t-transparent rounded-full animate-spin"></div>'
        : (catalog.page < catalog.total && catalog.results.length ? '<button type="button" onclick="cinemaCatalogMore()" class="btn btn-soft h-9 px-4 !rounded-full text-xs">Carregar mais</button>' : '')}
    </div>
    <p class="text-[10px] text-[#6c7397] mt-3">Dados do TMDB e do JustWatch.</p>`;
}

export const openCinemaSettingsModal = async () => {
  if (!isCurrentUserAdmin()) return;
  const key = await getTmdbKey();
  openModal(`
    <form onsubmit="saveCinemaSettings(event)" class="p-6 space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold text-white">Catálogo: chave do TMDB</h3>
          <p class="text-sm text-[#b6bbd6] mt-1">O TMDB é gratuito e mostra o que está em cada streaming no Brasil, com capas e sinopses.</p>
        </div>
        <button type="button" onclick="closeModal()" aria-label="Fechar" class="icon-btn">${ic('x', 'w-5 h-5')}</button>
      </div>
      <label class="block">
        <span class="text-xs font-semibold text-[#b6bbd6]">Chave da API ou token de leitura</span>
        <input id="cinema-tmdb-key" type="text" autocomplete="off" spellcheck="false" value="${escapeHtml(key)}" placeholder="Chave da API (v3) ou token que começa com eyJ" class="mt-1.5 w-full h-11 px-4 rounded-2xl bg-black/25 border border-white/[0.08] focus:border-[#6f7dff] outline-none text-sm text-white font-mono" />
      </label>
      <ol class="text-xs text-[#8f96b8] space-y-1 list-decimal pl-4">
        <li>Crie uma conta em themoviedb.org.</li>
        <li>Em Configurações → API, peça uma chave (uso pessoal).</li>
        <li>Copie a "Chave da API" ou o "Token de leitura da API" e cole aqui.</li>
      </ol>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="openCinemaCatalog()" class="btn btn-soft h-10 px-4 text-sm">Voltar</button>
        <button type="submit" class="btn btn-primary h-10 px-4 text-sm">Salvar chave</button>
      </div>
    </form>
  `);
};

export const saveCinemaSettings = async (e) => {
  e.preventDefault();
  if (!isCurrentUserAdmin()) return;
  const key = document.getElementById('cinema-tmdb-key').value.trim();
  try {
    if (state.isCloudReady) await setDoc(docPath('settings', 'cinema'), { tmdbKey: key }, { merge: true });
    tmdbKeyCache = key;
    providerIdsCache = null;
    catalog.results = [];
    catalog.error = '';
    showToast(key ? 'Chave do TMDB salva.' : 'Chave do TMDB removida.');
    openCinemaCatalog();
  } catch (err) {
    showToast('Não foi possível salvar a chave.');
  }
};

// ------------------------------------------------------------------ início
export function initCinema() {
  window.addEventListener('message', onWindowMessage);
  document.addEventListener('keydown', onKeyDown);
  const box = document.getElementById('live-player-box');
  box?.addEventListener('mousemove', wakeControls);
  box?.addEventListener('touchstart', wakeControls, { passive: true });
  initCinemaRemote();
  extSend({ type: 'hello' });
}

// ------------------------------------------------------------------ abrir streaming
// Abre o serviço no navegador que tem a extensão: o de quem projeta, ou o meu se o telão
// ainda estiver desligado. O site abre logado se esse navegador já entrou antes.
export const cinemaOpenStreaming = (id) => {
  const target = OPEN_TARGETS.find(t => t.id === id);
  if (!target) return;
  const host = cinemaHost();
  if (host) { cinemaCommand('open', target.url); return; }
  if (ext.present) {
    extSend({ type: 'command', action: 'open', value: target.url });
    showToast(`${target.name} abriu numa aba nova. Agora clique em "Transmitir o filme" e escolha essa aba.`);
  } else {
    window.open(target.url, '_blank', 'noopener');
    showToast('Sem a extensão, só você vai controlar essa aba. Veja "Como funciona" para instalar.');
  }
};

// ------------------------------------------------------------------ controle remoto da aba
let remoteOn = false;
let textBuffer = '';
let textTimer = null;
let wheelAcc = null;
let wheelTimer = null;
const lastBrowseNotice = {};
let inputUnsub = null;
let inputFirst = true;
const processedInputs = new Set();
const h0 = () => { const h = cinemaHost(); return h && state.watchingStreamId === h ? h : null; };

function setRemote(on) {
  remoteOn = Boolean(on) && Boolean(h0());
  const box = document.getElementById('live-player-box');
  box?.classList.toggle('is-remote', remoteOn);
  const layer = document.getElementById('cinema-remote-layer');
  layer?.classList.toggle('hidden', !remoteOn);
  if (remoteOn) setTimeout(() => layer?.focus(), 0);
  renderRemoteBar(true);
}

export const cinemaToggleRemote = () => {
  if (!remoteOn) {
    const { hasExt } = viewStatus();
    const host = cinemaHost();
    if (!host) { showToast('O telão está desligado.'); return; }
    if (!hasExt) { showToast(`${hostName(host)} precisa da extensão FubasCord Cinema para vocês mexerem na aba.`); return; }
  }
  setRemote(!remoteOn);
};

function renderRemoteBar(force = false) {
  const bar = document.getElementById('cinema-remote');
  if (!bar) return;
  const host = h0();
  bar.classList.toggle('hidden', !host);
  if (!host) return;
  const { status } = viewStatus();
  const secret = Boolean(status?.secretFocus);
  const want = `${remoteOn}|${secret}`;
  if (!force && bar.dataset.state === want) return;
  bar.dataset.state = want;
  bar.innerHTML = `
    <button type="button" onclick="cinemaToggleRemote()" class="btn ${remoteOn ? 'btn-primary' : 'btn-soft'} h-9 px-3.5 !rounded-full text-xs shrink-0">${ic('pointer', 'w-4 h-4')}${remoteOn ? 'Sair do controle' : 'Mexer na aba'}</button>
    ${remoteOn ? `
      <form onsubmit="cinemaRemoteType(event)" class="music-add !mt-0 flex-1 min-w-[180px]">
        <input id="cinema-remote-text" type="text" autocomplete="off" spellcheck="false" ${secret ? 'disabled' : ''} placeholder="${secret ? 'Campo de senha: só quem projeta digita' : 'Digitar na aba (Enter envia)'}" class="flex-1 min-w-0 bg-transparent text-[13px] text-[#e6e8f5] placeholder-[#6c7397] outline-none px-3" />
      </form>
      <button type="button" onclick="cinemaRemoteNav('back')" title="Voltar página" class="btn btn-soft h-9 px-3 !rounded-full text-xs">${ic('arrow-left', 'w-4 h-4')}</button>
      <button type="button" onclick="cinemaRemoteKey('Escape')" title="Esc" class="btn btn-soft h-9 px-3 !rounded-full text-xs font-mono">Esc</button>
      <button type="button" onclick="cinemaRemoteKey('Enter')" title="Enter" class="btn btn-soft h-9 px-3 !rounded-full text-xs font-mono">Enter</button>
      <p class="w-full text-[11px] text-[#8f96b8]">Clique e role em cima do vídeo como se fosse a aba. Com o mouse no vídeo, o teclado também vai para a aba.${secret ? ' <span class="text-[#ffb84a]">A aba está num campo de senha: quem projeta digita no PC dele.</span>' : ''}</p>
    ` : `<p class="text-[11px] text-[#8f96b8]">Navegue no catálogo do streaming de quem projeta: clique, role e busque.</p>`}`;
}

async function sendInput(raw) {
  const inp = normalizeInput({ ...raw, id: newId() });
  if (!inp || !cinemaKey) return;
  const host = cinemaHost();
  if (!host) return;
  if (inp.kind === 'text' && viewStatus().status?.secretFocus) {
    showToast('A aba está num campo de senha. Só quem projeta digita a senha, no teclado dele.');
    return;
  }
  if (host === me()) { executeInput(inp, me(), myName()); return; }
  if (!state.isCloudReady) return;
  try {
    await addDoc(colPath('cinemaInput'), { ...inp, room: cinemaKey, to: host, by: me(), byName: myName(), at: Date.now() });
  } catch (err) {
    showToast('Não deu para mandar para a aba. Tente de novo.');
  }
}

function flushText() {
  clearTimeout(textTimer);
  if (textBuffer) { const t = textBuffer; textBuffer = ''; sendInput({ kind: 'text', text: t }); }
}

export const cinemaRemoteType = (e) => {
  e.preventDefault();
  const input = document.getElementById('cinema-remote-text');
  const text = input?.value || '';
  if (text) sendInput({ kind: 'text', text });
  sendInput({ kind: 'key', key: 'Enter' });
  if (input) input.value = '';
};
export const cinemaRemoteKey = (key) => { flushText(); sendInput({ kind: 'key', key }); };
export const cinemaRemoteNav = (nav) => { flushText(); sendInput({ kind: 'nav', nav }); };

function layerPoint(e) {
  const v = document.getElementById('stage-video');
  if (!v) return null;
  return videoFraction(e.clientX, e.clientY, v.getBoundingClientRect(), v.videoWidth, v.videoHeight);
}

function ripple(e) {
  const layer = document.getElementById('cinema-remote-layer');
  if (!layer) return;
  const r = layer.getBoundingClientRect();
  const dot = document.createElement('span');
  dot.className = 'remote-ripple';
  dot.style.left = `${e.clientX - r.left}px`;
  dot.style.top = `${e.clientY - r.top}px`;
  layer.appendChild(dot);
  setTimeout(() => dot.remove(), 600);
}

function onLayerClick(e) {
  e.preventDefault();
  e.currentTarget.focus();
  const pt = layerPoint(e);
  if (!pt) return;
  flushText();
  ripple(e);
  sendInput({ kind: 'click', x: pt.x, y: pt.y });
}

function onLayerWheel(e) {
  e.preventDefault();
  const pt = layerPoint(e);
  if (!pt) return;
  const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 600 : 1;
  wheelAcc = { x: pt.x, y: pt.y, dx: (wheelAcc?.dx || 0) + e.deltaX * scale, dy: (wheelAcc?.dy || 0) + e.deltaY * scale };
  if (!wheelTimer) wheelTimer = setTimeout(() => { wheelTimer = null; const w = wheelAcc; wheelAcc = null; if (w) sendInput({ kind: 'wheel', ...w }); }, 180);
}

const KEY_MAP = { ' ': 'Space', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Tab: 'Tab', Escape: 'Escape', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End' };
function onLayerKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (KEY_MAP[e.key]) { e.preventDefault(); cinemaRemoteKey(KEY_MAP[e.key]); return; }
  if (e.key.length === 1) {
    e.preventDefault();
    if (viewStatus().status?.secretFocus) { showToast('A aba está num campo de senha. Só quem projeta digita a senha.'); return; }
    textBuffer += e.key;
    clearTimeout(textTimer);
    textTimer = setTimeout(flushText, 220);
  }
}

// Quem projeta: recebe cliques e teclas da roda e repassa para a extensão
function executeInput(inp, by, byName) {
  if (!inp) return;
  if (!ext.present) { showToast(`${byName} tentou mexer na aba, mas a extensão não está neste navegador.`); return; }
  extSend({ type: 'input', input: inp, by, byName });
  if (by !== me() && (!lastBrowseNotice[by] || Date.now() - lastBrowseNotice[by] > 20000)) {
    lastBrowseNotice[by] = Date.now();
    showNotice(`${byName} está mexendo na aba`);
  }
}

function startInputListener() {
  if (inputUnsub || !state.isCloudReady) return;
  inputFirst = true;
  inputUnsub = onSnapshot(colPath('cinemaInput'), (snap) => {
    const fresh = [];
    snap.docChanges().forEach((change) => {
      if (change.type !== 'added') return;
      const d = change.doc.data();
      if (normUser(d.to) !== me() || processedInputs.has(change.doc.id)) return;
      processedInputs.add(change.doc.id);
      deleteDoc(docPath('cinemaInput', change.doc.id)).catch(() => {});
      // Entradas de antes de eu começar a projetar são descartadas
      if (!inputFirst && d.room === cinemaKey && iAmHost()) fresh.push(d);
    });
    inputFirst = false;
    fresh.sort((a, b) => (a.at || 0) - (b.at || 0));
    fresh.forEach(d => executeInput(normalizeInput(d), normUser(d.by), String(d.byName || d.by || 'Alguém').slice(0, 40)));
  }, (err) => console.warn('Controle remoto indisponível:', err));
}

function stopInputListener() {
  if (inputUnsub) { inputUnsub(); inputUnsub = null; }
}

export function initCinemaRemote() {
  const layer = document.getElementById('cinema-remote-layer');
  if (!layer) return;
  layer.addEventListener('click', onLayerClick);
  layer.addEventListener('wheel', onLayerWheel, { passive: false });
  layer.addEventListener('keydown', onLayerKey);
  layer.addEventListener('contextmenu', (e) => e.preventDefault());
  layer.addEventListener('mouseenter', () => { if (remoteOn) layer.focus({ preventScroll: true }); });
}
