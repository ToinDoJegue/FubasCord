// =========================================================================
// SALAS: criar, configurar (foto/GIF, nome, convidados), apagar
// e configurar quem entra em cada roda de voz
// =========================================================================
import { state } from './state.js';
import {
  normUser, isCurrentUserAdmin, escapeHtml, jsStr, showToast, ic, avatarHtml, imageFileToAvatarDataUrl,
  isPrivateServer, canManageServer, visibleServers, voiceAllowedRoles, roomPhotoSrc, CINEMA_KIND, isCinemaChannel
} from './utils.js';
import { docPath, setDoc, updateDoc, deleteDoc } from './firebase.js';
import { renderServers, renderChannels, renderMessages, renderVoiceStage, renderMembers, updateLiveJumpBanner } from './ui.js';
import { openModal } from './modals.js';
import { getServerRoles, safeRoleColor } from './members.js';

const MAX_GIF_BYTES = 3 * 1024 * 1024;
// O Firestore aceita no máximo 1 MB por documento: fotos grandes vão em pedaços na coleção roomPhotos
const INLINE_PHOTO_MAX_CHARS = 600 * 1024;
const PHOTO_CHUNK_CHARS = 700 * 1024;

const photoChunkId = (photoId, i) => `${photoId}_${i}`;

async function uploadPhotoChunks(srvId, dataUrl) {
  const photoId = `rp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const chunks = [];
  for (let i = 0; i < dataUrl.length; i += PHOTO_CHUNK_CHARS) chunks.push(dataUrl.slice(i, i + PHOTO_CHUNK_CHARS));
  if (state.isCloudReady) {
    await Promise.all(chunks.map((data, i) => setDoc(docPath('roomPhotos', photoChunkId(photoId, i)), { photoId, serverId: srvId, idx: i, total: chunks.length, data })));
  }
  state.roomPhotoCache[photoId] = dataUrl;
  return { photoId, photoChunks: chunks.length };
}

function deletePhotoChunks(srv) {
  if (!state.isCloudReady || !srv?.photoId || !(srv.photoChunks > 0)) return;
  for (let i = 0; i < srv.photoChunks; i++) deleteDoc(docPath('roomPhotos', photoChunkId(srv.photoId, i))).catch(() => {});
}
const me = () => normUser(state.currentUser?.username);
const activeServer = () => state.serversMap[state.activeServerId];
const firstLetter = (name) => (Array.from(String(name || '?').trim())[0] || '?').toUpperCase();
const normalizeTextChannelName = (name) => name.trim().toLowerCase().replace(/\s+/g, '-').slice(0, 25);
const closeBtn = `<button type="button" onclick="closeModal()" aria-label="Fechar" class="icon-btn">${ic('x', 'w-5 h-5')}</button>`;

export const roomCreationOpen = () => state.securityConfig.roomCreationOpen !== false;
const ownedPrivateRoom = () => Object.values(state.serversMap).find(s => isPrivateServer(s) && normUser(s.ownerId) === me());

function rerenderRooms() {
  renderServers();
  renderChannels();
  renderMessages();
  renderVoiceStage();
  renderMembers();
  updateLiveJumpBanner();
}

async function saveServerPatch(srv, patch) {
  if (state.isCloudReady) await updateDoc(docPath('servers', srv.id), patch);
  Object.assign(srv, patch);
  rerenderRooms();
}

// Monograma ou foto da sala, no tamanho pedido
export function roomBadgeHtml(srv, cls = 'w-12 h-12 text-xl rounded-2xl', photo = roomPhotoSrc(srv)) {
  if (photo) return `<span class="${cls} shrink-0 overflow-hidden bg-black/30 block"><img src="${photo}" alt="" class="w-full h-full object-cover" /></span>`;
  const icon = String(srv?.icon || '').trim();
  const glyph = icon && !/\p{Extended_Pictographic}/u.test(icon) ? icon : firstLetter(srv?.name);
  return `<span class="${cls} shrink-0 grid place-items-center font-display font-extrabold text-white bg-gradient-to-br from-[#6f7dff] to-[#b4b0ff]">${escapeHtml(glyph)}</span>`;
}

// ------------------------------------------------------------------ criar sala
export const openCreateServerModal = () => {
  const isAdmin = isCurrentUserAdmin();
  const owned = ownedPrivateRoom();
  const locked = !roomCreationOpen();

  if (!isAdmin && (locked || owned)) {
    openModal(`
      <div class="p-6 space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div class="w-12 h-12 rounded-2xl bg-white/[0.06] text-[#b6bbd6] grid place-items-center">${ic('lock', 'w-6 h-6')}</div>
          ${closeBtn}
        </div>
        <div>
          <h3 class="text-lg font-bold text-white">${locked ? 'Criação de salas pausada' : 'Você já tem uma sala privada'}</h3>
          <p class="text-sm text-[#b6bbd6] mt-1.5">${locked
            ? 'Um admin bloqueou a criação de novas salas por enquanto. Fale com um admin se precisar de uma.'
            : `Cada pessoa pode ter uma sala privada. A sua é <strong class="text-white">${escapeHtml(owned.name)}</strong>. Para criar outra, apague essa nas configurações dela.`}</p>
        </div>
        <div class="flex justify-end gap-2">
          ${owned && !locked ? `<button type="button" onclick="closeModal(); selectServer(${jsStr(owned.id)})" class="btn btn-soft h-10 px-4 text-sm">Abrir minha sala</button>` : ''}
          <button type="button" onclick="closeModal()" class="btn btn-primary h-10 px-4 text-sm">Entendi</button>
        </div>
      </div>
    `);
    return;
  }

  openModal(`
    <form onsubmit="handleCreateServer(event)" class="p-6 space-y-5">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold text-white">Nova sala</h3>
          <p class="text-xs text-[#8f96b8] mt-1">${isAdmin ? 'Escolha se todo mundo vê ou só quem você convidar.' : 'Sua sala privada: só aparece para quem você convidar. Cada pessoa pode ter uma.'}</p>
        </div>
        ${closeBtn}
      </div>

      <div class="flex gap-3">
        <div class="w-20">
          <label class="label" for="new-srv-icon">Letras</label>
          <input id="new-srv-icon" type="text" maxlength="2" placeholder="F" class="field text-center text-xl font-display font-bold" />
        </div>
        <div class="flex-1">
          <label class="label" for="new-srv-name">Nome da sala</label>
          <input id="new-srv-name" type="text" required maxlength="30" placeholder="Ex: Squad Ranked" class="field" />
        </div>
      </div>

      <fieldset class="grid grid-cols-2 gap-2">
        <legend class="label">Tipo de sala</legend>
        <label class="room-option"><input type="radio" name="new-srv-kind" value="normal" checked class="sr-only peer" />
          <span class="peer-checked:border-[#6f7dff] peer-checked:bg-[#6f7dff]/15">${ic('message', 'w-4 h-4')}<strong>Normal</strong><small>Conversa e rodas de voz</small></span></label>
        <label class="room-option"><input type="radio" name="new-srv-kind" value="cinema" class="sr-only peer" />
          <span class="peer-checked:border-[#ffb84a] peer-checked:bg-[#ffb84a]/15">${ic('film', 'w-4 h-4')}<strong>Cinema</strong><small>Telão: um transmite, todos controlam o filme</small></span></label>
      </fieldset>

      ${isAdmin ? `
        <fieldset class="grid grid-cols-2 gap-2">
          <legend class="label">Quem vê</legend>
          <label class="room-option"><input type="radio" name="new-srv-vis" value="public" checked class="sr-only peer" />
            <span class="peer-checked:border-[#6f7dff] peer-checked:bg-[#6f7dff]/15">${ic('globe', 'w-4 h-4')}<strong>Para todos</strong><small>Aparece para todo o grupo</small></span></label>
          <label class="room-option"><input type="radio" name="new-srv-vis" value="private" class="sr-only peer" />
            <span class="peer-checked:border-[#6f7dff] peer-checked:bg-[#6f7dff]/15">${ic('lock', 'w-4 h-4')}<strong>Privada</strong><small>Só quem você convidar</small></span></label>
        </fieldset>
        <div class="flex items-center justify-between gap-3 bg-black/20 border border-white/[0.06] rounded-2xl px-4 py-3">
          <div class="min-w-0">
            <p class="text-sm font-semibold text-white">Membros criando salas privadas</p>
            <p class="text-xs text-[#8f96b8]">${roomCreationOpen() ? 'Liberado: cada pessoa pode criar uma.' : 'Bloqueado para quem não é admin.'}</p>
          </div>
          <button type="button" onclick="toggleRoomCreationLock(true)" class="btn ${roomCreationOpen() ? 'btn-soft' : 'btn-primary'} h-9 px-3 text-xs shrink-0">${roomCreationOpen() ? 'Bloquear' : 'Liberar'}</button>
        </div>
      ` : ''}

      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="btn btn-soft h-10 px-4 text-sm">Cancelar</button>
        <button type="submit" class="btn btn-primary h-10 px-4 text-sm">Criar sala</button>
      </div>
    </form>
  `);
  setTimeout(() => document.getElementById('new-srv-name')?.focus(), 50);
};

export const handleCreateServer = async (e) => {
  e.preventDefault();
  if (!state.currentUser) return;
  const isAdmin = isCurrentUserAdmin();
  const name = document.getElementById('new-srv-name').value.trim().slice(0, 30);
  const icon = document.getElementById('new-srv-icon').value.trim().slice(0, 2);
  if (!name) return;
  const visibility = isAdmin ? (document.querySelector('input[name="new-srv-vis"]:checked')?.value === 'private' ? 'private' : 'public') : 'private';
  if (!isAdmin && (!roomCreationOpen() || ownedPrivateRoom())) { openCreateServerModal(); return; }

  const stamp = Date.now();
  const id = 'srv-' + stamp;
  const cinema = document.querySelector('input[name="new-srv-kind"]:checked')?.value === 'cinema';
  const srv = {
    id, name, icon, visibility,
    ownerId: me(),
    members: [],
    createdAt: stamp,
    ...(cinema ? { kind: CINEMA_KIND } : {}),
    channels: cinema ? [
      { id: 'ch-' + stamp, name: 'chat-do-filme', type: 'text', topic: 'Comentários, palpites e pedidos do próximo filme' },
      { id: 'vc-' + (stamp + 1), name: 'Telão', type: 'voice', kind: CINEMA_KIND }
    ] : [
      { id: 'ch-' + stamp, name: 'geral', type: 'text', topic: `Conversa principal de ${name}` },
      { id: 'vc-' + (stamp + 1), name: 'Sala de Voz', type: 'voice' }
    ]
  };
  try {
    if (state.isCloudReady) await setDoc(docPath('servers', id), srv);
    state.serversMap[id] = srv;
    state.activeServerId = id;
    state.activeChannelId = srv.channels[0].id;
    state.voiceViewMode = 'text';
    window.closeModal();
    rerenderRooms();
    showToast(cinema ? 'Sala de cinema criada. Entre no Telão e projete o filme.' : (visibility === 'private' ? 'Sala privada criada. Convide pessoas nas configurações dela.' : 'Sala criada.'));
  } catch (err) {
    console.error('Erro ao criar sala:', err);
    showToast('Não foi possível criar a sala. Tente de novo.');
  }
};

export const toggleRoomCreationLock = async (reopenCreate = false) => {
  if (!isCurrentUserAdmin()) { showToast('Só admins podem bloquear a criação de salas.'); return; }
  const next = !roomCreationOpen();
  state.securityConfig.roomCreationOpen = next;
  state.securityConfig.updatedBy = me();
  try {
    if (state.isCloudReady) await setDoc(docPath('settings', 'security'), state.securityConfig, { merge: true });
    showToast(next ? 'Membros podem criar salas privadas de novo.' : 'Criação de salas bloqueada para quem não é admin.');
  } catch (err) {
    console.error('Erro ao salvar bloqueio de salas:', err);
    state.securityConfig.roomCreationOpen = !next;
    showToast('Não foi possível salvar. Tente de novo.');
  }
  if (reopenCreate === true) openCreateServerModal();
  else if (!document.getElementById('modal-overlay').classList.contains('hidden')) window.openNetworkModal();
};

// ------------------------------------------------------------------ configurações da sala
let draftPhoto; // undefined = sem mudança, '' = remover, data URL = nova foto

export const openServerSettingsModal = () => {
  const srv = activeServer();
  if (!srv) return;
  if (!canManageServer(srv)) {
    if (isPrivateServer(srv)) showToast('Só o dono desta sala pode mudar as configurações.');
    else window.openInviteModal();
    return;
  }
  draftPhoto = undefined;
  const isAdmin = isCurrentUserAdmin();
  const priv = isPrivateServer(srv);
  const channels = srv.channels || [];
  const iconValue = /\p{Extended_Pictographic}/u.test(srv.icon || '') ? '' : (srv.icon || '');
  const owner = normUser(srv.ownerId);
  const invited = new Set((srv.members || []).map(normUser));
  const people = Object.values(state.usersMap)
    .filter(u => normUser(u.username) !== owner)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR'));
  const roles = getServerRoles(srv);

  const row = (ch) => {
    const allowed = voiceAllowedRoles(ch);
    return `
    <div class="flex items-start gap-2 bg-black/20 border border-white/[0.06] rounded-2xl p-2">
      <span class="w-8 h-10 flex items-center justify-center ${isCinemaChannel(ch) ? 'text-[#ffb84a]' : 'text-[#6c7397]'} shrink-0">${ic(isCinemaChannel(ch) ? 'film' : ch.type === 'voice' ? 'radio' : 'message', 'w-4 h-4')}</span>
      <div class="flex-1 min-w-0 space-y-1.5">
        <input data-ch-name="${escapeHtml(ch.id)}" data-ch-type="${ch.type}" type="text" required maxlength="25" value="${escapeHtml(ch.name)}" aria-label="Nome" class="field !h-10" />
        ${ch.type === 'text' ? `<input data-ch-topic="${escapeHtml(ch.id)}" type="text" maxlength="80" value="${escapeHtml(ch.topic || '')}" placeholder="Descrição (opcional)" aria-label="Descrição" class="field !h-9 !text-xs" />` : ''}
        ${ch.type === 'voice' && allowed.length ? `<p class="text-[11px] text-[#ffb84a] inline-flex items-center gap-1 px-1">${ic('lock', 'w-3 h-3')}Só para: ${escapeHtml(allowed.map(id => roles.find(r => r.id === id)?.name).filter(Boolean).join(', ') || 'cargos apagados')}</p>` : ''}
      </div>
      ${ch.type === 'voice' ? `<button type="button" onclick="openEditChannelModal(${jsStr(ch.id)}, event)" title="Quem pode entrar" aria-label="Quem pode entrar em ${escapeHtml(ch.name)}" class="icon-btn shrink-0 mt-0.5">${ic('lock', 'w-4 h-4')}</button>` : ''}
    </div>`;
  };

  openModal(`
    <form onsubmit="handleSaveServerSettings(event)" class="p-6 space-y-6">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold text-white">Configurações da sala</h3>
          <p class="text-xs text-[#8f96b8] mt-1">${priv ? 'Sala privada: só você e os convidados veem.' : 'Sala para todos: todo o grupo vê.'}</p>
        </div>
        ${closeBtn}
      </div>

      <section class="flex items-center gap-4">
        <span id="room-photo-preview">${roomBadgeHtml(srv, 'w-20 h-20 text-3xl rounded-[24px]')}</span>
        <div class="flex flex-col items-start gap-2">
          <label class="btn btn-soft h-9 px-3 text-xs cursor-pointer">${ic('image', 'w-4 h-4')}Enviar foto ou GIF
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange="handleRoomPhotoSelected(event)" class="hidden" />
          </label>
          <button type="button" id="room-photo-remove" onclick="removeRoomPhoto()" class="text-xs text-[#8f96b8] hover:text-[#ff5a6a] cursor-pointer ${roomPhotoSrc(srv) ? '' : 'hidden'}">Remover foto</button>
          <p class="text-[11px] text-[#6c7397]">GIF animado até 3 MB. Fotos são cortadas em quadrado.</p>
        </div>
      </section>

      <section class="flex gap-3">
        <div class="w-20">
          <label class="label" for="srv-edit-icon">Letras</label>
          <input id="srv-edit-icon" type="text" maxlength="2" value="${escapeHtml(iconValue)}" placeholder="${escapeHtml(firstLetter(srv.name))}" oninput="refreshRoomPhotoPreview()" class="field text-center text-lg font-display font-bold" />
        </div>
        <div class="flex-1">
          <label class="label" for="srv-edit-name">Nome da sala</label>
          <input id="srv-edit-name" type="text" required maxlength="30" value="${escapeHtml(srv.name)}" oninput="refreshRoomPhotoPreview()" class="field" />
        </div>
      </section>

      ${isAdmin ? `
        <section>
          <label class="label" for="srv-edit-vis">Quem vê</label>
          <select id="srv-edit-vis" onchange="document.getElementById('room-invites').classList.toggle('hidden', this.value !== 'private')" class="field">
            <option value="public" ${!priv ? 'selected' : ''}>Para todos do grupo</option>
            <option value="private" ${priv ? 'selected' : ''}>Privada, só convidados</option>
          </select>
        </section>
      ` : ''}

      <section id="room-invites" class="${priv ? '' : 'hidden'}">
        <p class="label">Convidados</p>
        <div class="max-h-52 overflow-y-auto space-y-1 bg-black/20 border border-white/[0.06] rounded-2xl p-1.5">
          ${people.map(u => {
            const key = normUser(u.username);
            return `
              <label class="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-white/[0.04] cursor-pointer">
                ${avatarHtml(key, u, 'w-8 h-8 text-sm')}
                <span class="flex-1 min-w-0 leading-tight"><span class="block text-sm font-semibold text-white truncate">${escapeHtml(u.name)}</span><span class="block text-xs text-[#6c7397] truncate">@${escapeHtml(key)}</span></span>
                <input type="checkbox" data-invite="${escapeHtml(key)}" ${invited.has(key) ? 'checked' : ''} class="w-4 h-4 accent-[#6f7dff] cursor-pointer" />
              </label>`;
          }).join('') || '<p class="text-xs text-[#6c7397] p-3">Ninguém para convidar ainda.</p>'}
        </div>
      </section>

      <section class="space-y-2">
        <p class="label">Conversas</p>
        ${channels.filter(c => c.type === 'text').map(row).join('') || '<p class="text-xs text-[#6c7397]">Nenhuma conversa.</p>'}
      </section>
      <section class="space-y-2">
        <p class="label">Rodas de voz</p>
        ${channels.filter(c => c.type === 'voice').map(row).join('') || '<p class="text-xs text-[#6c7397]">Nenhuma roda de voz.</p>'}
      </section>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-white/[0.06]">
        <button type="button" onclick="confirmDeleteRoom()" class="btn h-9 px-3 text-xs text-[#ff5a6a] hover:bg-[#ff5a6a]/12">${ic('trash', 'w-4 h-4')}Apagar sala</button>
        <div class="flex gap-2">
          <button type="button" onclick="closeModal()" class="btn btn-soft h-9 px-3 text-xs">Cancelar</button>
          <button type="submit" class="btn btn-primary h-9 px-4 text-xs">Salvar alterações</button>
        </div>
      </div>
    </form>
  `, 'max-w-lg');
};

export const refreshRoomPhotoPreview = () => {
  const srv = activeServer();
  const box = document.getElementById('room-photo-preview');
  if (!srv || !box) return;
  const preview = {
    ...srv,
    name: document.getElementById('srv-edit-name')?.value || srv.name,
    icon: document.getElementById('srv-edit-icon')?.value || ''
  };
  const photo = draftPhoto === undefined ? roomPhotoSrc(srv) : draftPhoto;
  box.innerHTML = roomBadgeHtml(preview, 'w-20 h-20 text-3xl rounded-[24px]', photo);
  document.getElementById('room-photo-remove')?.classList.toggle('hidden', !photo);
};

export const handleRoomPhotoSelected = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.type === 'image/gif') {
      if (file.size > MAX_GIF_BYTES) { showToast('Esse GIF é grande demais. Use um de até 3 MB.'); return; }
      draftPhoto = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    } else if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
      draftPhoto = await imageFileToAvatarDataUrl(file, 256);
    } else {
      showToast('Use uma imagem PNG, JPG, WEBP ou GIF.');
      return;
    }
    refreshRoomPhotoPreview();
  } catch (err) {
    console.error('Erro ao ler foto da sala:', err);
    showToast('Não foi possível ler essa imagem. Tente outra.');
  }
};

export const removeRoomPhoto = () => {
  draftPhoto = '';
  refreshRoomPhotoPreview();
};

export const handleSaveServerSettings = async (e) => {
  e.preventDefault();
  const srv = activeServer();
  if (!srv || !canManageServer(srv)) return;
  const name = document.getElementById('srv-edit-name').value.trim().slice(0, 30);
  const icon = document.getElementById('srv-edit-icon').value.trim().slice(0, 2);
  if (!name) return;

  const channels = (srv.channels || []).map(ch => {
    const nameEl = document.querySelector(`[data-ch-name="${CSS.escape(ch.id)}"]`);
    const topicEl = document.querySelector(`[data-ch-topic="${CSS.escape(ch.id)}"]`);
    let chName = nameEl ? nameEl.value.trim() : ch.name;
    if (ch.type === 'text') chName = normalizeTextChannelName(chName);
    return { ...ch, name: chName || ch.name, ...(ch.type === 'text' && topicEl ? { topic: topicEl.value.trim() } : {}) };
  });

  const patch = { name, icon, channels };
  const visSel = document.getElementById('srv-edit-vis');
  if (visSel && isCurrentUserAdmin()) {
    patch.visibility = visSel.value === 'private' ? 'private' : 'public';
    if (patch.visibility === 'private' && !srv.ownerId) patch.ownerId = me();
  }
  const willBePrivate = (patch.visibility || srv.visibility) === 'private';
  if (willBePrivate) {
    patch.members = [...document.querySelectorAll('[data-invite]')].filter(el => el.checked).map(el => normUser(el.dataset.invite));
  }
  if (willBePrivate && !isPrivateServer(srv) && Object.values(state.serversMap).filter(s => !isPrivateServer(s)).length <= 1) {
    showToast('Precisa existir pelo menos uma sala para todos.');
    return;
  }
  const oldPhoto = { photoId: srv.photoId, photoChunks: srv.photoChunks };
  const photoChanged = draftPhoto !== undefined;

  try {
    if (photoChanged) {
      if (draftPhoto && draftPhoto.length > INLINE_PHOTO_MAX_CHARS) {
        showToast('Enviando o GIF...');
        Object.assign(patch, { photo: '' }, await uploadPhotoChunks(srv.id, draftPhoto));
      } else {
        Object.assign(patch, { photo: draftPhoto, photoId: null, photoChunks: 0 });
      }
    }
    await saveServerPatch(srv, patch);
    if (photoChanged) deletePhotoChunks(oldPhoto);
    draftPhoto = undefined;
    window.closeModal();
    showToast('Sala atualizada.');
  } catch (err) {
    console.error('Erro ao salvar sala:', err);
    showToast('Não foi possível salvar. A foto pode ser grande demais, ou você perdeu a permissão.');
  }
};

// ------------------------------------------------------------------ apagar sala
export const confirmDeleteRoom = () => {
  const srv = activeServer();
  if (!srv || !canManageServer(srv)) return;
  const isLastPublic = !isPrivateServer(srv) && Object.values(state.serversMap).filter(s => !isPrivateServer(s)).length <= 1;
  if (isLastPublic) { showToast('Esta é a única sala para todos. Crie outra antes de apagar esta.'); return; }
  openModal(`
    <div class="p-6 space-y-5">
      <div class="flex items-start gap-4">
        <div class="w-12 h-12 rounded-2xl bg-[#ff5a6a]/15 text-[#ff5a6a] grid place-items-center shrink-0">${ic('trash', 'w-6 h-6')}</div>
        <div>
          <h3 class="text-lg font-bold text-white">Apagar ${escapeHtml(srv.name)}?</h3>
          <p class="text-sm text-[#b6bbd6] mt-1.5">A sala, as conversas e as rodas de voz somem para todo mundo. Isso não pode ser desfeito.</p>
        </div>
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="openServerSettingsModal()" class="btn btn-soft h-10 px-4 text-sm">Voltar</button>
        <button type="button" onclick="deleteRoom(${jsStr(srv.id)})" class="btn btn-danger h-10 px-4 text-sm">Apagar sala</button>
      </div>
    </div>
  `);
};

export const deleteRoom = async (srvId) => {
  const srv = state.serversMap[srvId];
  if (!srv || !canManageServer(srv)) return;
  const channelIds = new Set((srv.channels || []).map(c => c.id));
  try {
    if (state.connectedVoiceChannelId && channelIds.has(state.connectedVoiceChannelId)) await window.disconnectVoice();
    if (state.isCloudReady) {
      await deleteDoc(docPath('servers', srvId));
      deletePhotoChunks(srv);
      const msgs = state.messagesList.filter(m => channelIds.has(m.channelId));
      await Promise.allSettled(msgs.map(m => deleteDoc(docPath('messages', m.id))));
    }
    delete state.serversMap[srvId];
    state.messagesList = state.messagesList.filter(m => !channelIds.has(m.channelId));
    const next = visibleServers()[0];
    if (next) {
      state.activeServerId = next.id;
      state.activeChannelId = next.channels?.find(c => c.type === 'text')?.id || null;
    }
    state.voiceViewMode = 'text';
    window.closeModal();
    rerenderRooms();
    showToast(`Sala "${srv.name}" apagada.`);
  } catch (err) {
    console.error('Erro ao apagar sala:', err);
    showToast('Não foi possível apagar a sala. Tente de novo.');
  }
};

// ------------------------------------------------------------------ editar conversa / roda de voz
export const openEditChannelModal = (chId, e) => {
  if (e) e.stopPropagation();
  const srv = activeServer();
  const ch = srv?.channels?.find(c => c.id === chId);
  if (!ch) return;
  if (!canManageServer(srv)) { showToast('Só quem administra a sala pode editar.'); return; }
  const isVoice = ch.type === 'voice';
  const roles = getServerRoles(srv);
  const allowed = new Set(voiceAllowedRoles(ch));
  const restricted = allowed.size > 0;

  openModal(`
    <form onsubmit="handleSaveChannelEdit(event, ${jsStr(ch.id)})" class="p-6 space-y-5">
      <div class="flex items-start justify-between gap-3">
        <h3 class="text-lg font-bold text-white">${isVoice ? 'Configurar roda de voz' : 'Editar conversa'}</h3>
        ${closeBtn}
      </div>
      <div>
        <label class="label" for="edit-ch-name">Nome</label>
        <input id="edit-ch-name" type="text" required maxlength="25" value="${escapeHtml(ch.name)}" class="field" />
        ${!isVoice ? '<p class="text-[11px] text-[#6c7397] mt-1.5">Espaços viram hífen e letras ficam minúsculas, ex: <span class="font-mono">bate-papo</span>.</p>' : ''}
      </div>
      ${!isVoice ? `
        <div>
          <label class="label" for="edit-ch-topic">Descrição</label>
          <input id="edit-ch-topic" type="text" maxlength="80" value="${escapeHtml(ch.topic || '')}" placeholder="Sobre o que é esta conversa?" class="field" />
        </div>
      ` : `
        <fieldset class="space-y-2">
          <legend class="label">Quem vê e pode entrar</legend>
          <div class="grid grid-cols-2 gap-2">
            <label class="room-option"><input type="radio" name="vc-access" value="all" ${!restricted ? 'checked' : ''} onchange="toggleVoiceAccessRoles()" class="sr-only peer" />
              <span class="peer-checked:border-[#6f7dff] peer-checked:bg-[#6f7dff]/15">${ic('users', 'w-4 h-4')}<strong>Todos da sala</strong><small>Visível para todo mundo</small></span></label>
            <label class="room-option"><input type="radio" name="vc-access" value="roles" ${restricted ? 'checked' : ''} onchange="toggleVoiceAccessRoles()" class="sr-only peer" />
              <span class="peer-checked:border-[#6f7dff] peer-checked:bg-[#6f7dff]/15">${ic('lock', 'w-4 h-4')}<strong>Só alguns cargos</strong><small>Invisível para os outros</small></span></label>
          </div>
          <div id="vc-access-roles" class="${restricted ? '' : 'hidden'} bg-black/20 border border-white/[0.06] rounded-2xl p-3 space-y-2">
            ${roles.length ? `
              <div class="flex flex-wrap gap-1.5">
                ${roles.map(r => `
                  <label class="cursor-pointer">
                    <input type="checkbox" data-vc-role="${r.id}" ${allowed.has(r.id) ? 'checked' : ''} class="sr-only peer" />
                    <span style="--role:${safeRoleColor(r.color)}" class="role-chip"><span class="role-dot"></span>${escapeHtml(r.name)}</span>
                  </label>
                `).join('')}
              </div>
              <p class="text-[11px] text-[#6c7397]">Quem administra a sala sempre vê e entra.</p>
            ` : `
              <p class="text-xs text-[#b6bbd6]">Esta sala ainda não tem cargos.</p>
              ${isCurrentUserAdmin() ? `<button type="button" onclick="openRolesModal()" class="btn btn-soft h-8 px-3 text-xs">${ic('tag', 'w-3.5 h-3.5')}Criar cargos</button>` : '<p class="text-[11px] text-[#6c7397]">Peça a um admin para criar cargos.</p>'}
            `}
          </div>
        </fieldset>
      `}
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="btn btn-soft h-9 px-3 text-xs">Cancelar</button>
        <button type="submit" class="btn btn-primary h-9 px-4 text-xs">Salvar</button>
      </div>
    </form>
  `);
  setTimeout(() => document.getElementById('edit-ch-name')?.select(), 50);
};

export const toggleVoiceAccessRoles = () => {
  const restricted = document.querySelector('input[name="vc-access"]:checked')?.value === 'roles';
  document.getElementById('vc-access-roles')?.classList.toggle('hidden', !restricted);
};

export const handleSaveChannelEdit = async (e, chId) => {
  e.preventDefault();
  const srv = activeServer();
  if (!srv || !canManageServer(srv)) return;
  const target = srv.channels?.find(c => c.id === chId);
  if (!target) return;
  let name = document.getElementById('edit-ch-name').value.trim();
  if (target.type === 'text') name = normalizeTextChannelName(name);
  if (!name) return;

  const update = { name };
  if (target.type === 'text') {
    const topicEl = document.getElementById('edit-ch-topic');
    if (topicEl) update.topic = topicEl.value.trim();
  } else {
    const restricted = document.querySelector('input[name="vc-access"]:checked')?.value === 'roles';
    const validIds = new Set(getServerRoles(srv).map(r => r.id));
    const picked = [...document.querySelectorAll('[data-vc-role]')].filter(el => el.checked).map(el => el.dataset.vcRole).filter(id => validIds.has(id));
    if (restricted && !picked.length) { showToast('Escolha pelo menos um cargo, ou deixe para todos.'); return; }
    update.allowedRoles = restricted ? picked : [];
  }

  const channels = srv.channels.map(c => (c.id === chId ? { ...c, ...update } : c));
  try {
    await saveServerPatch(srv, { channels });
    window.closeModal();
    showToast('Alterações salvas.');
  } catch (err) {
    console.error('Erro ao editar:', err);
    showToast('Não foi possível salvar. Tente de novo.');
  }
};
