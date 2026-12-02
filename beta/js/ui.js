// =========================================================================
// INTERFACE PRINCIPAL, RENDERIZAÇÃO E AÇÕES DO CHAT
// =========================================================================
import { QUICK_EMOJIS } from './config.js';
import { state } from './state.js';
import { normUser, isCurrentUserAdmin, escapeHtml, formatMessageText, showToast } from './utils.js';
import { colPath, docPath, updateDoc, deleteDoc, addDoc } from './firebase.js';
import { getPeerVolume } from './audio.js';
import { attachStreamToStage } from './webrtc.js';
import { updateNetworkBadges } from './network.js';

export function renderAll() {
  renderMeBar();
  renderServers();
  renderChannels();
  renderMessages();
  renderMembers();
  renderVoiceStage();
  updateLiveJumpBanner();
  updateNetworkBadges();
  document.getElementById('emoji-grid').innerHTML = QUICK_EMOJIS.map(e => `
    <button type="button" onclick="insertEmoji('${e}')" class="p-1 rounded hover:bg-[#35373c] cursor-pointer">${e}</button>
  `).join('');
}

export function renderMeBar() {
  if (!state.currentUser) return;
  const av = document.getElementById('me-avatar');
  av.textContent = state.currentUser.emoji || '😎';
  av.style.backgroundColor = state.currentUser.color || '#5865f2';
  document.getElementById('me-name').textContent = state.currentUser.name;
  document.getElementById('me-tag').textContent = `@${state.currentUser.username}`;

  const statusColors = { online: '#23a55a', idle: '#f0b232', dnd: '#f23f43', offline: '#80848e' };
  document.getElementById('me-status-dot').style.backgroundColor = statusColors[state.currentUser.status] || '#23a55a';

  const muteBtn = document.getElementById('btn-mute');
  const deafBtn = document.getElementById('btn-deafen');
  muteBtn.classList.toggle('text-[#f23f43]', state.isMuted);
  deafBtn.classList.toggle('text-[#f23f43]', state.isDeafened);
}

export function renderServers() {
  const container = document.getElementById('server-list');
  const list = Object.values(state.serversMap);
  container.innerHTML = list.map(srv => {
    const active = srv.id === state.activeServerId;
    const hasLive = Object.values(state.voiceStatesMap).some(v => v.serverId === srv.id && v.isStreaming);
    return `
      <div class="server-wrap relative flex items-center justify-center w-full ${active ? 'active' : ''}">
        <span class="server-pill absolute left-0 w-1 h-0 opacity-0 bg-white rounded-r-full"></span>
        <button type="button" onclick="selectServer('${srv.id}')" title="${escapeHtml(srv.name)}"
          class="server-icon w-12 h-12 rounded-[24px] ${active ? 'bg-[#5865f2] text-white' : 'bg-[#313338] hover:bg-[#5865f2] text-[#dbdee1] hover:text-white'} flex items-center justify-center text-xl shadow-md cursor-pointer">
          ${escapeHtml(srv.icon || '💬')}
        </button>
        ${hasLive ? `<span class="absolute -bottom-0.5 right-2.5 w-4 h-4 rounded-full bg-[#f23f43] border-2 border-[#1e1f22] flex items-center justify-center text-[8px] font-bold text-white">●</span>` : ''}
      </div>
    `;
  }).join('');
}

export function renderChannels() {
  const srv = state.serversMap[state.activeServerId];
  if (!srv) return;
  document.getElementById('current-server-name').textContent = srv.name;
  const channels = srv.channels || [];
  const textChannels = channels.filter(c => c.type === 'text');
  const voiceChannels = channels.filter(c => c.type === 'voice');

  const activeText = textChannels.find(c => c.id === state.activeChannelId) || textChannels[0];
  if (activeText) {
    state.activeChannelId = activeText.id;
    document.getElementById('active-channel-title').textContent = activeText.name;
    document.getElementById('active-channel-topic').textContent = activeText.topic || '';
    document.getElementById('message-input').placeholder = `Conversar em #${activeText.name}`;
  }

  const isAdmin = isCurrentUserAdmin();
  const me = state.currentUser ? normUser(state.currentUser.username) : '';

  const listEl = document.getElementById('channel-list');
  listEl.innerHTML = `
    <div>
      <div class="flex items-center justify-between px-1.5 mb-1 text-[11px] font-bold uppercase tracking-wider text-[#949ba4]">
        <span>Canais de Texto</span>
        <button type="button" onclick="openCreateChannelModal('text')" title="Criar Canal de Texto" class="text-base leading-none hover:text-white cursor-pointer">+</button>
      </div>
      <div class="space-y-0.5">
        ${textChannels.map(ch => {
          const isSelected = state.voiceViewMode === 'text' && ch.id === state.activeChannelId;
          return `
            <button type="button" onclick="selectTextChannel('${ch.id}')" class="w-full flex items-center gap-1.5 px-2 py-1.5 rounded text-sm font-medium cursor-pointer transition ${isSelected ? 'bg-[#404249] text-white' : 'text-[#949ba4] hover:bg-[#35373c] hover:text-[#dbdee1]'}">
              <span class="text-[#80848e] text-base leading-none">#</span>
              <span class="truncate">${escapeHtml(ch.name)}</span>
            </button>
          `;
        }).join('')}
      </div>
    </div>

    <div>
      <div class="flex items-center justify-between px-1.5 mb-1 text-[11px] font-bold uppercase tracking-wider text-[#949ba4]">
        <span>Canais de Voz</span>
        <button type="button" onclick="openCreateChannelModal('voice')" title="Criar Canal de Voz" class="text-base leading-none hover:text-white cursor-pointer">+</button>
      </div>
      <div class="space-y-1">
        ${voiceChannels.map(vc => {
          const isConnectedHere = state.connectedVoiceChannelId === vc.id;
          const isViewingHere = state.voiceViewMode === 'voice' && isConnectedHere;
          const occupants = Object.values(state.voiceStatesMap).filter(v => v.channelId === vc.id);
          return `
            <div>
              <button type="button" onclick="joinVoiceChannel('${vc.id}')" class="w-full flex items-center justify-between px-2 py-1.5 rounded text-sm font-medium cursor-pointer transition ${isViewingHere ? 'bg-[#404249] text-white' : (isConnectedHere ? 'text-[#23a55a] hover:bg-[#35373c]' : 'text-[#949ba4] hover:bg-[#35373c] hover:text-[#dbdee1]')}">
                <span class="flex items-center gap-1.5 truncate">
                  <svg class="w-4 h-4 shrink-0 ${isConnectedHere ? 'text-[#23a55a]' : 'text-[#80848e]'}" fill="currentColor" viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>
                  <span class="truncate">${escapeHtml(vc.name)}</span>
                </span>
                ${occupants.length > 0 ? `<span class="text-[11px] bg-[#1e1f22] text-[#b5bac1] px-1.5 rounded-full">${occupants.length}</span>` : ''}
              </button>
              ${occupants.length > 0 ? `
                <div class="pl-5 pr-1 py-1 space-y-1">
                  ${occupants.map(occ => {
                    const occKey = normUser(occ.username);
                    const isOccMe = occKey === me;
                    const isSpeaking = Boolean(state.speakingPeers[occKey]);
                    return `
                      <div onclick="${occ.isStreaming ? `watchMemberStream('${occ.username}')` : `joinVoiceChannel('${vc.id}')`}"
                        class="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded hover:bg-[#35373c] cursor-pointer">
                        <div class="flex items-center gap-2 min-w-0">
                          <div data-speaking-avatar="${occKey}" style="background:${occ.color || '#5865f2'}" class="w-6 h-6 rounded-full flex items-center justify-center text-xs text-white shrink-0 ${isSpeaking ? 'speaking-ring' : ''}">${escapeHtml(occ.emoji || '😎')}</div>
                          <span class="text-xs text-[#dbdee1] hover:text-white truncate">${escapeHtml(occ.name)}</span>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          ${occ.isMuted ? `<span title="Mutado" class="text-[11px] text-[#f23f43]">🔇</span>` : ''}
                          ${occ.isStreaming ? `<span class="bg-[#f23f43] text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded tracking-wide">AO VIVO</span>` : ''}
                          ${isAdmin && !isOccMe ? `<button type="button" onclick="adminKickFromVoice('${occ.username}', event)" title="Desconectar da Sala (Admin)" class="px-1.5 py-0.5 rounded bg-[#f23f43]/20 hover:bg-[#f23f43] text-[#f23f43] hover:text-white text-[10px] font-bold transition cursor-pointer">✕</button>` : ''}
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

export function renderMessages() {
  const container = document.getElementById('messages-container');
  const query = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
  const filtered = state.messagesList.filter(m => m.channelId === state.activeChannelId && (!query || (m.text || '').toLowerCase().includes(query) || (m.authorName || '').toLowerCase().includes(query)));

  const wasNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="py-12 text-center">
        <div class="w-14 h-14 mx-auto mb-3 rounded-full bg-[#3f4147] flex items-center justify-center text-2xl">#</div>
        <h3 class="text-lg font-bold text-white">Bem-vindo ao canal!</h3>
        <p class="text-xs text-[#949ba4] mt-1">Nenhuma mensagem ainda. Mande um oi para a galera!</p>
      </div>
    `;
    return;
  }

  const isAdmin = isCurrentUserAdmin();
  const me = state.currentUser ? normUser(state.currentUser.username) : '';

  container.innerHTML = filtered.map((msg, idx) => {
    const prev = filtered[idx - 1];
    const grouped = prev && prev.authorId === msg.authorId && (msg.timestamp - prev.timestamp) < 300000 && !msg.replyTo;
    const timeStr = new Date(msg.timestamp || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const canDelete = Boolean(state.currentUser && (normUser(msg.authorId) === me || isAdmin));
    const reactions = msg.reactions || {};

    return `
      <div class="msg-row group relative px-2 py-1 rounded flex items-start gap-3 ${grouped ? 'mt-0' : 'mt-3'}">
        ${grouped
          ? `<div class="w-10 text-[10px] text-transparent group-hover:text-[#949ba4] text-right pt-1 shrink-0 select-none">${timeStr}</div>`
          : `<div style="background:${msg.authorColor || '#5865f2'}" class="w-10 h-10 rounded-full flex items-center justify-center text-lg text-white shrink-0 mt-0.5">${escapeHtml(msg.authorEmoji || '😎')}</div>`
        }
        <div class="flex-1 min-w-0">
          ${msg.replyTo ? `
            <div class="flex items-center gap-1.5 text-xs text-[#949ba4] mb-1 pl-2 border-l-2 border-[#4e5058]">
              <strong class="text-[#dbdee1]">@${escapeHtml(msg.replyTo.authorName)}</strong>
              <span class="truncate">${escapeHtml(msg.replyTo.text || 'Imagem')}</span>
            </div>
          ` : ''}
          ${!grouped ? `
            <div class="flex items-baseline gap-2">
              <span class="font-semibold text-sm text-white">${escapeHtml(msg.authorName)}</span>
              <span class="text-[11px] text-[#949ba4]">${timeStr}</span>
            </div>
          ` : ''}
          ${msg.text ? `<div class="text-sm text-[#dbdee1] leading-relaxed break-words selectable">${formatMessageText(msg.text)}</div>` : ''}
          ${msg.image ? `<img src="${msg.image}" alt="Anexo" onclick="openImageLightbox('${msg.image}')" class="mt-1.5 max-h-72 rounded-lg border border-[#1e1f22] cursor-zoom-in" />` : ''}
          ${Object.keys(reactions).length > 0 ? `
            <div class="flex flex-wrap gap-1.5 mt-1.5">
              ${Object.entries(reactions).map(([emoji, users]) => {
                if (!users || users.length === 0) return '';
                const mine = state.currentUser && users.includes(me);
                return `
                  <button type="button" onclick="toggleReaction('${msg.id}', '${emoji}')" class="flex items-center gap-1 px-2 py-0.5 rounded-md text-xs border cursor-pointer transition ${mine ? 'bg-[#5865f2]/20 border-[#5865f2] text-white' : 'bg-[#2b2d31] border-transparent hover:border-[#4e5058] text-[#b5bac1]'}">
                    <span>${emoji}</span>
                    <span class="font-semibold text-[11px]">${users.length}</span>
                  </button>
                `;
              }).join('')}
            </div>
          ` : ''}
        </div>

        <div class="msg-actions absolute -top-3 right-2 bg-[#313338] border border-[#1e1f22] rounded-md shadow-lg flex items-center overflow-hidden">
          <button type="button" onclick="toggleReaction('${msg.id}', '👍')" title="Curtir" class="px-2 py-1 hover:bg-[#35373c] text-xs cursor-pointer">👍</button>
          <button type="button" onclick="toggleReaction('${msg.id}', '😂')" title="Rir" class="px-2 py-1 hover:bg-[#35373c] text-xs cursor-pointer">😂</button>
          <button type="button" onclick="toggleReaction('${msg.id}', '🔥')" title="Fogo" class="px-2 py-1 hover:bg-[#35373c] text-xs cursor-pointer">🔥</button>
          <button type="button" onclick="startReply('${msg.id}')" title="Responder" class="px-2 py-1 hover:bg-[#35373c] text-xs text-[#b5bac1] hover:text-white cursor-pointer">↩️</button>
          ${canDelete ? `<button type="button" onclick="deleteMessage('${msg.id}', event)" title="Apagar Mensagem" class="px-2 py-1 hover:bg-[#f23f43] text-xs text-[#f23f43] hover:text-white cursor-pointer">🗑️</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  if (wasNearBottom) container.scrollTop = container.scrollHeight;
}

export function renderMembers() {
  const container = document.getElementById('members-drawer');
  const allUsers = Object.values(state.usersMap);
  const online = allUsers.filter(u => u.status !== 'offline');
  const offline = allUsers.filter(u => u.status === 'offline');
  const isAdmin = isCurrentUserAdmin();
  const me = state.currentUser ? normUser(state.currentUser.username) : '';

  const statusColors = { online: '#23a55a', idle: '#f0b232', dnd: '#f23f43', offline: '#80848e' };

  const renderGroup = (title, list) => {
    if (list.length === 0) return '';
    return `
      <div class="mb-4">
        <h4 class="px-2 mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#949ba4]">${title} — ${list.length}</h4>
        <div class="space-y-0.5">
          ${list.map(u => {
            const uKey = normUser(u.username);
            const vState = state.voiceStatesMap[uKey];
            const isOtherUser = uKey !== me;
            const canDeleteOrKick = isAdmin && isOtherUser && !u.isAdmin;
            const isSpeaking = Boolean(state.speakingPeers[uKey]);
            return `
              <div onclick="${vState?.isStreaming ? `watchMemberStream('${u.username}')` : ''}"
                class="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded hover:bg-[#35373c] ${u.status === 'offline' ? 'opacity-65' : ''} ${vState?.isStreaming ? 'cursor-pointer' : ''}">
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="relative shrink-0">
                    <div data-speaking-avatar="${uKey}" style="background:${u.color || '#5865f2'}" class="w-8 h-8 rounded-full flex items-center justify-center text-sm text-white ${isSpeaking ? 'speaking-ring' : ''}">${escapeHtml(u.emoji || '😎')}</div>
                    <span style="background:${statusColors[u.status] || '#23a55a'}" class="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#2b2d31]"></span>
                  </div>
                  <div class="min-w-0 leading-tight">
                    <div class="flex items-center gap-1">
                      <span class="text-sm font-medium text-[#dbdee1] truncate">${escapeHtml(u.name)}</span>
                      ${u.isAdmin ? `<span title="Admin" class="text-[10px] bg-[#5865f2]/20 text-[#949cf7] px-1 rounded font-bold">ADMIN</span>` : ''}
                    </div>
                    <p class="text-[11px] text-[#949ba4] truncate">${vState ? (vState.isStreaming ? '🔴 Transmitindo tela' : '🔊 Na sala de voz') : `@${escapeHtml(u.username)}`}</p>
                  </div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  ${vState?.isStreaming ? `<span class="bg-[#f23f43] text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded">LIVE</span>` : ''}
                  ${isAdmin && isOtherUser ? `<button type="button" onclick="adminTogglePromoteUser('${u.username}', event)" title="${u.isAdmin ? 'Remover Admin' : 'Promover a Admin'}" class="p-1.5 rounded ${u.isAdmin ? 'bg-[#5865f2]/25 hover:bg-[#5865f2] text-[#949cf7] hover:text-white' : 'bg-[#23a55a]/15 hover:bg-[#23a55a] text-[#23a55a] hover:text-white'} text-[11px] font-bold transition cursor-pointer">👑</button>` : ''}
                  ${canDeleteOrKick && vState ? `<button type="button" onclick="adminKickFromVoice('${u.username}', event)" title="Desconectar da Sala (Admin)" class="p-1.5 rounded bg-[#f0b232]/20 hover:bg-[#f0b232] text-[#f0b232] hover:text-black text-[11px] font-bold transition cursor-pointer">👢</button>` : ''}
                  ${canDeleteOrKick ? `<button type="button" onclick="adminDeleteUserProfile('${u.username}', event)" title="Excluir Perfil (Admin)" class="p-1.5 rounded bg-[#f23f43]/15 hover:bg-[#f23f43] text-[#f23f43] hover:text-white text-[11px] font-bold transition cursor-pointer">🗑️</button>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  };

  container.innerHTML = renderGroup('Online', online) + renderGroup('Offline', offline);
}

export function renderVoiceStage() {
  const textView = document.getElementById('text-channel-view');
  const stageView = document.getElementById('voice-stage-view');

  if (!state.connectedVoiceChannelId || state.voiceViewMode !== 'voice') {
    textView.classList.remove('hidden');
    stageView.classList.add('hidden');
    return;
  }

  textView.classList.add('hidden');
  stageView.classList.remove('hidden');

  const srv = state.serversMap[state.activeServerId];
  const ch = srv?.channels?.find(c => c.id === state.connectedVoiceChannelId);
  document.getElementById('voice-stage-title').textContent = ch ? ch.name : 'Sala de Voz';

  const occupants = Object.values(state.voiceStatesMap).filter(v => v.channelId === state.connectedVoiceChannelId);
  const anyStreaming = occupants.some(o => o.isStreaming);
  const livePill = document.getElementById('stage-live-pill');
  livePill.classList.toggle('hidden', !anyStreaming);
  livePill.classList.toggle('flex', anyStreaming);

  const playerBox = document.getElementById('live-player-box');
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  const isAdmin = isCurrentUserAdmin();

  if (state.watchingStreamId && state.voiceStatesMap[state.watchingStreamId]?.isStreaming) {
    const streamer = state.voiceStatesMap[state.watchingStreamId];
    const isSelfStream = state.watchingStreamId === me;
    playerBox.classList.remove('hidden');
    document.getElementById('stage-streamer-badge').textContent = isSelfStream ? 'Você está transmitindo sua tela' : `Tela de ${streamer.name}`;
    document.getElementById('stage-stop-watch-btn').textContent = isSelfStream ? 'Encerrar Live' : 'Parar de assistir';
    document.getElementById('watch-volume-wrap').classList.toggle('hidden', isSelfStream);

    // Sincroniza seletores de qualidade (Resolução e FPS) respeitando o teto do transmissor
    const resSel = document.getElementById('stage-res-select');
    const fpsSel = document.getElementById('stage-fps-select');
    if (resSel && fpsSel) {
      const maxRes = Number(streamer.streamMaxRes || 1080);
      const maxFps = Number(streamer.streamMaxFps || 60);

      const opt1080 = resSel.querySelector('option[value="1080"]');
      const opt60 = fpsSel.querySelector('option[value="60"]');
      if (opt1080) opt1080.disabled = !isSelfStream && maxRes < 1080;
      if (opt60) opt60.disabled = !isSelfStream && maxFps < 60;

      if (!isSelfStream && state.viewerQuality.res === '1080' && maxRes < 1080) state.viewerQuality.res = '720';
      if (!isSelfStream && state.viewerQuality.fps === '60' && maxFps < 60) state.viewerQuality.fps = '30';

      resSel.value = isSelfStream ? state.streamQuality.res : state.viewerQuality.res;
      fpsSel.value = isSelfStream ? state.streamQuality.fps : state.viewerQuality.fps;
    }

    const videoEl = document.getElementById('stage-video');
    if (!videoEl.srcObject) {
      if (isSelfStream && state.localScreenStream) {
        attachStreamToStage(state.localScreenStream, state.watchingStreamId);
      } else if (state.remoteStreams[state.watchingStreamId]?.screen?.getVideoTracks().some(t => t.readyState === 'live')) {
        attachStreamToStage(state.remoteStreams[state.watchingStreamId].screen, state.watchingStreamId);
      } else {
        document.getElementById('stage-waiting-overlay').classList.remove('hidden');
      }
    }
  } else {
    playerBox.classList.add('hidden');
  }

  const grid = document.getElementById('voice-participants-grid');
  const isCompact = !playerBox.classList.contains('hidden');
  grid.className = isCompact
    ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0'
    : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 flex-1';

  grid.innerHTML = occupants.map(occ => {
    const occKey = normUser(occ.username);
    const isMe = occKey === me;
    const isSpeaking = Boolean(state.speakingPeers[occKey]);
    const vol = getPeerVolume(occKey);
    const volIcon = vol === 0 ? '🔇' : (vol < 50 ? '🔉' : '🔊');
    return `
      <div data-speaking-card="${occKey}" class="relative bg-[#1e1f22] border-2 ${isSpeaking ? 'speaking-card' : 'border-[#2b2d31]'} rounded-xl flex flex-col items-center justify-center p-4 ${isCompact ? 'min-h-[124px]' : 'min-h-[195px]'} transition">
        ${isAdmin && !isMe ? `
          <button type="button" onclick="adminKickFromVoice('${occ.username}', event)" title="Desconectar da Sala (Admin)" class="absolute top-2.5 left-2.5 flex items-center gap-1 bg-[#2b2d31] hover:bg-[#f23f43] text-[#dbdee1] hover:text-white text-[10px] font-bold px-2 py-1 rounded shadow cursor-pointer transition">
            <span>👢 Expulsar</span>
          </button>
        ` : ''}
        ${occ.isStreaming ? `
          <button type="button" onclick="watchMemberStream('${occ.username}')" class="absolute top-2.5 right-2.5 flex items-center gap-1.5 bg-[#f23f43] hover:bg-[#da373c] text-white text-[10px] font-extrabold uppercase px-2 py-1 rounded shadow cursor-pointer">
            <span class="w-1.5 h-1.5 rounded-full bg-white live-dot"></span>
            <span>${state.watchingStreamId === occKey ? 'AO VIVO' : '▶ Assistir'}</span>
          </button>
        ` : ''}
        <div data-speaking-avatar="${occKey}" style="background:${occ.color || '#5865f2'}" class="${isCompact ? 'w-12 h-12 text-xl' : 'w-20 h-20 text-3xl'} rounded-full flex items-center justify-center text-white shadow-lg mb-2 transition-shadow ${isSpeaking ? 'speaking-ring' : ''}">
          ${escapeHtml(occ.emoji || '😎')}
        </div>
        <div class="flex items-center gap-1.5 bg-black/50 px-2.5 py-1 rounded-md">
          <span class="text-xs font-semibold text-white">${escapeHtml(occ.name)}${isMe ? ' (Você)' : ''}</span>
          ${occ.isMuted ? `<span class="text-xs text-[#f23f43]">🔇</span>` : ''}
        </div>
        ${!isMe ? `
          <div onclick="event.stopPropagation()" class="mt-2.5 flex items-center gap-2 bg-[#2b2d31]/90 border border-[#35373c] px-2.5 py-1 rounded-full w-full max-w-[180px]">
            <button type="button" onclick="togglePeerLocalMute('${occKey}', event)" title="Silenciar/Ativar áudio deste participante" data-peer-vol-icon="${occKey}" class="text-xs leading-none cursor-pointer hover:scale-110 transition">${volIcon}</button>
            <input type="range" min="0" max="100" value="${vol}" data-peer-vol-slider="${occKey}" oninput="setPeerVolume('${occKey}', this.value, event)" class="flex-1 h-1.5 accent-[#5865f2] cursor-pointer" />
            <span data-peer-vol-label="${occKey}" class="text-[10px] font-mono text-[#b5bac1] w-7 text-right">${vol}%</span>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  const screenBtn = document.getElementById('stage-btn-screen');
  const screenTxt = document.getElementById('stage-btn-screen-text');
  screenBtn.className = state.isSharingScreen
    ? 'flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#23a55a] hover:bg-[#1a8245] text-white text-xs font-semibold cursor-pointer transition'
    : 'flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#2b2d31] hover:bg-[#35373c] text-white text-xs font-semibold cursor-pointer transition';
  screenTxt.textContent = state.isSharingScreen ? 'Parar Transmissão' : 'Compartilhar Tela';

  document.getElementById('stage-btn-mute').className = `w-11 h-11 rounded-full ${state.isMuted ? 'bg-[#f23f43]' : 'bg-[#2b2d31] hover:bg-[#35373c]'} text-white flex items-center justify-center cursor-pointer transition`;
  document.getElementById('stage-btn-deafen').className = `w-11 h-11 rounded-full ${state.isDeafened ? 'bg-[#f23f43]' : 'bg-[#2b2d31] hover:bg-[#35373c]'} text-white flex items-center justify-center cursor-pointer transition`;
}

export function updateLiveJumpBanner() {
  const btn = document.getElementById('header-live-jump-btn');
  const lbl = document.getElementById('header-live-jump-label');
  const liveUser = Object.values(state.voiceStatesMap).find(v => v.serverId === state.activeServerId && v.isStreaming);
  if (liveUser) {
    btn.classList.remove('hidden');
    btn.classList.add('flex');
    lbl.textContent = `AO VIVO: ${liveUser.name}`;
  } else {
    btn.classList.add('hidden');
    btn.classList.remove('flex');
  }
}

export const selectServer = (id) => {
  state.activeServerId = id;
  const srv = state.serversMap[id];
  const firstText = srv?.channels?.find(c => c.type === 'text');
  if (firstText) state.activeChannelId = firstText.id;
  state.voiceViewMode = 'text';
  renderServers();
  renderChannels();
  renderMessages();
  renderVoiceStage();
  updateLiveJumpBanner();
};

export const selectTextChannel = (id) => {
  state.activeChannelId = id;
  state.voiceViewMode = 'text';
  window.closeMobileDrawers();
  renderChannels();
  renderMessages();
  renderVoiceStage();
};

export const handleSendMessage = async (e) => {
  e.preventDefault();
  if (!state.currentUser) return;
  const input = document.getElementById('message-input');
  const text = input.value.trim();
  if (!text && !state.pendingImageData) return;

  const payload = {
    channelId: state.activeChannelId,
    authorId: normUser(state.currentUser.username),
    authorName: state.currentUser.name,
    authorEmoji: state.currentUser.emoji,
    authorColor: state.currentUser.color,
    text,
    image: state.pendingImageData || null,
    replyTo: state.replyToMessage ? { authorName: state.replyToMessage.authorName, text: state.replyToMessage.text } : null,
    reactions: {},
    timestamp: Date.now()
  };

  input.value = '';
  window.clearPendingImage();
  window.cancelReply();

  if (state.isCloudReady) {
    await addDoc(colPath('messages'), payload);
  } else {
    state.messagesList.push({ id: 'local-' + Date.now(), ...payload });
    renderMessages();
  }
};

export const toggleReaction = async (msgId, emoji) => {
  if (!state.currentUser) return;
  const me = normUser(state.currentUser.username);
  const msg = state.messagesList.find(m => m.id === msgId);
  if (!msg) return;
  const reactions = { ...(msg.reactions || {}) };
  const list = [...(reactions[emoji] || [])];
  const idx = list.indexOf(me);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(me);
  reactions[emoji] = list;

  if (state.isCloudReady) {
    await updateDoc(docPath('messages', msgId), { reactions });
  } else {
    msg.reactions = reactions;
    renderMessages();
  }
};

export const deleteMessage = async (msgId, e) => {
  if (e) e.stopPropagation();
  if (!state.currentUser) return;

  const targetMsg = state.messagesList.find(m => m.id === msgId);
  if (!targetMsg) return;

  const isOwner = normUser(targetMsg.authorId) === normUser(state.currentUser.username);
  if (!isOwner && !isCurrentUserAdmin()) {
    showToast('Apenas o autor ou o Admin pode apagar esta mensagem.');
    return;
  }

  const previousMessages = [...state.messagesList];
  state.messagesList = state.messagesList.filter(m => m.id !== msgId);
  renderMessages();

  if (state.isCloudReady) {
    try {
      await deleteDoc(docPath('messages', msgId));
      showToast('🗑️ Mensagem apagada.');
    } catch (err) {
      console.error('Erro ao apagar mensagem no Firestore:', err);
      state.messagesList = previousMessages;
      renderMessages();
      showToast('❌ Erro de permissão no Firestore ao apagar mensagem.');
    }
  } else {
    showToast('🗑️ Mensagem apagada.');
  }
};

export const startReply = (msgId) => {
  const msg = state.messagesList.find(m => m.id === msgId);
  if (!msg) return;
  state.replyToMessage = msg;
  document.getElementById('reply-target-name').textContent = msg.authorName;
  document.getElementById('reply-banner').classList.remove('hidden');
  document.getElementById('message-input').focus();
};

export const cancelReply = () => {
  state.replyToMessage = null;
  document.getElementById('reply-banner').classList.add('hidden');
};

export const handleImageSelected = (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxW = 900;
      const scale = Math.min(1, maxW / img.width);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      state.pendingImageData = canvas.toDataURL('image/jpeg', 0.8);
      document.getElementById('image-preview-thumb').src = state.pendingImageData;
      document.getElementById('image-preview-name').textContent = file.name;
      document.getElementById('image-preview-bar').classList.remove('hidden');
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
  e.target.value = '';
};

export const clearPendingImage = () => {
  state.pendingImageData = null;
  document.getElementById('image-preview-bar').classList.add('hidden');
};

export const toggleEmojiPicker = () => {
  document.getElementById('emoji-picker-popover').classList.toggle('hidden');
};

export const insertEmoji = (emoji) => {
  const input = document.getElementById('message-input');
  input.value += emoji;
  input.focus();
  document.getElementById('emoji-picker-popover').classList.add('hidden');
};

export const openMobileLeft = () => {
  document.getElementById('servers-drawer').classList.remove('-translate-x-full');
  document.getElementById('channels-drawer').classList.remove('-translate-x-[320px]');
  document.getElementById('mobile-backdrop').classList.remove('hidden');
};

export const closeMobileDrawers = () => {
  document.getElementById('servers-drawer').classList.add('-translate-x-full');
  document.getElementById('channels-drawer').classList.add('-translate-x-[320px]');
  document.getElementById('members-drawer').classList.add('translate-x-full');
  document.getElementById('mobile-backdrop').classList.add('hidden');
};

export const toggleMembersDrawer = () => {
  const el = document.getElementById('members-drawer');
  if (window.innerWidth < 768) {
    el.classList.toggle('translate-x-full');
    document.getElementById('mobile-backdrop').classList.toggle('hidden');
  } else {
    state.membersDrawerOpen = !state.membersDrawerOpen;
    el.classList.toggle('hidden', !state.membersDrawerOpen);
  }
};
