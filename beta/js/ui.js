// =========================================================================
// INTERFACE PRINCIPAL, RENDERIZAÇÃO E AÇÕES DO CHAT
// =========================================================================
import { QUICK_EMOJIS } from './config.js';

const REACTION_EMOJIS = new Set(QUICK_EMOJIS);
import { state } from './state.js';
import { normUser, isCurrentUserAdmin, escapeHtml, formatMessageText, showToast, ic, avatarHtml, paintAvatarEl, applyTheme,
  isPrivateServer, canSeeServer, canManageServer, visibleServers, canAccessVoice, voiceAllowedRoles, roomPhotoSrc, jsStr, isSafeChatImage,
  isCinemaChannel, isCinemaServer, inCinemaChannel } from './utils.js';
import { colPath, docPath, updateDoc, deleteDoc, addDoc, arrayUnion, arrayRemove, FieldPath } from './firebase.js';
import { getPeerVolume } from './audio.js';
import { attachStreamToStage } from './webrtc.js';
import { getServerRoles, getMemberRole, safeRoleColor } from './members.js';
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
    <button type="button" onclick="insertEmoji(${jsStr(e)})" class="h-8 rounded-lg hover:bg-white/[0.07] cursor-pointer transition">${e}</button>
  `).join('');
}

export function renderMeBar() {
  if (!state.currentUser) return;
  const av = document.getElementById('me-avatar');
  paintAvatarEl(av, state.currentUser);
  if (state.currentUser.theme && document.body.dataset.theme !== state.currentUser.theme) applyTheme(state.currentUser.theme);
  document.getElementById('me-name').textContent = state.currentUser.name;
  document.getElementById('me-tag').textContent = `@${state.currentUser.username}`;

  const statusColors = { online: '#2ec98a', idle: '#ffb84a', dnd: '#ff5a6a', offline: '#6c7397' };
  document.getElementById('me-status-dot').style.backgroundColor = statusColors[state.currentUser.status] || '#2ec98a';

  const muteBtn = document.getElementById('btn-mute');
  const deafBtn = document.getElementById('btn-deafen');
  muteBtn.classList.toggle('is-off', state.isMuted);
  deafBtn.classList.toggle('is-off', state.isDeafened);
  muteBtn.title = state.isMuted ? 'Ligar microfone' : 'Silenciar microfone';
  deafBtn.title = state.isDeafened ? 'Ligar áudio' : 'Desligar áudio';
  muteBtn.querySelector('use')?.setAttribute('href', state.isMuted ? '#i-mic-off' : '#i-mic');
  deafBtn.querySelector('use')?.setAttribute('href', state.isDeafened ? '#i-headphones-off' : '#i-headphones');
}

// Ícone da sala: letras escolhidas pelo admin ou a inicial do nome (emojis antigos viram inicial)
function serverGlyph(srv) {
  const icon = String(srv.icon || '').trim();
  if (icon && !/\p{Extended_Pictographic}/u.test(icon)) return escapeHtml(icon);
  return escapeHtml((Array.from(String(srv.name || '?').trim())[0] || '?').toUpperCase());
}

const editChannelBtn = (chId, pos = 'right-2 top-1/2 -translate-y-1/2', label = 'Editar') => `
  <button type="button" onclick="openEditChannelModal(${jsStr(chId)}, event)" title="${label}" aria-label="${label}" class="absolute ${pos} w-7 h-7 rounded-full flex items-center justify-center text-[#8f96b8] hover:text-white bg-[var(--bg)]/70 hover:bg-white/[0.12] opacity-0 group-hover/ch:opacity-100 focus:opacity-100 transition cursor-pointer">${ic('pencil', 'w-3.5 h-3.5')}</button>`;

const sectionHeader = (title, type, createLabel, canCreate) => `
  <div class="flex items-center justify-between px-1 mb-2 min-h-[28px]">
    <span class="side-label">${title}</span>
    ${canCreate ? `<button type="button" onclick="openCreateChannelModal(${jsStr(type)})" title="${createLabel}" aria-label="${createLabel}" class="h-7 pl-2 pr-2.5 rounded-full inline-flex items-center gap-1 text-[11px] font-semibold text-[#8f96b8] hover:text-white hover:bg-white/[0.06] cursor-pointer transition">${ic('plus', 'w-3.5 h-3.5')}Criar</button>` : ''}
  </div>`;

const facepile = (people, size = 'w-7 h-7 text-[11px]', max = 4) => {
  if (!people.length) return '';
  const shown = people.slice(0, max).map(p => avatarHtml(p.username, p, size)).join('');
  const extra = people.length > max ? `<span class="${size} rounded-full bg-white/10 text-[#e6e8f5] font-semibold flex items-center justify-center">+${people.length - max}</span>` : '';
  return `<span class="facepile">${shown}${extra}</span>`;
};

// Avatares da roda que o admin pode arrastar para outra roda
const draggablePile = (people, max = 8) => {
  const shown = people.slice(0, max).map(p => {
    const u = normUser(p.username);
    const name = escapeHtml(state.usersMap[normUser(p.username)]?.name || p.name || p.username);
    return `<span draggable="true" title="Arraste ${name} para outra roda" ondragstart="voiceDragStart(event, ${jsStr(u)})" ondragend="voiceDragEnd()" onclick="event.stopPropagation()" class="drag-person">${avatarHtml(p.username, p, 'w-7 h-7 text-[11px]')}</span>`;
  }).join('');
  const extra = people.length > max ? `<span class="w-7 h-7 text-[11px] rounded-full bg-white/10 text-[#e6e8f5] font-semibold flex items-center justify-center">+${people.length - max}</span>` : '';
  return `<span class="facepile is-draggable">${shown}${extra}</span>`;
};

// Garante que a sala aberta é uma que esta pessoa pode ver
function ensureVisibleActiveServer() {
  if (canSeeServer(state.serversMap[state.activeServerId])) return;
  const next = visibleServers()[0];
  if (!next) return;
  state.activeServerId = next.id;
  state.activeChannelId = next.channels?.find(c => c.type === 'text')?.id || null;
  state.voiceViewMode = state.connectedVoiceChannelId ? state.voiceViewMode : 'text';
}

export function renderServers() {
  ensureVisibleActiveServer();
  const container = document.getElementById('server-list');
  const list = visibleServers().sort((a, b) => Number(isPrivateServer(a)) - Number(isPrivateServer(b)));
  container.innerHTML = list.map(srv => {
    const active = srv.id === state.activeServerId;
    const hasLive = Object.values(state.voiceStatesMap).some(v => v.serverId === srv.id && v.isStreaming && canAccessVoice(srv, srv.channels?.find(c => c.id === v.channelId)));
    const photo = roomPhotoSrc(srv);
    return `
      <button type="button" onclick="selectServer(${jsStr(srv.id)})" title="${escapeHtml(srv.name)}${isPrivateServer(srv) ? ' (privada)' : ''}" aria-pressed="${active}" class="room-chip ${active ? 'is-active' : ''}">
        <span class="mini overflow-hidden">${photo ? `<img src="${photo}" alt="" class="w-full h-full object-cover" />` : serverGlyph(srv)}</span>
        <span class="truncate max-w-[130px]">${escapeHtml(srv.name)}</span>
        ${isCinemaServer(srv) ? `<span title="Sala de cinema" class="text-[#ffb84a] shrink-0">${ic('film', 'w-3 h-3')}</span>` : ''}
        ${isPrivateServer(srv) ? `<span title="Sala privada" class="text-[#8f96b8] shrink-0">${ic('lock', 'w-3 h-3')}</span>` : ''}
        ${hasLive ? '<span title="Transmissão ao vivo" class="w-2 h-2 rounded-full bg-[#ff5a6a] live-dot shrink-0"></span>' : ''}
      </button>
    `;
  }).join('');
}

export function renderChannels() {
  ensureVisibleActiveServer();
  const srv = state.serversMap[state.activeServerId];
  if (!srv || !canSeeServer(srv)) return;
  const priv = isPrivateServer(srv);
  const canManage = canManageServer(srv);
  document.getElementById('current-server-name').textContent = srv.name;
  const kind = document.getElementById('current-server-kind');
  if (kind) kind.innerHTML = isCinemaServer(srv) ? `${ic('film', 'w-3 h-3')}Sala de cinema${priv ? ' privada' : ''}` : (priv ? `${ic('lock', 'w-3 h-3')}Sala privada` : 'Sala');
  const mono = document.getElementById('current-server-mono');
  if (mono) {
    const photo = roomPhotoSrc(srv);
    mono.innerHTML = photo ? `<img src="${photo}" alt="" class="w-full h-full object-cover" />` : serverGlyph(srv);
    mono.classList.toggle('has-photo', Boolean(photo));
  }
  const channels = srv.channels || [];
  const textChannels = channels.filter(c => c.type === 'text');
  const voiceChannels = channels.filter(c => c.type === 'voice' && canAccessVoice(srv, c));

  const activeText = textChannels.find(c => c.id === state.activeChannelId) || textChannels[0];
  if (activeText) {
    state.activeChannelId = activeText.id;
    document.getElementById('active-channel-title').textContent = activeText.name;
    document.getElementById('active-channel-topic').textContent = activeText.topic || 'Conversa da galera';
    document.getElementById('message-input').placeholder = `Escreva em ${activeText.name}`;
  }

  const editBtn = document.getElementById('server-settings-btn');
  if (editBtn) editBtn.title = canManage ? 'Configurações da sala' : (priv ? 'Sala privada' : 'Convidar amigos');
  const connectedCh = channels.find(c => c.id === state.connectedVoiceChannelId);
  if (connectedCh) document.getElementById('voice-channel-label').textContent = `${connectedCh.name} · ${srv.name}`;

  const isAdmin = isCurrentUserAdmin();
  const listEl = document.getElementById('channel-list');
  listEl.innerHTML = `
    <section>
      ${sectionHeader('Conversas', 'text', 'Criar conversa', canManage)}
      <div class="space-y-1">
        ${textChannels.map(ch => {
          const isSelected = state.voiceViewMode === 'text' && ch.id === state.activeChannelId;
          return `
            <div class="group/ch relative">
              <button type="button" onclick="selectTextChannel(${jsStr(ch.id)})" class="convo ${isSelected ? 'is-active' : ''} ${canManage ? 'pr-10' : ''}">
                ${ch.kind === 'music' ? ic('music', 'w-3.5 h-3.5 shrink-0 opacity-70') : '<span class="dot"></span>'}
                <span class="truncate">${escapeHtml(ch.name)}</span>
              </button>
              ${canManage ? editChannelBtn(ch.id) : ''}
            </div>
          `;
        }).join('') || '<p class="px-1 text-xs text-[#6c7397]">Nenhuma conversa ainda.</p>'}
      </div>
    </section>

    <section>
      ${sectionHeader('Rodas de voz', 'voice', 'Criar roda de voz', canManage)}
      <div class="space-y-2">
        ${voiceChannels.map(vc => {
          const isConnectedHere = state.connectedVoiceChannelId === vc.id;
          const restricted = voiceAllowedRoles(vc).length > 0;
          const occupants = Object.values(state.voiceStatesMap).filter(v => v.channelId === vc.id);
          const streamer = occupants.find(o => o.isStreaming);
          const anySpeaking = occupants.some(o => state.speakingPeers[normUser(o.username)]);
          let status;
          if (isConnectedHere) status = `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2ec98a]"><span class="eq"><i></i><i></i><i></i><i></i></span>Você está aqui</span>`;
          else if (streamer) status = `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#ff5a6a]"><span class="w-1.5 h-1.5 rounded-full bg-[#ff5a6a] live-dot"></span>${isCinemaChannel(vc) ? 'Filme passando' : 'Ao vivo'}</span>`;
          else if (occupants.length) status = `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold ${anySpeaking ? 'text-[#2ec98a]' : 'text-[#8f96b8]'}">${anySpeaking ? '<span class="eq"><i></i><i></i><i></i><i></i></span>' : ''}${occupants.length} na roda</span>`;
          else status = '<span class="text-[11px] font-medium text-[#6c7397]">Vazia</span>';
          return `
            <div class="group/ch relative">
              <div role="button" tabindex="0" ${isAdmin ? `ondragover="voiceDragOver(event, ${jsStr(vc.id)})" ondragleave="voiceDragLeave(event)" ondrop="voiceDrop(event, ${jsStr(vc.id)})"` : ''} onclick="joinVoiceChannel(${jsStr(vc.id)})" onkeydown="if(event.key==='Enter')joinVoiceChannel(${jsStr(vc.id)})" class="roda ${isConnectedHere ? 'is-here' : ''} ${streamer && !isConnectedHere ? 'is-live' : ''}">
                <div class="flex items-center justify-between gap-2">
                  <span class="min-w-0 inline-flex items-center gap-1.5">
                    ${isCinemaChannel(vc) ? `<span title="Telão de cinema" class="text-[#ffb84a] shrink-0">${ic('film', 'w-4 h-4')}</span>` : ''}
                    ${restricted ? `<span title="Só para alguns cargos" class="text-[#ffb84a] shrink-0">${ic('lock', 'w-3.5 h-3.5')}</span>` : ''}
                    <span class="font-semibold text-[14.5px] text-white truncate">${escapeHtml(vc.name)}</span>
                  </span>
                  ${status}
                </div>
                <div class="mt-2.5 flex items-center justify-between gap-2 min-h-[28px] ${canManage ? 'pr-8' : ''}">
                  ${occupants.length ? (isAdmin ? draggablePile(occupants) : facepile(occupants)) : `<span class="text-xs text-[#6c7397]">${isConnectedHere ? '' : 'Toque para entrar'}</span>`}
                  ${streamer ? `<button type="button" onclick="event.stopPropagation(); watchMemberStream(${jsStr(streamer.username)})" class="h-7 px-2.5 rounded-full bg-[#ff5a6a] hover:bg-[#ec4757] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition">${ic('play', 'w-3 h-3')}Assistir</button>` : ''}
                </div>
                ${isCinemaChannel(vc) && !streamer && !isConnectedHere ? '<p class="mt-1.5 text-[11px] text-[#8f96b8]">Telão: um transmite, todos controlam</p>' : ''}
              </div>
              ${canManage ? editChannelBtn(vc.id, 'right-2.5 bottom-2.5', 'Configurar roda') : ''}
            </div>
          `;
        }).join('') || '<p class="px-1 text-xs text-[#6c7397]">Nenhuma roda de voz ainda.</p>'}
      </div>
    </section>
  `;
}

const dayLabel = (ts) => {
  const d = new Date(ts || Date.now());
  const today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Hoje';
  if (d.toDateString() === yesterday.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
};

export function renderMessages() {
  const container = document.getElementById('messages-container');
  const query = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
  const filtered = state.messagesList.filter(m => m.channelId === state.activeChannelId && (!query || (m.text || '').toLowerCase().includes(query) || (m.authorName || '').toLowerCase().includes(query)));

  const wasNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="h-full flex flex-col items-center justify-center py-12 text-center">
        <div class="w-16 h-16 mb-4 rounded-[22px] bg-gradient-to-br from-[#6f7dff] to-[#b4b0ff] text-white flex items-center justify-center shadow-lg">${ic('message', 'w-7 h-7')}</div>
        <h3 class="text-2xl font-extrabold text-white">${query ? 'Nada encontrado' : 'Começa a conversa'}</h3>
        <p class="text-sm text-[#8f96b8] mt-1.5 max-w-xs">${query ? 'Tente outra palavra na busca.' : 'Ninguém escreveu aqui ainda. Manda o primeiro oi.'}</p>
      </div>
    `;
    return;
  }

  const isAdmin = isCurrentUserAdmin();
  const me = state.currentUser ? normUser(state.currentUser.username) : '';

  container.innerHTML = filtered.map((msg, idx) => {
    const prev = filtered[idx - 1];
    const newDay = !prev || new Date(prev.timestamp || 0).toDateString() !== new Date(msg.timestamp || 0).toDateString();
    const grouped = !newDay && prev && prev.authorId === msg.authorId && (msg.timestamp - prev.timestamp) < 300000 && !msg.replyTo;
    const timeStr = new Date(msg.timestamp || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const mine = normUser(msg.authorId) === me;
    const canDelete = Boolean(state.currentUser && (mine || isAdmin));
    const reactions = msg.reactions || {};
    // Só emojis da lista do app: a chave vem do banco e não pode virar HTML
    const reactionEntries = Object.entries(reactions).filter(([emoji, users]) => REACTION_EMOJIS.has(emoji) && Array.isArray(users) && users.length);
    const image = isSafeChatImage(msg.image) ? msg.image : '';

    const actions = `
      <div class="msg-actions flex items-center gap-0.5 bg-[var(--bg)]/90 border border-white/[0.08] rounded-full p-0.5 shadow-lg shrink-0">
        <button type="button" onclick="toggleReaction(${jsStr(msg.id)}, '👍')" title="Curtir" class="w-7 h-7 rounded-full hover:bg-white/[0.08] text-[13px] cursor-pointer">👍</button>
        <button type="button" onclick="toggleReaction(${jsStr(msg.id)}, '😂')" title="Rir" class="w-7 h-7 rounded-full hover:bg-white/[0.08] text-[13px] cursor-pointer">😂</button>
        <button type="button" onclick="toggleReaction(${jsStr(msg.id)}, '🔥')" title="Fogo" class="w-7 h-7 rounded-full hover:bg-white/[0.08] text-[13px] cursor-pointer">🔥</button>
        <button type="button" onclick="startReply(${jsStr(msg.id)})" title="Responder" aria-label="Responder" class="w-7 h-7 rounded-full flex items-center justify-center hover:bg-white/[0.08] text-[#b6bbd6] hover:text-white cursor-pointer">${ic('reply', 'w-3.5 h-3.5')}</button>
        ${canDelete ? `<button type="button" onclick="deleteMessage(${jsStr(msg.id)}, event)" title="Apagar mensagem" aria-label="Apagar mensagem" class="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[#ff5a6a]/15 text-[#ff5a6a] cursor-pointer">${ic('trash', 'w-3.5 h-3.5')}</button>` : ''}
      </div>`;

    const body = `
      ${msg.text || msg.replyTo ? `
        <div class="bubble selectable">
          ${msg.replyTo ? `
            <div class="mb-1.5 pl-2.5 border-l-2 ${mine ? 'border-white/50' : 'border-[#6f7dff]'} text-[13px] leading-snug opacity-90">
              <strong class="font-semibold">${escapeHtml(msg.replyTo.authorName)}</strong>
              <span class="block truncate max-w-[260px] opacity-80">${escapeHtml(msg.replyTo.text || 'Imagem')}</span>
            </div>
          ` : ''}
          ${msg.text ? formatMessageText(msg.text) : ''}
        </div>
      ` : ''}
      ${image ? `<img src="${image}" alt="Imagem enviada" onclick="openImageLightbox(this.src)" class="${msg.text ? 'mt-1' : ''} max-h-72 max-w-full rounded-[20px] cursor-zoom-in" />` : ''}
    `;

    return `
      ${newDay ? `<div class="flex justify-center my-5"><span class="day-chip">${dayLabel(msg.timestamp)}</span></div>` : ''}
      <div class="msg-row ${mine ? 'msg-me justify-end' : 'msg-other justify-start'} ${grouped ? 'is-grouped mt-1' : 'mt-4'} flex gap-2.5">
        ${!mine ? (grouped ? '<div class="w-8 shrink-0"></div>' : `<div class="pt-6 shrink-0">${avatarHtml(msg.authorId, { name: msg.authorName, color: msg.authorColor }, 'w-8 h-8 text-sm')}</div>`) : ''}
        <div class="min-w-0 max-w-[82%] sm:max-w-[72%] flex flex-col ${mine ? 'items-end' : 'items-start'}">
          ${!grouped ? `
            <div class="flex items-baseline gap-2 mb-1 px-1.5 ${mine ? 'flex-row-reverse' : ''}">
              <span class="text-[13px] font-semibold ${mine ? 'text-[#a9b2ff]' : 'text-white'}">${mine ? 'Você' : escapeHtml(msg.authorName)}</span>
              <span class="text-[11px] font-mono text-[#6c7397]">${timeStr}</span>
            </div>
          ` : ''}
          <div class="flex items-center gap-1.5 max-w-full ${mine ? 'flex-row-reverse' : ''}">
            <div class="min-w-0 flex flex-col ${mine ? 'items-end' : 'items-start'}">${body}</div>
            ${actions}
          </div>
          ${reactionEntries.length ? `
            <div class="flex flex-wrap gap-1 mt-1 ${mine ? 'justify-end' : ''}">
              ${reactionEntries.map(([emoji, users]) => {
                const mineR = state.currentUser && users.includes(me);
                return `
                  <button type="button" onclick="toggleReaction(${jsStr(msg.id)}, ${jsStr(emoji)})" class="flex items-center gap-1 h-7 px-2 rounded-full text-xs border cursor-pointer transition ${mineR ? 'bg-[#6f7dff]/20 border-[#6f7dff]/60 text-white' : 'bg-white/[0.04] border-white/[0.08] hover:border-white/20 text-[#b6bbd6]'}">
                    <span>${escapeHtml(emoji)}</span>
                    <span class="font-mono text-[11px]">${users.length}</span>
                  </button>
                `;
              }).join('')}
            </div>
          ` : ''}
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

  // Resumo na barra superior
  const pile = document.getElementById('people-facepile');
  if (pile) pile.innerHTML = online.slice(0, 3).map(u => avatarHtml(u.username, u, 'w-7 h-7 text-[11px]')).join('');
  const count = document.getElementById('people-count');
  if (count) count.textContent = online.length;

  const statusColors = { online: '#2ec98a', idle: '#ffb84a', dnd: '#ff5a6a', offline: '#6c7397' };
  const statusText = { online: 'Online', idle: 'Ausente', dnd: 'Não perturbe', offline: 'Offline' };

  const roles = getServerRoles();
  const statusRank = (u) => (u.status === 'offline' ? 1 : 0);
  const byStatus = (a, b) => statusRank(a) - statusRank(b) || String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');

  const memberRow = (u) => {
    const uKey = normUser(u.username);
    const vState = state.voiceStatesMap[uKey];
    const isSpeaking = Boolean(state.speakingPeers[uKey]);
    const line = vState
      ? (vState.isStreaming ? '<span class="text-[#ff5a6a]">Transmitindo tela</span>' : '<span class="text-[#2ec98a]">Numa roda de voz</span>')
      : `<span class="text-[#6c7397]">${statusText[u.status] || '@' + escapeHtml(u.username)}</span>`;
    return `
      <div onclick="${vState?.isStreaming ? `watchMemberStream(${jsStr(uKey)})` : ''}"
        class="group/m flex items-center justify-between gap-2 pl-2.5 pr-1.5 py-2 rounded-2xl hover:bg-white/[0.05] ${u.status === 'offline' ? 'opacity-50 hover:opacity-100' : ''} ${vState?.isStreaming ? 'cursor-pointer' : ''}">
        <div class="flex items-center gap-3 min-w-0">
          <div class="relative shrink-0">
            ${avatarHtml(uKey, u, `w-10 h-10 text-base ${isSpeaking ? 'speaking-ring' : ''}`, `data-speaking-avatar="${escapeHtml(uKey)}"`)}
            <span style="background:${statusColors[u.status] || '#2ec98a'}" class="absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-[var(--bg)]"></span>
          </div>
          <div class="min-w-0 leading-tight">
            <div class="flex items-center gap-1">
              <span class="text-[14.5px] font-semibold text-white truncate">${escapeHtml(u.name)}${uKey === me ? ' <span class="text-[#6c7397] font-normal">(você)</span>' : ''}</span>
              ${u.isAdmin ? `<span title="Admin" class="text-[#a9b2ff]">${ic('shield', 'w-3.5 h-3.5')}</span>` : ''}
            </div>
            <p class="text-xs truncate mt-0.5">${line}</p>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          ${vState?.isStreaming ? '<span class="w-2 h-2 rounded-full bg-[#ff5a6a] live-dot"></span>' : ''}
          <button type="button" onclick="openMemberMenu(${jsStr(uKey)}, event)" title="Opções de ${escapeHtml(u.name)}" aria-label="Opções de ${escapeHtml(u.name)}" aria-haspopup="menu" class="more-btn">${ic('more', 'w-[18px] h-[18px]')}</button>
        </div>
      </div>
    `;
  };

  const renderGroup = (title, list, color = '') => {
    if (list.length === 0) return '';
    return `
      <div class="mb-5">
        <h4 class="px-2 mb-2 side-label flex items-center gap-2" ${color ? `style="color:${color}"` : ''}>${color ? `<span class="role-dot" style="--role:${color}"></span>` : ''}<span class="truncate">${title}</span> <span class="font-mono text-[#6c7397]">${list.length}</span></h4>
        <div class="space-y-1">${list.sort(byStatus).map(memberRow).join('')}</div>
      </div>
    `;
  };

  const roleOf = (u) => getMemberRole(u.username);
  const unassigned = allUsers.filter(u => !roleOf(u));

  container.innerHTML = `
    <div class="flex items-center justify-between gap-2 px-2 mb-5">
      <div>
        <h3 class="text-2xl font-extrabold text-white leading-none">Pessoas</h3>
        <p class="text-xs text-[#8f96b8] mt-1">${online.length} online de ${allUsers.length}</p>
      </div>
      <div class="flex items-center gap-1">
        ${isAdmin ? `<button type="button" onclick="openRolesModal()" title="Criar e apagar cargos" class="h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-semibold text-[#b6bbd6] hover:text-white bg-white/[0.05] hover:bg-white/[0.1] cursor-pointer transition">${ic('tag', 'w-3.5 h-3.5')}Cargos</button>` : ''}
        <button type="button" onclick="closeMobileDrawers()" aria-label="Fechar" class="icon-btn !rounded-full">${ic('x', 'w-5 h-5')}</button>
      </div>
    </div>
    ${roles.map(r => renderGroup(escapeHtml(r.name), allUsers.filter(u => roleOf(u)?.id === r.id), safeRoleColor(r.color))).join('')}
    ${renderGroup(roles.length ? 'Online, sem cargo' : 'Online agora', unassigned.filter(u => u.status !== 'offline'))}
    ${renderGroup('Offline', unassigned.filter(u => u.status === 'offline'))}
  `;
}

export function renderVoiceStage() {
  window.syncMusicSubscription?.();
  window.syncCinemaSubscription?.();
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
  const cinema = isCinemaChannel(ch);
  const kindEl = document.getElementById('voice-stage-kind');
  if (kindEl) kindEl.textContent = cinema ? 'Telão de cinema' : 'Roda de voz';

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
    document.getElementById('stage-streamer-badge').textContent = cinema
      ? (isSelfStream ? 'Você está projetando no telão' : `Telão · projetando: ${streamer.name}`)
      : (isSelfStream ? 'Você está transmitindo sua tela' : `Tela de ${streamer.name}`);
    document.getElementById('stage-stop-watch-btn').textContent = isSelfStream ? (cinema ? 'Desligar telão' : 'Encerrar Live') : 'Parar de assistir';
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
  grid.className = `circle-stage ${isCompact ? 'is-compact' : ''}`;

  grid.innerHTML = occupants.map(occ => {
    const occKey = normUser(occ.username);
    const isMe = occKey === me;
    const isSpeaking = Boolean(state.speakingPeers[occKey]);
    const silencedByMe = !isMe && getPeerVolume(occKey) === 0;
    const role = getMemberRole(occKey);
    const size = isCompact ? 'w-14 h-14 text-xl' : 'w-24 h-24 text-4xl';
    return `
      <div data-speaking-card="${escapeHtml(occKey)}" class="seat ${isSpeaking ? 'speaking-card' : ''}">
        <div class="relative">
          ${avatarHtml(occKey, occ, `${size} seat-ring ${isSpeaking ? 'speaking-ring' : ''}`, `data-speaking-avatar="${escapeHtml(occKey)}"`)}
          ${occ.isMuted ? `<span title="Microfone desligado" class="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#ff5a6a] text-white flex items-center justify-center border-[3px] border-[var(--bg)]">${ic('mic-off', 'w-3.5 h-3.5')}</span>` : ''}
          ${silencedByMe ? `<span title="Você silenciou esta pessoa" class="absolute bottom-0 left-0 w-7 h-7 rounded-full bg-[#2a3156] text-[#b6bbd6] flex items-center justify-center border-[3px] border-[var(--bg)]">${ic('volume-off', 'w-3.5 h-3.5')}</span>` : ''}
        </div>
        <div class="flex items-center justify-center gap-0.5 max-w-full pl-2">
          <span class="seat-name text-sm font-semibold text-white truncate">${escapeHtml(occ.name)}${isMe ? ' <span class="text-[#6c7397] font-normal">(você)</span>' : ''}</span>
          <button type="button" onclick="openMemberMenu(${jsStr(occKey)}, event)" title="Opções de ${escapeHtml(occ.name)}" aria-label="Opções de ${escapeHtml(occ.name)}" aria-haspopup="menu" class="more-btn !w-7 !h-7">${ic('more', 'w-4 h-4')}</button>
        </div>
        ${role ? `<span class="-mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold" style="color:${safeRoleColor(role.color)}"><span class="role-dot" style="--role:${safeRoleColor(role.color)}"></span>${escapeHtml(role.name)}</span>` : ''}
        ${occ.isStreaming ? `
          <button type="button" onclick="watchMemberStream(${jsStr(occKey)})" class="flex items-center gap-1.5 bg-[#ff5a6a] hover:bg-[#ec4757] text-white text-[11px] font-semibold h-7 px-3 rounded-full cursor-pointer transition">
            ${state.watchingStreamId === occKey ? '<span class="w-1.5 h-1.5 rounded-full bg-white live-dot"></span><span>Assistindo</span>' : `${ic('play', 'w-3 h-3')}<span>Assistir</span>`}
          </button>
        ` : ''}
      </div>
    `;
  }).join('') || '<p class="text-sm text-[#8f96b8]">Ninguém na roda ainda.</p>';

  const screenBtn = document.getElementById('stage-btn-screen');
  const screenTxt = document.getElementById('stage-btn-screen-text');
  screenBtn.classList.toggle('is-on', Boolean(state.isSharingScreen));
  screenTxt.textContent = state.isSharingScreen ? (cinema ? 'Desligar telão' : 'Parar transmissão') : (cinema ? 'Projetar filme' : 'Compartilhar tela');
  renderMeBar();
}

export function updateLiveJumpBanner() {
  const btn = document.getElementById('header-live-jump-btn');
  const lbl = document.getElementById('header-live-jump-label');
  const srv = state.serversMap[state.activeServerId];
  const liveUser = canSeeServer(srv) && Object.values(state.voiceStatesMap).find(v => v.serverId === state.activeServerId && v.isStreaming && canAccessVoice(srv, srv.channels?.find(c => c.id === v.channelId)));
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
  const srv = state.serversMap[id];
  if (!canSeeServer(srv)) return;
  state.activeServerId = id;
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

  // No canal de pedidos, os links entram na fila da roda de voz em que a pessoa está
  const activeCh = state.serversMap[state.activeServerId]?.channels?.find(c => c.id === payload.channelId);
  if (activeCh?.kind === 'music' && text) window.addMusicFromText(text);
};

export const toggleReaction = async (msgId, emoji) => {
  if (!state.currentUser || !REACTION_EMOJIS.has(emoji)) return;
  const me = normUser(state.currentUser.username);
  const msg = state.messagesList.find(m => m.id === msgId);
  if (!msg) return;
  const current = Array.isArray(msg.reactions?.[emoji]) ? msg.reactions[emoji] : [];
  const removing = current.includes(me);

  if (state.isCloudReady) {
    // Mexe só na lista deste emoji, sem regravar o mapa inteiro
    await updateDoc(docPath('messages', msgId), new FieldPath('reactions', emoji), removing ? arrayRemove(me) : arrayUnion(me));
  } else {
    msg.reactions = { ...(msg.reactions || {}), [emoji]: removing ? current.filter(u => u !== me) : [...current, me] };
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
      showToast('Mensagem apagada.');
    } catch (err) {
      console.error('Erro ao apagar mensagem no Firestore:', err);
      state.messagesList = previousMessages;
      renderMessages();
      showToast('Erro de permissão no Firestore ao apagar mensagem.');
    }
  } else {
    showToast('Mensagem apagada.');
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

const PEOPLE_HIDDEN = 'translate-x-[calc(100%+24px)]';

export const openMobileLeft = () => {
  document.getElementById('channels-drawer').classList.remove('-translate-x-[320px]');
  document.getElementById('mobile-backdrop').classList.remove('hidden');
};

export const closeMobileDrawers = () => {
  document.getElementById('channels-drawer').classList.add('-translate-x-[320px]');
  document.getElementById('members-drawer').classList.add(PEOPLE_HIDDEN);
  document.getElementById('mobile-backdrop').classList.add('hidden');
  state.membersDrawerOpen = false;
};

export const toggleMembersDrawer = () => {
  const el = document.getElementById('members-drawer');
  const willOpen = el.classList.contains(PEOPLE_HIDDEN);
  if (!willOpen) { closeMobileDrawers(); return; }
  closeMobileDrawers();
  el.classList.remove(PEOPLE_HIDDEN);
  document.getElementById('mobile-backdrop').classList.remove('hidden');
  state.membersDrawerOpen = true;
};
