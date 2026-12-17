// =========================================================================
// MÚSICA NAS RODAS DE VOZ
// Cada roda tem um documento music/{servidor__roda} com a fila e a música atual.
// O normal é tocar MP3 enviado pela roda (musicFiles.js). O vídeo do YouTube, pelo player
// oficial, só toca depois que a roda vota para ativar. Tudo é sincronizado pelo horário em
// que a música começou. Links do Spotify viram uma busca no YouTube.
// =========================================================================
import { state } from './state.js';
import { normUser, isCurrentUserAdmin, escapeHtml, showToast, ic, canManageServer, jsStr, inCinemaChannel } from './utils.js';
import { docPath, getDoc, setDoc, deleteDoc, onSnapshot, runTransaction, updateDoc, arrayUnion } from './firebase.js';
import { openModal } from './modals.js';
import { MAX_MP3_BYTES, isMp3, titleFromFile, uploadMp3, finishUpload, loadMp3, deleteMp3, pruneMp3Cache } from './musicFiles.js';

const MAX_QUEUE = 200;
const MAX_PLAYLIST_ITEMS = 50;
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YT_LIST_RE = /^[A-Za-z0-9_-]{10,64}$/;
const VOLUME_KEY = 'fubascord.musicVolume';
const MUTE_KEY = 'fubascord.musicMuted';

let musicDoc = null;          // dados da roda atual
let musicDocKey = null;       // documento que estamos ouvindo
let unsubscribeMusic = null;
let player = null;
let playerReady = false;
let loadedItemId = null;
let advancingFrom = null;
let progressTimer = null;
let youtubeKeyCache;          // undefined = ainda não lido
const attemptedMusicChannels = new Set();

const me = () => (state.currentUser ? normUser(state.currentUser.username) : '');
const musicKey = (serverId, channelId) => `${serverId}__${channelId}`;
const currentKey = () => {
  if (!state.connectedVoiceChannelId) return null;
  const myState = state.voiceStatesMap[me()];
  const serverId = myState?.serverId || state.activeServerId;
  return musicKey(serverId, state.connectedVoiceChannelId);
};
const newItemId = () => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const getVolume = () => Math.min(100, Math.max(0, Number(localStorage.getItem(VOLUME_KEY) ?? 60)));
const isMusicMuted = () => localStorage.getItem(MUTE_KEY) === '1';

function roomListeners() {
  if (!state.connectedVoiceChannelId) return [];
  const myState = state.voiceStatesMap[me()];
  return Object.values(state.voiceStatesMap)
    .filter(v => v.channelId === state.connectedVoiceChannelId && (!myState?.serverId || !v.serverId || v.serverId === myState.serverId))
    .map(v => normUser(v.username));
}
const votesNeeded = (n) => Math.floor(n / 2) + 1;

// ------------------------------------------------------------------ canal de pedidos
export const MUSIC_CHANNEL_KIND = 'music';
export const isMusicChannel = (ch) => ch?.kind === MUSIC_CHANNEL_KIND;

// Cria o canal "pedir-musica" nas salas que eu posso administrar (uma vez por sala)
export async function ensureMusicChannels() {
  if (!state.isCloudReady || !state.currentUser) return;
  for (const [srvId, srv] of Object.entries(state.serversMap)) {
    if (attemptedMusicChannels.has(srvId) || !canManageServer(srv)) continue;
    if ((srv.channels || []).some(isMusicChannel)) { attemptedMusicChannels.add(srvId); continue; }
    attemptedMusicChannels.add(srvId);
    const channel = { id: `ch-musica-${srvId}`, name: 'pedir-musica', type: 'text', kind: MUSIC_CHANNEL_KIND, topic: 'Cole links do YouTube ou Spotify para tocar na sua roda de voz' };
    updateDoc(docPath('servers', srvId), { channels: arrayUnion(channel) }).catch(() => attemptedMusicChannels.delete(srvId));
  }
}

// ------------------------------------------------------------------ chave do YouTube (admin)
async function getYoutubeKey() {
  if (youtubeKeyCache !== undefined) return youtubeKeyCache;
  try {
    const snap = await getDoc(docPath('settings', 'music'));
    youtubeKeyCache = (snap.exists() && typeof snap.data().youtubeApiKey === 'string') ? snap.data().youtubeApiKey.trim() : '';
  } catch (e) {
    youtubeKeyCache = '';
  }
  return youtubeKeyCache;
}

export const openMusicSettingsModal = async () => {
  if (!isCurrentUserAdmin()) return;
  const key = await getYoutubeKey();
  openModal(`
    <form onsubmit="saveMusicSettings(event)" class="p-6 space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold text-white">Música: chave do YouTube</h3>
          <p class="text-sm text-[#b6bbd6] mt-1">Necessária para playlists do YouTube e para links do Spotify. Músicas avulsas do YouTube funcionam sem ela.</p>
        </div>
        <button type="button" onclick="closeModal()" aria-label="Fechar" class="icon-btn">${ic('x', 'w-5 h-5')}</button>
      </div>
      <label class="block">
        <span class="text-xs font-semibold text-[#b6bbd6]">Chave da API (YouTube Data API v3)</span>
        <input id="music-yt-key" type="text" autocomplete="off" spellcheck="false" value="${escapeHtml(key)}" placeholder="AIza..." class="mt-1.5 w-full h-11 px-4 rounded-2xl bg-black/25 border border-white/[0.08] focus:border-[#6f7dff] outline-none text-sm text-white font-mono" />
      </label>
      <ol class="text-xs text-[#8f96b8] space-y-1 list-decimal pl-4">
        <li>Em console.cloud.google.com, crie um projeto e ative a "YouTube Data API v3".</li>
        <li>Em Credenciais, crie uma "Chave de API".</li>
        <li>Restrinja a chave a sites (referenciadores HTTP): <span class="font-mono text-[#b6bbd6]">https://toindojegue.github.io/*</span></li>
      </ol>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="btn btn-soft h-10 px-4 text-sm">Cancelar</button>
        <button type="submit" class="btn btn-primary h-10 px-4 text-sm">Salvar chave</button>
      </div>
    </form>
  `);
};

export const saveMusicSettings = async (e) => {
  e.preventDefault();
  if (!isCurrentUserAdmin()) return;
  const key = document.getElementById('music-yt-key').value.trim();
  try {
    await setDoc(docPath('settings', 'music'), { youtubeApiKey: key }, { merge: true });
    youtubeKeyCache = key;
    window.closeModal();
    showToast(key ? 'Chave do YouTube salva.' : 'Chave do YouTube removida.');
  } catch (err) {
    showToast('Não foi possível salvar a chave.');
  }
};

// ------------------------------------------------------------------ links → itens da fila
function parseMusicLink(raw) {
  let url;
  try { url = new URL(raw); } catch (e) { return null; }
  const host = url.hostname.replace(/^www\.|^m\.|^music\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1, 12);
    return YT_ID_RE.test(id) ? { kind: 'yt-video', id } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v');
    const list = url.searchParams.get('list');
    const shorts = url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
    if (url.pathname === '/playlist' && list && YT_LIST_RE.test(list)) return { kind: 'yt-playlist', id: list };
    if (v && YT_ID_RE.test(v)) return { kind: 'yt-video', id: v };
    if (shorts) return { kind: 'yt-video', id: shorts[1] };
    if (list && YT_LIST_RE.test(list)) return { kind: 'yt-playlist', id: list };
    return null;
  }
  if (host === 'open.spotify.com') {
    const m = url.pathname.match(/\/(track|playlist|album|episode)\/([A-Za-z0-9]+)/);
    if (!m) return null;
    return { kind: m[1] === 'track' ? 'sp-track' : 'sp-collection', id: m[2], url: `https://open.spotify.com/${m[1]}/${m[2]}` };
  }
  return null;
}

async function youtubeTitle(videoId) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)}`);
    if (!r.ok) return null;
    const j = await r.json();
    return typeof j.title === 'string' ? j.title.slice(0, 140) : null;
  } catch (e) {
    return null;
  }
}

async function youtubePlaylist(listId, key) {
  const items = [];
  let pageToken = '';
  while (items.length < MAX_PLAYLIST_ITEMS) {
    const params = new URLSearchParams({ part: 'snippet', maxResults: '50', playlistId: listId, key });
    if (pageToken) params.set('pageToken', pageToken);
    const r = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`);
    if (!r.ok) throw new Error(`YouTube respondeu ${r.status}`);
    const j = await r.json();
    for (const it of j.items || []) {
      const vid = it.snippet?.resourceId?.videoId;
      const title = it.snippet?.title;
      if (vid && YT_ID_RE.test(vid) && title !== 'Private video' && title !== 'Deleted video') items.push({ videoId: vid, title: String(title || 'Vídeo do YouTube').slice(0, 140) });
      if (items.length >= MAX_PLAYLIST_ITEMS) break;
    }
    if (!j.nextPageToken) break;
    pageToken = j.nextPageToken;
  }
  return items;
}

async function spotifyToYoutube(spotifyUrl, key) {
  const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(spotifyUrl)}`);
  if (!r.ok) throw new Error('Spotify não encontrou essa música');
  const { title } = await r.json();
  if (!title) throw new Error('Spotify não informou o nome da música');
  const params = new URLSearchParams({ part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: '1', q: title, key });
  const s = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
  if (!s.ok) throw new Error(`YouTube respondeu ${s.status}`);
  const j = await s.json();
  const hit = j.items?.[0];
  if (!hit?.id?.videoId) throw new Error(`Não achei "${title}" no YouTube`);
  return { videoId: hit.id.videoId, title: String(hit.snippet?.title || title).slice(0, 140) };
}

// Transforma o texto (um ou vários links) em itens da fila
async function resolveLinks(text) {
  const links = (String(text).match(/https?:\/\/[^\s<>"']+/g) || []).map(parseMusicLink).filter(Boolean);
  const items = [];
  const problems = [];
  for (const link of links) {
    try {
      if (link.kind === 'yt-video') {
        items.push({ videoId: link.id, title: (await youtubeTitle(link.id)) || 'Vídeo do YouTube' });
      } else if (link.kind === 'yt-playlist') {
        const key = await getYoutubeKey();
        if (!key) { problems.push('Playlists do YouTube precisam da chave do YouTube (um admin configura no painel de música).'); continue; }
        const list = await youtubePlaylist(link.id, key);
        if (!list.length) problems.push('Essa playlist está vazia ou é privada.');
        items.push(...list);
      } else if (link.kind === 'sp-track') {
        const key = await getYoutubeKey();
        if (!key) { problems.push('Links do Spotify precisam da chave do YouTube (um admin configura no painel de música).'); continue; }
        items.push(await spotifyToYoutube(link.url, key));
      } else {
        problems.push('Playlists e álbuns do Spotify não são aceitos. Mande as músicas uma a uma ou uma playlist do YouTube.');
      }
    } catch (err) {
      problems.push(err.message || 'Não consegui ler esse link.');
    }
  }
  return { items, problems, hadLinks: links.length > 0 };
}

// ------------------------------------------------------------------ fila (com transação)
async function withMusicDoc(key, mutate) {
  if (!state.isCloudReady) {
    const draft = musicDoc ? JSON.parse(JSON.stringify(musicDoc)) : null;
    const next = mutate(draft);
    if (next !== undefined) { musicDoc = next; afterMusicChange(); }
    return;
  }
  await runTransaction(state.db, async (tx) => {
    const ref = docPath('music', key);
    const snap = await tx.get(ref);
    const next = mutate(snap.exists() ? snap.data() : null);
    if (next === undefined) return;
    if (next === null) tx.delete(ref);
    else tx.set(ref, next);
  });
}

// MP3 começa um pouco depois, para dar tempo de todos baixarem
const MP3_LEAD_MS = 2500;
function startItem(item) {
  return { ...item, startedAt: Date.now() + (item.fileId ? MP3_LEAD_MS : 0) };
}

const isPlayable = (item, videoOn) => Boolean(item && (item.fileId || videoOn));
const newMusicDoc = (key) => {
  const [serverId, channelId] = key.split('__');
  return { serverId, channelId, queue: [], current: null, skipVotes: [], videoOn: false, videoVotes: [] };
};

// Garante que a atual pode tocar; senão, escolhe a primeira da fila que pode.
// Com o vídeo desligado, as do YouTube ficam esperando na fila.
export function settleQueue(data) {
  const videoOn = Boolean(data.videoOn);
  let current = data.current || null;
  let queue = data.queue || [];
  if (current && !isPlayable(current, videoOn)) {
    const { startedAt, ...waiting } = current;
    queue = [waiting, ...queue];
    current = null;
  }
  if (current) return { ...data, current, queue };
  const next = queue.find(q => isPlayable(q, videoOn));
  return { ...data, current: next ? startItem(next) : null, queue: next ? queue.filter(q => q !== next) : queue, skipVotes: [] };
}

export async function addMusicFromText(text) {
  const key = currentKey();
  if (!key) { showToast('Entre numa roda de voz para a música tocar nela.'); return false; }
  const { items, problems, hadLinks } = await resolveLinks(text);
  if (!hadLinks) { showToast('Cole um link do YouTube ou do Spotify.'); return false; }
  if (problems.length) showToast(problems[0]);
  if (!items.length) return false;

  const who = me();
  const whoName = state.currentUser?.name || who;
  const stamped = items.map(it => ({ id: newItemId(), videoId: it.videoId, title: it.title, addedBy: who, addedByName: whoName }));
  let videoOn = false;
  try {
    await withMusicDoc(key, (data) => {
      const base = data || newMusicDoc(key);
      videoOn = Boolean(base.videoOn);
      return settleQueue({ ...base, queue: [...(base.queue || []), ...stamped].slice(0, MAX_QUEUE) });
    });
    if (!videoOn) showToast('Na fila, mas só toca quando a roda ativar o vídeo.');
    else showToast(stamped.length === 1 ? `Na fila: ${stamped[0].title}` : `${stamped.length} músicas na fila`);
    return true;
  } catch (err) {
    console.error('Erro ao adicionar música:', err);
    showToast('Não foi possível adicionar a música.');
    return false;
  }
}

let sendingMp3 = false;
export const handleMp3Selected = async (e) => {
  const files = [...(e.target.files || [])].slice(0, 10);
  e.target.value = '';
  const key = currentKey();
  if (!files.length || sendingMp3) return;
  if (!key) { showToast('Entre numa roda de voz para enviar música.'); return; }
  const label = document.getElementById('music-mp3-label');
  sendingMp3 = true;
  let sent = 0;
  try {
    for (const [i, file] of files.entries()) {
      const name = titleFromFile(file);
      if (!isMp3(file)) { showToast(`"${name}" não é MP3.`); continue; }
      if (file.size > MAX_MP3_BYTES) { showToast(`"${name}" passa de 10 MB.`); continue; }
      const prefix = files.length > 1 ? `${i + 1}/${files.length} · ` : '';
      const progress = (p) => { if (label) label.textContent = `Enviando ${prefix}${Math.round(p * 100)}%`; };
      progress(0);
      let item = null;
      try {
        item = await uploadMp3(file, progress);
        // Saiu da roda durante o envio: não coloca música numa roda vazia
        if (currentKey() !== key) { deleteMp3(item); showToast('Envio cancelado: você saiu da roda.'); break; }
        const who = me();
        const entry = { id: newItemId(), ...item, title: name, addedBy: who, addedByName: state.currentUser?.name || who };
        let full = false;
        await withMusicDoc(key, (data) => {
          const base = data || newMusicDoc(key);
          full = (base.queue || []).length >= MAX_QUEUE;
          return full ? undefined : settleQueue({ ...base, queue: [...(base.queue || []), entry] });
        });
        if (full) { deleteMp3(item); showToast('A fila está cheia.'); break; }
        finishUpload(item.fileId);
        sent++;
      } catch (err) {
        console.error('Erro ao enviar MP3:', err);
        if (item) deleteMp3(item);
        showToast(`Não foi possível enviar "${name}".`);
      }
    }
    if (sent) showToast(sent === 1 ? 'MP3 na fila.' : `${sent} MP3 na fila.`);
  } finally {
    sendingMp3 = false;
    if (label) label.textContent = 'Enviar MP3';
  }
};

// Passa para a próxima, só se a atual ainda for a mesma (evita pular duas vezes)
async function advanceFrom(itemId) {
  const key = currentKey();
  if (!key || !itemId || advancingFrom === itemId) return;
  advancingFrom = itemId;
  let done = null;
  try {
    await withMusicDoc(key, (data) => {
      done = null;
      if (!data || data.current?.id !== itemId) return undefined;
      done = data.current;
      return settleQueue({ ...data, current: null });
    });
    if (done) deleteMp3(done);
  } catch (err) {
    console.warn('Não foi possível passar a música:', err);
  } finally {
    setTimeout(() => { if (advancingFrom === itemId) advancingFrom = null; }, 3000);
  }
}

export const skipMusic = async () => {
  const cur = musicDoc?.current;
  const key = currentKey();
  if (!cur || !key) return;
  const listeners = roomListeners();
  if (isCurrentUserAdmin() || listeners.length <= 1) {
    await advanceFrom(cur.id);
    return;
  }
  const who = me();
  let passed = false;
  try {
    await withMusicDoc(key, (data) => {
      passed = false;
      if (!data || data.current?.id !== cur.id) return undefined;
      const votes = [...new Set([...(data.skipVotes || []), who])].filter(u => listeners.includes(u));
      if (votes.length >= votesNeeded(listeners.length)) {
        passed = true;
        return settleQueue({ ...data, current: null });
      }
      return { ...data, skipVotes: votes };
    });
    if (passed) deleteMp3(cur);
    else showToast('Seu voto para pular foi contado.');
  } catch (err) {
    showToast('Não foi possível votar agora.');
  }
};

// Liga/desliga o vídeo do YouTube: admin ou quem está sozinho decide; senão, maioria
export const voteMusicVideo = async () => {
  const key = currentKey();
  if (!key) return;
  const listeners = roomListeners();
  const direct = isCurrentUserAdmin() || listeners.length <= 1;
  const target = !musicDoc?.videoOn;
  const who = me();
  let changed = false;
  try {
    await withMusicDoc(key, (data) => {
      changed = false;
      const base = data || newMusicDoc(key);
      if (Boolean(base.videoOn) === target) return undefined;
      const votes = [...new Set([...(base.videoVotes || []), who])].filter(u => listeners.includes(u));
      changed = direct || votes.length >= votesNeeded(listeners.length);
      return changed ? settleQueue({ ...base, videoOn: target, videoVotes: [] }) : { ...base, videoVotes: votes };
    });
    if (changed) showToast(target ? 'Vídeo do YouTube ativado.' : 'Vídeo desligado. A roda toca só MP3.');
    else showToast('Seu voto foi contado.');
  } catch (err) {
    showToast('Não foi possível votar agora.');
  }
};

export const removeQueuedMusic = async (itemId) => {
  const key = currentKey();
  if (!key) return;
  const admin = isCurrentUserAdmin();
  const who = me();
  let removed = null;
  await withMusicDoc(key, (data) => {
    removed = null;
    if (!data) return undefined;
    const item = (data.queue || []).find(q => q.id === itemId);
    if (!item || (!admin && item.addedBy !== who)) return undefined;
    removed = item;
    return { ...data, queue: data.queue.filter(q => q.id !== itemId) };
  }).then(() => { if (removed) deleteMp3(removed); }).catch(() => showToast('Não foi possível tirar da fila.'));
};

export const clearMusicQueue = async () => {
  const key = currentKey();
  if (!key || !isCurrentUserAdmin()) return;
  let old = null;
  await withMusicDoc(key, (data) => { old = data; return null; }).then(() => deleteDocFiles(old)).catch(() => showToast('Não foi possível limpar a fila.'));
};

function deleteDocFiles(data) {
  if (data) [data.current, ...(data.queue || [])].forEach(it => { if (it?.fileId) deleteMp3(it); });
}

// Ninguém mais ouvindo: a fila da roda e os MP3 dela são apagados
export function clearMusicIfAlone(serverId, channelId) {
  if (!serverId || !channelId || !state.isCloudReady) return;
  const others = Object.values(state.voiceStatesMap).filter(v => v.channelId === channelId && normUser(v.username) !== me());
  if (others.length) return;
  const key = musicKey(serverId, channelId);
  const ref = docPath('music', key);
  if (key === musicDocKey) {
    deleteDocFiles(musicDoc);
    deleteDoc(ref).catch(() => {});
  } else {
    getDoc(ref).then(snap => {
      if (!snap.exists()) return;
      deleteDocFiles(snap.data());
      return deleteDoc(ref);
    }).catch(() => {});
  }
}

// ------------------------------------------------------------------ player do YouTube
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (window.__ytApiPromise) return window.__ytApiPromise;
  window.__ytApiPromise = new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  });
  return window.__ytApiPromise;
}

async function ensurePlayer() {
  if (player) return;
  await loadYouTubeApi();
  if (player) return;
  player = new window.YT.Player('yt-player', {
    width: '100%',
    height: '100%',
    playerVars: { autoplay: 1, controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3 },
    events: {
      onReady: () => { playerReady = true; syncPlayer(); },
      onStateChange: (ev) => {
        if (ev.data === window.YT.PlayerState.ENDED) advanceFrom(loadedItemId);
        // Na roda ninguém pausa sozinho: se pausou, volta a tocar
        if (ev.data === window.YT.PlayerState.PAUSED && loadedItemId && player.getDuration() - player.getCurrentTime() > 2) player.playVideo();
        if (ev.data === window.YT.PlayerState.PLAYING) renderMusicNow();
      },
      onError: (ev) => {
        const failed = loadedItemId;
        if ([100, 101, 150, 153].includes(ev.data)) showToast('Esse vídeo não pode tocar fora do YouTube. Pulando.');
        else showToast('O YouTube não conseguiu tocar esse vídeo. Pulando.');
        setTimeout(() => advanceFrom(failed), 800);
      }
    }
  });
}

// ------------------------------------------------------------------ player de MP3
const audioEl = new Audio();
audioEl.addEventListener('ended', () => { if (musicDoc?.current?.fileId) advanceFrom(loadedItemId); });
let mp3StartTimer = null;

const expectedPos = (cur) => (Date.now() - (cur.startedAt || Date.now())) / 1000;

function playMp3At(cur) {
  clearTimeout(mp3StartTimer);
  const pos = expectedPos(cur);
  if (pos < 0) {
    mp3StartTimer = setTimeout(() => { if (loadedItemId === cur.id) playMp3At(cur); }, -pos * 1000);
    return;
  }
  if (cur.duration && pos >= cur.duration) { advanceFrom(cur.id); return; }
  audioEl.currentTime = pos;
  audioEl.play().catch(err => { if (err.name === 'NotAllowedError') showToast('Clique em qualquer lugar do FubasCord para liberar o som da música.'); });
}

async function startMp3(cur, retry = true) {
  try {
    const url = await loadMp3(cur);
    if (loadedItemId !== cur.id) return;
    audioEl.src = url;
    applyPlayerVolume();
    playMp3At(cur);
  } catch (err) {
    if (loadedItemId !== cur.id) return;
    if (err.code === 'missing') { advanceFrom(cur.id); return; }
    if (retry) setTimeout(() => { if (loadedItemId === cur.id) startMp3(cur, false); }, 3000);
    else showToast('Não consegui baixar este MP3. A próxima música toca normalmente.');
  }
}

function stopPlayback() {
  clearTimeout(mp3StartTimer);
  loadedItemId = null;
  if (audioEl.src) { audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load(); }
  if (player && playerReady) player.stopVideo();
}

// ------------------------------------------------------------------ sincronia e anúncio
// O player do YouTube não avisa quando há anúncio. O sinal é o tempo da música parado.
// Só nessa hora o canto do botão "Pular" aceita clique; o resto do vídeo segue bloqueado.
const MAX_DRIFT_S = 3;
const RESYNC_EVERY_MS = 10000;
const STALLED_MS = 1500;
let lastResyncAt = 0;
let lastVideoTime = null;
let lastMoveAt = 0;
let adClickUntil = 0;

function setAdClick(open) {
  const box = document.querySelector('.music-video');
  if (!box || box.classList.contains('is-ad') === open) return;
  box.classList.toggle('is-ad', open);
  if (!open && document.activeElement?.tagName === 'IFRAME') document.activeElement.blur();
}

export const allowAdClick = () => {
  adClickUntil = Date.now() + 10000;
  setAdClick(true);
  showToast('Botão Pular liberado por 10 segundos.');
};

function needsResync(cur, pos, duration) {
  const expected = expectedPos(cur);
  return Date.now() - lastResyncAt >= RESYNC_EVERY_MS && Math.abs(expected - pos) > MAX_DRIFT_S && expected >= 0 && expected < duration - 2;
}

function musicTick() {
  const cur = musicDoc?.current;
  if (!cur || loadedItemId !== cur.id) { setAdClick(false); return; }
  if (cur.fileId) {
    setAdClick(false);
    const dur = Number(cur.duration) || 0;
    if (dur && expectedPos(cur) > dur + 5) { advanceFrom(cur.id); return; }
    if (!audioEl.paused && needsResync(cur, audioEl.currentTime, dur)) {
      lastResyncAt = Date.now();
      audioEl.currentTime = expectedPos(cur);
    }
  } else if (player && playerReady) {
    const pos = player.getCurrentTime?.() || 0;
    const moving = lastVideoTime !== null && pos > lastVideoTime;
    lastVideoTime = pos;
    if (moving) lastMoveAt = Date.now();
    setAdClick(Date.now() < adClickUntil || Date.now() - lastMoveAt > STALLED_MS);
    if (moving && needsResync(cur, pos, player.getDuration?.() || 0)) {
      lastResyncAt = Date.now();
      lastVideoTime = null;
      player.seekTo(expectedPos(cur), true);
    }
  }
  if (!document.getElementById('voice-stage-view')?.classList.contains('hidden')) updateMusicProgress();
}

function applyPlayerVolume() {
  const muted = isMusicMuted() || state.isDeafened;
  audioEl.muted = muted;
  audioEl.volume = getVolume() / 100;
  if (!player || !playerReady) return;
  if (muted) player.mute(); else player.unMute();
  player.setVolume(getVolume());
}

function syncPlayer() {
  // No telão o som é do filme: a música da roda fica parada
  const doc = state.connectedVoiceChannelId && !inCinemaChannel() ? musicDoc : null;
  const cur = isPlayable(doc?.current, doc?.videoOn) ? doc.current : null;
  if (!cur) {
    if (loadedItemId) stopPlayback();
    clearInterval(progressTimer);
    progressTimer = null;
    setAdClick(false);
    return;
  }
  if (!progressTimer) progressTimer = setInterval(musicTick, 1000);
  if (!cur.fileId && !player) { if (loadedItemId) stopPlayback(); ensurePlayer(); return; }
  if (!cur.fileId && !playerReady) return;
  if (loadedItemId !== cur.id) {
    stopPlayback();
    loadedItemId = cur.id;
    lastResyncAt = 0;
    adClickUntil = 0;
    if (cur.fileId) {
      startMp3(cur);
    } else {
      lastVideoTime = null;
      lastMoveAt = Date.now();
      player.loadVideoById({ videoId: cur.videoId, startSeconds: Math.max(0, expectedPos(cur)) });
    }
  }
  applyPlayerVolume();
}

export const setMusicVolume = (val) => {
  localStorage.setItem(VOLUME_KEY, String(Math.round(Number(val) || 0)));
  if (Number(val) > 0 && isMusicMuted()) localStorage.setItem(MUTE_KEY, '0');
  applyPlayerVolume();
  renderMusicNow();
};

export const toggleMusicMute = () => {
  localStorage.setItem(MUTE_KEY, isMusicMuted() ? '0' : '1');
  applyPlayerVolume();
  renderMusicNow();
};

// ------------------------------------------------------------------ assinatura da roda atual
export function syncMusicSubscription() {
  const key = currentKey();
  if (key === musicDocKey) { syncPlayer(); renderMusicPanel(); return; }
  if (unsubscribeMusic) { unsubscribeMusic(); unsubscribeMusic = null; }
  musicDocKey = key;
  musicDoc = null;
  stopPlayback();
  syncPlayer();
  if (key && state.isCloudReady) {
    unsubscribeMusic = onSnapshot(docPath('music', key), (snap) => {
      musicDoc = snap.exists() ? snap.data() : null;
      afterMusicChange();
    }, (err) => console.warn('Fila de música indisponível:', err));
  }
  renderMusicPanel();
}

function afterMusicChange() {
  syncPlayer();
  const items = [musicDoc?.current, ...(musicDoc?.queue || [])];
  pruneMp3Cache(items);
  // Já deixa a próxima baixada, para não ter buraco entre as músicas
  const next = (musicDoc?.queue || []).find(q => isPlayable(q, musicDoc.videoOn));
  if (next?.fileId && !inCinemaChannel()) loadMp3(next).catch(() => {});
  renderMusicPanel();
}

// ------------------------------------------------------------------ painel no palco de voz
const fmtTime = (s) => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

function playbackTime(cur) {
  let pos = 0, dur = 0;
  if (cur?.fileId) {
    dur = Number(cur.duration) || 0;
    pos = loadedItemId === cur.id ? audioEl.currentTime || 0 : 0;
  } else if (player && playerReady && loadedItemId === cur?.id) {
    dur = player.getDuration?.() || 0;
    pos = player.getCurrentTime?.() || 0;
  }
  return { pos, dur, pct: dur > 0 ? Math.min(100, (pos / dur) * 100) : 0 };
}

// A cada segundo muda só o tempo: redesenhar tudo atrapalhava clicar e arrastar o volume
function updateMusicProgress() {
  const { pos, dur, pct } = playbackTime(musicDoc?.current);
  const set = (id, fn) => { const el = document.getElementById(id); if (el) fn(el); };
  set('music-bar', el => { el.style.width = `${pct.toFixed(1)}%`; });
  set('music-pos', el => { el.textContent = fmtTime(pos); });
  set('music-dur', el => { el.textContent = dur > 0 ? fmtTime(dur) : '--:--'; });
}

function renderMusicVideoVote() {
  const el = document.getElementById('music-video-vote');
  if (!el) return;
  const on = Boolean(musicDoc?.videoOn);
  const listeners = roomListeners();
  const direct = isCurrentUserAdmin() || listeners.length <= 1;
  const votes = (musicDoc?.videoVotes || []).filter(u => listeners.includes(u));
  const voted = !direct && votes.includes(me());
  const verb = on ? 'desligar' : 'ativar';
  const text = direct ? (on ? 'Desligar vídeo' : 'Ativar vídeo') : `Votar para ${verb} · ${votes.length}/${votesNeeded(listeners.length)}`;
  el.innerHTML = `
    <span class="text-xs text-[#8f96b8]">Vídeo do YouTube: <strong class="${on ? 'text-[#2ec98a]' : 'text-[#b6bbd6]'}">${on ? 'ligado' : 'desligado'}</strong></span>
    <button type="button" onclick="voteMusicVideo()" class="btn btn-soft h-8 px-3 !rounded-full text-xs" ${voted ? 'disabled' : ''}>${text}</button>`;
}

function renderMusicNow() {
  const box = document.getElementById('music-now-info');
  if (!box) return;
  const cur = musicDoc?.current;
  const panel = document.getElementById('music-panel');
  panel?.classList.toggle('is-playing', Boolean(cur && !cur.fileId));
  if (!cur) {
    box.innerHTML = `
      <p class="text-[13px] font-semibold text-white">Nenhuma música tocando</p>
      <p class="text-xs text-[#8f96b8] mt-1">${musicDoc?.queue?.length ? 'As da fila são do YouTube e esperam a roda ativar o vídeo.' : 'Envie um MP3 de até 10 MB. Todo mundo da roda ouve junto.'}</p>`;
    return;
  }
  const listeners = roomListeners();
  const votes = (musicDoc.skipVotes || []).filter(u => listeners.includes(u)).length;
  const needVote = !isCurrentUserAdmin() && listeners.length > 1;
  const voted = (musicDoc.skipVotes || []).includes(me());
  const vol = getVolume();
  const muted = isMusicMuted();
  const { pos, dur, pct } = playbackTime(cur);
  box.innerHTML = `
    <p class="text-[11px] font-semibold uppercase tracking-wider text-[#2ec98a]">Tocando agora</p>
    <p class="text-[14px] font-semibold text-white leading-snug mt-1 line-clamp-2" title="${escapeHtml(cur.title)}">${escapeHtml(cur.title)}</p>
    <p class="text-xs text-[#8f96b8] mt-0.5 truncate">Pedido por ${escapeHtml(cur.addedByName || cur.addedBy || 'alguém')}</p>
    <div class="music-progress mt-2.5"><span id="music-bar" style="width:${pct.toFixed(1)}%"></span></div>
    <div class="flex items-center justify-between text-[11px] text-[#6c7397] font-mono mt-1"><span id="music-pos">${fmtTime(pos)}</span><span id="music-dur">${dur > 0 ? fmtTime(dur) : '--:--'}</span></div>
    <div class="flex flex-wrap items-center gap-2 mt-2.5">
      <button type="button" onclick="skipMusic()" class="btn ${voted && needVote ? 'btn-soft' : 'btn-primary'} h-9 px-3.5 !rounded-full text-xs" ${voted && needVote ? 'disabled' : ''}>
        ${ic('play', 'w-3.5 h-3.5')}${needVote ? `Votar para pular · ${votes}/${votesNeeded(listeners.length)}` : 'Pular'}
      </button>
      <span class="inline-flex items-center gap-2 h-9 px-3 rounded-full bg-white/[0.05]">
        <button type="button" onclick="toggleMusicMute()" title="${muted ? 'Ligar o som da música' : 'Silenciar a música só para você'}" class="text-[#b6bbd6] hover:text-white cursor-pointer">${ic(muted ? 'volume-off' : 'volume', 'w-4 h-4')}</button>
        <input type="range" min="0" max="100" value="${muted ? 0 : vol}" oninput="setMusicVolume(this.value)" aria-label="Volume da música" class="music-volume w-24" />
      </span>
      ${cur.fileId ? '' : `<button type="button" onclick="allowAdClick()" title="Use se o botão Pular do anúncio não responder" class="text-[11px] text-[#8f96b8] hover:text-white cursor-pointer">Anúncio não pula?</button>`}
    </div>`;
}

function renderMusicQueue() {
  const el = document.getElementById('music-queue');
  if (!el) return;
  const queue = musicDoc?.queue || [];
  const admin = isCurrentUserAdmin();
  const who = me();
  if (!queue.length) { el.innerHTML = ''; return; }
  const shown = queue.slice(0, 15);
  el.innerHTML = `
    <div class="flex items-center justify-between mb-2">
      <p class="text-[11px] font-semibold uppercase tracking-wider text-[#8f96b8]">Próximas · ${queue.length}</p>
      ${admin ? `<button type="button" onclick="clearMusicQueue()" class="text-[11px] text-[#8f96b8] hover:text-[#ff5a6a] cursor-pointer">Limpar fila</button>` : ''}
    </div>
    <ol class="space-y-1">
      ${shown.map((q, i) => `
        <li class="music-queue-item">
          <span class="w-5 text-right text-[11px] text-[#6c7397] font-mono shrink-0">${i + 1}</span>
          ${q.fileId
            ? `<span class="w-10 h-[30px] rounded-md shrink-0 bg-white/[0.06] text-[#a9b2ff] grid place-items-center">${ic('music', 'w-4 h-4')}</span>`
            : `<img src="https://i.ytimg.com/vi/${escapeHtml(q.videoId)}/default.jpg" alt="" class="w-10 h-[30px] rounded-md object-cover shrink-0 bg-black/30" loading="lazy" />`}
          <span class="min-w-0 flex-1">
            <span class="block text-[13px] text-[#e6e8f5] truncate">${escapeHtml(q.title)}</span>
            <span class="block text-[11px] text-[#6c7397] truncate">${escapeHtml(q.addedByName || q.addedBy)}${isPlayable(q, musicDoc?.videoOn) ? '' : ' · espera o vídeo'}</span>
          </span>
          ${admin || q.addedBy === who ? `<button type="button" onclick="removeQueuedMusic(${jsStr(q.id)})" title="Tirar da fila" class="text-[#6c7397] hover:text-[#ff5a6a] cursor-pointer shrink-0">${ic('x', 'w-4 h-4')}</button>` : ''}
        </li>`).join('')}
    </ol>
    ${queue.length > shown.length ? `<p class="text-[11px] text-[#6c7397] mt-2">+ ${queue.length - shown.length} músicas</p>` : ''}`;
}

export function renderMusicPanel() {
  const panel = document.getElementById('music-panel');
  if (!panel) return;
  const show = Boolean(state.connectedVoiceChannelId) && !inCinemaChannel();
  panel.classList.toggle('hidden', !show);
  document.getElementById('music-settings-btn')?.classList.toggle('hidden', !isCurrentUserAdmin());
  if (!show) return;
  renderMusicNow();
  renderMusicQueue();
  renderMusicVideoVote();
}

export const handleMusicLinkSubmit = async (e) => {
  e.preventDefault();
  const input = document.getElementById('music-link-input');
  const text = input.value.trim();
  if (!text) return;
  input.disabled = true;
  const ok = await addMusicFromText(text);
  input.disabled = false;
  if (ok) input.value = '';
  input.focus();
};

// Mudou mudo/ensurdecido: aplica no player
export const refreshMusicAudio = () => applyPlayerVolume();
