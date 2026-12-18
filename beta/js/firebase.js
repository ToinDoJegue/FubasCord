// =========================================================================
// CONEXÃO COM FIREBASE (AUTH + FIRESTORE) E LISTENERS EM TEMPO REAL
// =========================================================================
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  getFirestore, collection, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, onSnapshot, addDoc,
  query, limit, arrayUnion, arrayRemove, FieldPath, runTransaction, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

import { APP_ID, firebaseConfig, DEFAULT_INVITE_CODE } from './config.js';
import { state } from './state.js';
import { normUser, showToast, applyRegistrationLockUI, canSeeServer, playPeerJoinSound, playPeerLeaveSound, playMessageSound } from './utils.js';

// Quem está na mesma roda de voz que eu (sem contar eu mesmo)
function myVoiceRoomPeers(voiceMap) {
  if (!state.connectedVoiceChannelId || !state.currentUser) return new Set();
  const me = normUser(state.currentUser.username);
  return new Set(Object.values(voiceMap)
    .filter(v => v.channelId === state.connectedVoiceChannelId && normUser(v.username) !== me)
    .map(v => normUser(v.username)));
}

function playVoiceRoomChangeSounds(before, after) {
  const joined = [...after].some(u => !before.has(u));
  const left = [...before].some(u => !after.has(u));
  if (joined) playPeerJoinSound();
  else if (left) playPeerLeaveSound();
}

let messagesBaselineLoaded = false;

// GIFs grandes de sala ficam em pedaços (coleção roomPhotos); baixa, junta e guarda em cache
const roomPhotoLoading = new Set();
function loadChunkedRoomPhotos() {
  Object.values(state.serversMap).forEach(srv => {
    const { photoId, photoChunks } = srv || {};
    if (!photoId || !(photoChunks > 0) || photoChunks > 10) return;
    if (state.roomPhotoCache[photoId] || roomPhotoLoading.has(photoId) || !canSeeServer(srv)) return;
    roomPhotoLoading.add(photoId);
    Promise.all(Array.from({ length: photoChunks }, (_, i) => getDoc(docPath('roomPhotos', `${photoId}_${i}`))))
      .then(snaps => {
        const parts = snaps.map(s => (s.exists() ? s.data().data : null));
        if (parts.some(p => typeof p !== 'string')) throw new Error('pedaço faltando');
        state.roomPhotoCache[photoId] = parts.join('');
        renderServers();
        renderChannels();
      })
      .catch(err => console.warn('Foto da sala não carregou:', err))
      .finally(() => roomPhotoLoading.delete(photoId));
  });
}
import { renderAuthPickers, restoreSavedSession } from './auth.js';
import { startNetworkMonitor, checkHostsHealth } from './network.js';
import { syncWebRTCPeers, handleIncomingSignal, stopScreenShare, closeAllWebRTC } from './webrtc.js';
import { renderMeBar, renderServers, renderChannels, renderMessages, renderMembers, renderVoiceStage, updateLiveJumpBanner } from './ui.js';

export { setDoc, getDoc, getDocs, updateDoc, deleteDoc, addDoc, query, limit, arrayUnion, arrayRemove, FieldPath, onSnapshot, runTransaction, serverTimestamp };

export const colPath = (colName) => collection(state.db, 'artifacts', APP_ID, 'public', 'data', colName);
export const docPath = (colName, id) => doc(state.db, 'artifacts', APP_ID, 'public', 'data', colName, id);

// Quem fecha o app à força deixa um voiceState "fantasma". Para não depender do relógio
// de cada PC (lastPing vem do relógio de quem grava), anotamos a hora local em que vimos
// o lastPing de cada pessoa mudar. O heartbeat grava a cada 8 s; sem mudança por 90 s = fantasma.
export const VOICE_GHOST_MS = 90000;
const voiceSeen = {}; // usuario -> { ping, at }

export function noteVoicePing(key, lastPing, now = Date.now()) {
  const prev = voiceSeen[key];
  if (!prev || prev.ping !== lastPing) voiceSeen[key] = { ping: lastPing, at: now };
}

export function rebuildActiveVoiceStates(now = Date.now()) {
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  const filtered = {};
  Object.entries(state.rawVoiceStates).forEach(([key, vState]) => {
    if (!vState || !vState.channelId) return;
    const seen = voiceSeen[key];
    if (key !== me && seen && now - seen.at > VOICE_GHOST_MS) return;
    filtered[key] = vState;
  });
  state.voiceStatesMap = filtered;
}

export function startPresenceHeartbeat() {
  if (state.presenceHeartbeatTimer) clearInterval(state.presenceHeartbeatTimer);
  state.presenceHeartbeatTimer = setInterval(async () => {
    if (!state.currentUser || !state.isCloudReady) return;
    const me = normUser(state.currentUser.username);
    const now = Date.now();

    updateDoc(docPath('users', me), { status: state.currentUser.status || 'online', lastSeen: now }).catch(() => {});
    window.ensureMusicChannels?.();

    if (state.connectedVoiceChannelId && !state.isJoiningVoice) {
      setDoc(docPath('voiceStates', me), {
        username: me,
        name: state.currentUser.name,
        emoji: state.currentUser.emoji,
        color: state.currentUser.color,
        serverId: state.connectedVoiceServerId || state.activeServerId,
        channelId: state.connectedVoiceChannelId,
        isMuted: state.isMuted,
        isDeafened: state.isDeafened,
        isStreaming: state.isSharingScreen,
        lastPing: now
      }, { merge: true }).catch(() => {});
    }

    const prevVoiceJson = JSON.stringify(state.voiceStatesMap);
    rebuildActiveVoiceStates();
    if (state.connectedVoiceChannelId) syncWebRTCPeers();
    if (JSON.stringify(state.voiceStatesMap) !== prevVoiceJson) {
      renderChannels();
      renderMembers();
      renderVoiceStage();
      updateLiveJumpBanner();
    }
  }, 8000);
}

export async function initBackend() {
  renderAuthPickers();
  const syncDot = document.getElementById('sync-dot');
  const syncText = document.getElementById('sync-text');

  if (!firebaseConfig) {
    syncDot.className = 'w-2 h-2 rounded-full bg-[#ff5a6a]';
    syncText.textContent = 'Modo Local (configure GITHUB_CONFIG para online)';
    seedLocalFallback();
    restoreSavedSession();
    return;
  }

  try {
    const app = initializeApp(firebaseConfig);
    state.auth = getAuth(app);
    state.db = getFirestore(app);

    if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
      await signInWithCustomToken(state.auth, __initial_auth_token);
    } else {
      await signInAnonymously(state.auth);
    }

    onAuthStateChanged(state.auth, async (user) => {
      if (!user) return;
      state.isCloudReady = true;
      syncDot.className = 'w-2 h-2 rounded-full bg-[#2ec98a]';
      syncText.textContent = 'Conectado ao servidor em tempo real';
      await ensureDefaultServer();
      await ensureSecuritySettings();
      startRealtimeListeners();
      startNetworkMonitor();
      startPresenceHeartbeat();
      restoreSavedSession();
    });
  } catch (err) {
    console.error(err);
    syncDot.className = 'w-2 h-2 rounded-full bg-[#ff5a6a]';
    syncText.textContent = 'Erro ao conectar no servidor';
  }
}

export async function ensureDefaultServer() {
  const srvRef = docPath('servers', 'srv-geral');
  const snap = await getDoc(srvRef);
  if (!snap.exists()) {
    await setDoc(srvRef, {
      id: 'srv-geral',
      name: 'Q.G. da Galera',
      icon: '🎮',
      channels: [
        { id: 'ch-geral', name: 'geral', type: 'text', topic: 'Bate-papo principal da galera' },
        { id: 'ch-clips', name: 'clipes-e-prints', type: 'text', topic: 'Mande imagens, memes e prints' },
        { id: 'vc-sala1', name: 'Sala Principal', type: 'voice' },
        { id: 'vc-chill', name: 'AFK / De Boa', type: 'voice' }
      ]
    });
    await addDoc(colPath('messages'), {
      channelId: 'ch-geral',
      authorId: 'system',
      authorName: 'FubasCord Bot',
      authorEmoji: '🤖',
      authorColor: '#6f7dff',
      text: 'Bem-vindos ao **FubasCord**! Clique em **Checklist** no topo se quiser testar seu microfone e conexão antes de entrar na **Sala Principal**.',
      timestamp: Date.now()
    });
  }
}

export async function ensureSecuritySettings() {
  const secRef = docPath('settings', 'security');
  const snap = await getDoc(secRef);
  if (!snap.exists()) {
    await setDoc(secRef, {
      registrationsOpen: true,
      inviteCode: DEFAULT_INVITE_CODE,
      updatedBy: 'system'
    });
  } else {
    const d = snap.data();
    state.securityConfig = {
      registrationsOpen: d.registrationsOpen !== false,
      roomCreationOpen: d.roomCreationOpen !== false,
      inviteCode: (d.inviteCode || DEFAULT_INVITE_CODE).toUpperCase(),
      updatedBy: d.updatedBy || ''
    };
  }
  applyRegistrationLockUI();
}

export function startRealtimeListeners() {
  onSnapshot(docPath('settings', 'security'), (snap) => {
    if (snap.exists()) {
      const d = snap.data();
      state.securityConfig = {
        registrationsOpen: d.registrationsOpen !== false,
        roomCreationOpen: d.roomCreationOpen !== false,
        inviteCode: (d.inviteCode || DEFAULT_INVITE_CODE).toUpperCase(),
        updatedBy: d.updatedBy || ''
      };
      applyRegistrationLockUI();
    }
  });

  onSnapshot(docPath('settings', 'network'), (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      state.netConfig = { ...state.netConfig, ...data };
      checkHostsHealth(false);
    }
  });

  onSnapshot(colPath('users'), (snap) => {
    const nextUsers = {};
    snap.forEach(d => {
      const u = d.data();
      const key = normUser(u.username || d.id);
      nextUsers[key] = { ...u, username: key };
    });

    const prevJson = JSON.stringify(state.usersMap);
    state.usersMap = nextUsers;
    applyRegistrationLockUI();
    rebuildActiveVoiceStates();

    if (state.currentUser) {
      const meKey = normUser(state.currentUser.username);
      if (!state.usersMap[meKey] && Object.keys(state.usersMap).length > 0) {
        showToast('Sua conta foi removida pelo administrador.');
        window.logoutUser();
        return;
      }
      if (state.usersMap[meKey]) {
        state.currentUser = state.usersMap[meKey];
        renderMeBar();
      }
    }

    if (JSON.stringify(state.usersMap) !== prevJson) {
      renderMembers();
      renderChannels();
      renderMessages();
    }
  });

  onSnapshot(colPath('servers'), (snap) => {
    state.serversMap = {};
    snap.forEach(d => { state.serversMap[d.id] = d.data(); });
    if (!state.serversMap[state.activeServerId]) {
      const first = Object.keys(state.serversMap)[0];
      if (first) state.activeServerId = first;
    }
    renderServers();
    renderChannels();
    loadChunkedRoomPhotos();
    window.ensureMusicChannels?.();
  });

  onSnapshot(colPath('messages'), (snap) => {
    const list = [];
    snap.forEach(d => list.push({ id: d.id, ...d.data() }));
    list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    state.messagesList = list;
    renderMessages();

    // Som para mensagem nova de outra pessoa, numa sala que eu consigo ver (não na carga inicial)
    if (messagesBaselineLoaded && state.currentUser) {
      const me = normUser(state.currentUser.username);
      const incoming = snap.docChanges().some(ch => {
        if (ch.type !== 'added') return false;
        const m = ch.doc.data();
        if (normUser(m.authorId) === me || Date.now() - (m.timestamp || 0) > 60000) return false;
        const srv = Object.values(state.serversMap).find(s => s.channels?.some(c => c.id === m.channelId));
        return !srv || canSeeServer(srv);
      });
      if (incoming) playMessageSound();
    }
    messagesBaselineLoaded = true;
  });

  onSnapshot(colPath('voiceStates'), (snap) => {
    const peersBefore = myVoiceRoomPeers(state.voiceStatesMap);
    const channelBefore = state.connectedVoiceChannelId;
    state.rawVoiceStates = {};
    snap.forEach(d => {
      const v = d.data();
      const key = normUser(v.username || d.id);
      state.rawVoiceStates[key] = { ...v, username: key };
      noteVoicePing(key, v.lastPing);
    });

    const prevVoiceJson = JSON.stringify(state.voiceStatesMap);
    rebuildActiveVoiceStates();

    if (state.connectedVoiceChannelId && state.currentUser && !state.isJoiningVoice) {
      const me = normUser(state.currentUser.username);
      if (!state.rawVoiceStates[me]) {
        if (state.isSharingScreen) stopScreenShare(true);
        closeAllWebRTC();
        state.connectedVoiceChannelId = null;
        state.connectedVoiceServerId = null;
        state.watchingStreamId = null;
        state.voiceViewMode = 'text';
        document.getElementById('voice-connected-panel').classList.add('hidden');
        showToast('Você foi desconectado da sala de voz pelo Admin.');
      } else if (state.rawVoiceStates[me].channelId && state.rawVoiceStates[me].channelId !== state.connectedVoiceChannelId) {
        // Um admin me arrastou para outra roda
        const target = state.rawVoiceStates[me];
        const srv = state.serversMap[target.serverId];
        const ch = srv?.channels?.find(c => c.id === target.channelId);
        if (ch) {
          state.activeServerId = target.serverId;
          showToast(`Um admin moveu você para ${ch.name}`);
          window.joinVoiceChannel(target.channelId, { movedByAdmin: true });
        }
      }
    }

    if (state.watchingStreamId && (!state.voiceStatesMap[state.watchingStreamId] || !state.voiceStatesMap[state.watchingStreamId].isStreaming)) {
      showToast('A transmissão de tela foi encerrada.');
      state.watchingStreamId = null;
      const videoEl = document.getElementById('stage-video');
      if (videoEl) videoEl.srcObject = null;
    }

    if (state.connectedVoiceChannelId && state.currentUser) {
      syncWebRTCPeers();
      // Só toca se eu continuo na mesma roda (minha própria entrada/saída já tem som)
      if (channelBefore === state.connectedVoiceChannelId && !state.isJoiningVoice) {
        playVoiceRoomChangeSounds(peersBefore, myVoiceRoomPeers(state.voiceStatesMap));
      }
    }

    if (JSON.stringify(state.voiceStatesMap) !== prevVoiceJson) {
      renderChannels();
      renderMembers();
      renderVoiceStage();
      updateLiveJumpBanner();
    }
  });

  onSnapshot(colPath('webrtcSignals'), (snap) => {
    if (!state.currentUser) return;
    const me = normUser(state.currentUser.username);
    snap.docChanges().forEach(async (change) => {
      if (change.type !== 'added') return;
      const sig = change.doc.data();
      if (normUser(sig.to) !== me) return;
      await handleIncomingSignal(change.doc.id, sig);
    });
  });

  const cleanupOnLeave = () => {
    if (state.currentUser && state.isCloudReady) {
      const me = normUser(state.currentUser.username);
      if (state.connectedVoiceChannelId) window.clearMusicIfAlone?.(state.voiceStatesMap[me]?.serverId || state.activeServerId, state.connectedVoiceChannelId);
      updateDoc(docPath('users', me), { status: 'offline' }).catch(() => {});
      deleteDoc(docPath('voiceStates', me)).catch(() => {});
    }
  };
  window.addEventListener('pagehide', cleanupOnLeave);
  window.addEventListener('beforeunload', cleanupOnLeave);
}

export function seedLocalFallback() {
  state.serversMap['srv-geral'] = {
    id: 'srv-geral',
    name: 'Q.G. da Galera',
    icon: '🎮',
    channels: [
      { id: 'ch-geral', name: 'geral', type: 'text', topic: 'Bate-papo principal da galera' },
      { id: 'vc-sala1', name: 'Sala Principal', type: 'voice' }
    ]
  };
}
