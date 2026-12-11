// =========================================================================
// MENU DE MEMBRO (três pontinhos) E CARGOS DA SALA
// Cargos ficam no documento da sala: roles = [{ id, name, color }]
// e memberRoles = { usuario: roleId }. Só admin cria, edita e atribui.
// =========================================================================
import { state } from './state.js';
import { normUser, isCurrentUserAdmin, escapeHtml, showToast, ic, avatarHtml } from './utils.js';
import { docPath, updateDoc } from './firebase.js';
import { getPeerVolume } from './audio.js';
import { renderMembers, renderVoiceStage } from './ui.js';
import { openModal } from './modals.js';

export const ROLE_COLORS = ['#6f7dff', '#ff78c4', '#2ec98a', '#ffb84a', '#5cc6ff', '#ff5a6a', '#b4b0ff', '#e6e8f5'];
const ROLE_ID_RE = /^role-[a-z0-9]+$/i;

const activeServer = () => state.serversMap[state.activeServerId];
const jsArg = (s) => escapeHtml(String(s || '').replace(/['\\]/g, ''));
export const safeRoleColor = (c) => (ROLE_COLORS.includes(c) ? c : ROLE_COLORS[0]);

export function getServerRoles(srv = activeServer()) {
  return Array.isArray(srv?.roles)
    ? srv.roles.filter(r => r && ROLE_ID_RE.test(String(r.id)) && String(r.name || '').trim())
    : [];
}

export function getMemberRole(username, srv = activeServer()) {
  const roleId = srv?.memberRoles?.[normUser(username)];
  return roleId ? getServerRoles(srv).find(r => r.id === roleId) || null : null;
}

async function patchServer(patch) {
  const srv = activeServer();
  if (!srv) return;
  if (state.isCloudReady) await updateDoc(docPath('servers', srv.id), patch);
  Object.assign(srv, patch);
  renderMembers();
  renderVoiceStage();
  if (menuFor) renderMemberMenu();
}

// ------------------------------------------------------------------ menu
let menuFor = null;
let menuAnchor = null;

function menuEl() { return document.getElementById('member-menu'); }

function positionMenu() {
  const menu = menuEl();
  if (!menu || !menuAnchor) return;
  const r = menuAnchor;
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  let left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
  let top = r.bottom + 6;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

export function renderMemberMenu() {
  const menu = menuEl();
  if (!menu || !menuFor) return;
  const key = menuFor;
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  const isMe = key === me;
  const vState = state.voiceStatesMap[key];
  const user = state.usersMap[key] || vState || { username: key, name: key };
  const isAdmin = isCurrentUserAdmin();
  const role = getMemberRole(key);
  const roles = getServerRoles();
  const vol = getPeerVolume(key);
  const canModerate = isAdmin && !isMe && !user.isAdmin;

  const header = `
    <div class="flex items-center gap-3 p-2 pb-3">
      ${avatarHtml(key, user, 'w-11 h-11 text-lg')}
      <div class="min-w-0 flex-1 leading-tight">
        <p class="text-[15px] font-semibold text-white truncate">${escapeHtml(user.name || key)}${isMe ? ' <span class="text-[#6c7397] font-normal">(você)</span>' : ''}</p>
        <p class="text-xs text-[#8f96b8] truncate">@${escapeHtml(user.username || key)}</p>
        <div class="flex flex-wrap gap-1 mt-1.5">
          ${user.isAdmin ? `<span class="inline-flex items-center gap-1 text-[11px] font-semibold text-[#a9b2ff]">${ic('shield', 'w-3 h-3')}Admin</span>` : ''}
          ${role ? `<span class="inline-flex items-center gap-1.5 text-[11px] font-semibold" style="color:${safeRoleColor(role.color)}"><span class="role-dot" style="--role:${safeRoleColor(role.color)}"></span>${escapeHtml(role.name)}</span>` : ''}
        </div>
      </div>
    </div>`;

  const volume = !isMe ? `
    <div class="menu-sep"></div>
    <p class="menu-label">Volume para você</p>
    <div class="flex items-center gap-2 px-2.5 h-10">
      <button type="button" onclick="togglePeerLocalMute('${jsArg(key)}', event); refreshVoiceSeats()" title="Silenciar ou ativar o áudio desta pessoa" aria-label="Silenciar ou ativar" data-peer-vol-icon="${escapeHtml(key)}" class="text-[#b6bbd6] hover:text-white cursor-pointer">${ic(vol === 0 ? 'volume-off' : (vol < 50 ? 'volume-low' : 'volume'), 'w-4 h-4')}</button>
      <input type="range" min="0" max="100" value="${vol}" data-peer-vol-slider="${escapeHtml(key)}" oninput="setPeerVolume('${jsArg(key)}', this.value, event)" onchange="refreshVoiceSeats()" aria-label="Volume" class="flex-1 min-w-0 h-1.5 accent-[#6f7dff] cursor-pointer" />
      <span data-peer-vol-label="${escapeHtml(key)}" class="text-[11px] font-mono text-[#b6bbd6] w-9 text-right">${vol}%</span>
    </div>` : '';

  const watch = vState?.isStreaming && !isMe ? `
    <button type="button" onclick="closeMemberMenu(); watchMemberStream('${jsArg(key)}')" class="menu-item">${ic('play', 'w-4 h-4 text-[#ff5a6a]')}Assistir a tela</button>` : '';

  const adminBlock = isAdmin ? `
    <div class="menu-sep"></div>
    <p class="menu-label">Cargo</p>
    <div class="flex flex-wrap gap-1.5 px-2 pb-2">
      <button type="button" onclick="assignMemberRole('${jsArg(key)}', '')" class="role-chip ${!role ? 'is-active' : ''}">Sem cargo</button>
      ${roles.map(r => `
        <button type="button" onclick="assignMemberRole('${jsArg(key)}', '${r.id}')" style="--role:${safeRoleColor(r.color)}" class="role-chip ${role?.id === r.id ? 'is-active' : ''}"><span class="role-dot"></span>${escapeHtml(r.name)}</button>
      `).join('')}
      <button type="button" onclick="openRolesModal()" class="role-chip !border-dashed">${ic('plus', 'w-3 h-3')}Novo cargo</button>
    </div>
    ${!isMe ? `<button type="button" onclick="toggleMemberAdmin('${jsArg(key)}', event)" class="menu-item">${ic('shield', 'w-4 h-4 text-[#a9b2ff]')}${user.isAdmin ? 'Remover admin' : 'Tornar admin'}</button>` : ''}
    ${canModerate && vState ? `<button type="button" onclick="closeMemberMenu(); adminKickFromVoice('${jsArg(key)}', event)" class="menu-item">${ic('user-x', 'w-4 h-4 text-[#ffb84a]')}Tirar da roda</button>` : ''}
    ${canModerate ? `<button type="button" onclick="closeMemberMenu(); adminDeleteUserProfile('${jsArg(key)}', event)" class="menu-item danger">${ic('trash', 'w-4 h-4')}Excluir perfil</button>` : ''}
  ` : '';

  const empty = isMe && !isAdmin ? `
    <div class="menu-sep"></div>
    <button type="button" onclick="closeMemberMenu(); openProfileModal()" class="menu-item">${ic('user', 'w-4 h-4')}Editar meu perfil</button>` : '';

  menu.innerHTML = header + watch + volume + adminBlock + empty;
  positionMenu();
}

export const openMemberMenu = (rawUsername, e) => {
  if (e) { e.stopPropagation(); e.preventDefault(); }
  const key = normUser(rawUsername);
  const menu = menuEl();
  if (!menu || !key) return;
  if (menuFor === key && !menu.classList.contains('hidden')) { closeMemberMenu(); return; }
  menuAnchor = e?.currentTarget?.getBoundingClientRect?.() || { left: 8, right: window.innerWidth / 2, top: 60, bottom: 60 };
  menuFor = key;
  menu.classList.remove('hidden');
  renderMemberMenu();
};

export const closeMemberMenu = () => {
  menuFor = null;
  menuAnchor = null;
  menuEl()?.classList.add('hidden');
};

document.addEventListener('click', (e) => {
  const menu = menuEl();
  if (menuFor && menu && !e.composedPath().includes(menu)) closeMemberMenu();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menuFor) closeMemberMenu(); });
window.addEventListener('resize', () => { if (menuFor) closeMemberMenu(); });

// ------------------------------------------------------------------ ações
export const toggleMemberAdmin = async (rawUsername, e) => {
  if (e) e.stopPropagation();
  await window.adminTogglePromoteUser(rawUsername);
  if (menuFor) renderMemberMenu();
};

export const assignMemberRole = async (rawUsername, roleId) => {
  if (!isCurrentUserAdmin()) { showToast('Só o admin pode dar cargos.'); return; }
  const srv = activeServer();
  if (!srv) return;
  const key = normUser(rawUsername);
  if (roleId && !getServerRoles(srv).some(r => r.id === roleId)) return;
  const memberRoles = { ...(srv.memberRoles || {}) };
  if (roleId) memberRoles[key] = roleId; else delete memberRoles[key];
  const prev = srv.memberRoles;
  try {
    await patchServer({ memberRoles });
  } catch (err) {
    console.error('Erro ao salvar cargo:', err);
    srv.memberRoles = prev;
    renderMembers();
    showToast('Não foi possível salvar o cargo. Tente de novo.');
  }
};

// ------------------------------------------------------------------ gerenciar cargos
let draftRoleColor = ROLE_COLORS[1];

export const openRolesModal = () => {
  if (!isCurrentUserAdmin()) { showToast('Só o admin pode criar cargos.'); return; }
  const srv = activeServer();
  if (!srv) return;
  const roles = getServerRoles(srv);
  const counts = Object.values(srv.memberRoles || {}).reduce((acc, id) => { acc[id] = (acc[id] || 0) + 1; return acc; }, {});
  closeMemberMenu();
  openModal(`
    <form onsubmit="handleCreateRole(event)" class="p-6 space-y-5">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold text-white">Cargos da sala</h3>
          <p class="text-xs text-[#8f96b8] mt-1">Servem para separar as pessoas na lista. Não mudam permissões.</p>
        </div>
        <button type="button" onclick="closeModal()" aria-label="Fechar" class="icon-btn">${ic('x', 'w-5 h-5')}</button>
      </div>

      <div class="space-y-1.5">
        ${roles.map(r => `
          <div class="flex items-center gap-3 bg-black/20 border border-white/[0.06] rounded-2xl pl-3.5 pr-1.5 h-12">
            <span class="role-dot !w-3 !h-3" style="--role:${safeRoleColor(r.color)}"></span>
            <span class="flex-1 min-w-0 truncate text-sm font-semibold text-white">${escapeHtml(r.name)}</span>
            <span class="text-xs text-[#8f96b8]">${counts[r.id] || 0} ${counts[r.id] === 1 ? 'pessoa' : 'pessoas'}</span>
            <button type="button" onclick="deleteRole('${r.id}')" title="Apagar cargo" aria-label="Apagar cargo ${escapeHtml(r.name)}" class="icon-btn hover:!text-[#ff5a6a] hover:!bg-[#ff5a6a]/15">${ic('trash', 'w-4 h-4')}</button>
          </div>
        `).join('') || '<p class="text-sm text-[#8f96b8] bg-black/20 border border-white/[0.06] rounded-2xl p-4 text-center">Nenhum cargo ainda. Crie o primeiro abaixo.</p>'}
      </div>

      <div class="space-y-3 pt-1">
        <div>
          <label class="label" for="new-role-name">Novo cargo</label>
          <input id="new-role-name" type="text" required maxlength="20" placeholder="Ex: Veteranos, Time da ranked" class="field" />
        </div>
        <div id="new-role-colors" class="flex flex-wrap gap-2">
          ${ROLE_COLORS.map(c => `<button type="button" onclick="pickRoleColor('${c}')" aria-label="Cor ${c}" style="background:${c}" class="w-8 h-8 rounded-full cursor-pointer transition ${c === draftRoleColor ? 'ring-2 ring-white ring-offset-2 ring-offset-[#131829]' : 'opacity-70 hover:opacity-100'}"></button>`).join('')}
        </div>
      </div>

      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="btn btn-soft h-10 px-4 text-sm">Fechar</button>
        <button type="submit" class="btn btn-primary h-10 px-4 text-sm">Criar cargo</button>
      </div>
    </form>
  `);
};

export const pickRoleColor = (c) => {
  draftRoleColor = safeRoleColor(c);
  document.querySelectorAll('#new-role-colors button').forEach(b => {
    const on = b.getAttribute('aria-label') === `Cor ${draftRoleColor}`;
    b.className = `w-8 h-8 rounded-full cursor-pointer transition ${on ? 'ring-2 ring-white ring-offset-2 ring-offset-[#131829]' : 'opacity-70 hover:opacity-100'}`;
  });
};

export const handleCreateRole = async (e) => {
  e.preventDefault();
  if (!isCurrentUserAdmin()) return;
  const srv = activeServer();
  const name = document.getElementById('new-role-name').value.trim().slice(0, 20);
  if (!srv || !name) return;
  const roles = getServerRoles(srv);
  if (roles.some(r => r.name.toLowerCase() === name.toLowerCase())) { showToast('Já existe um cargo com esse nome.'); return; }
  const next = [...roles, { id: 'role-' + Date.now().toString(36), name, color: draftRoleColor }];
  try {
    await patchServer({ roles: next });
    showToast(`Cargo "${name}" criado.`);
    openRolesModal();
  } catch (err) {
    console.error('Erro ao criar cargo:', err);
    showToast('Não foi possível criar o cargo. Tente de novo.');
  }
};

export const deleteRole = async (roleId) => {
  if (!isCurrentUserAdmin()) return;
  const srv = activeServer();
  if (!srv) return;
  const roles = getServerRoles(srv).filter(r => r.id !== roleId);
  const memberRoles = Object.fromEntries(Object.entries(srv.memberRoles || {}).filter(([, id]) => id !== roleId));
  try {
    await patchServer({ roles, memberRoles });
    showToast('Cargo apagado.');
    openRolesModal();
  } catch (err) {
    console.error('Erro ao apagar cargo:', err);
    showToast('Não foi possível apagar o cargo. Tente de novo.');
  }
};

// Atualiza o selo "silenciado por você" na roda depois de mexer no volume
export const refreshVoiceSeats = () => renderVoiceStage();

// =========================================================================
// MOVER PESSOAS ENTRE RODAS DE VOZ (arrastar e soltar, só admin)
// O admin muda o channelId no voiceStates da pessoa; o app dela percebe e troca de roda.
// =========================================================================
let draggedVoiceUser = null;

export function voiceDragStart(event, rawUsername) {
  if (!isCurrentUserAdmin()) { event.preventDefault(); return; }
  draggedVoiceUser = normUser(rawUsername);
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', draggedVoiceUser);
  event.stopPropagation();
}

export function voiceDragEnd() {
  draggedVoiceUser = null;
  document.querySelectorAll('.roda.is-drop').forEach(el => el.classList.remove('is-drop'));
}

export function voiceDragOver(event, channelId) {
  if (!draggedVoiceUser || state.voiceStatesMap[draggedVoiceUser]?.channelId === channelId) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  event.currentTarget.classList.add('is-drop');
}

export function voiceDragLeave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove('is-drop');
}

export async function voiceDrop(event, channelId) {
  event.preventDefault();
  const username = draggedVoiceUser;
  voiceDragEnd();
  if (!username || !isCurrentUserAdmin()) return;
  const vState = state.voiceStatesMap[username];
  const srv = state.serversMap[state.activeServerId];
  const ch = srv?.channels?.find(c => c.id === channelId && c.type === 'voice');
  if (!vState || !ch || vState.channelId === channelId) return;

  const name = state.usersMap[username]?.name || username;
  if (username === normUser(state.currentUser.username)) {
    await window.joinVoiceChannel(channelId);
    return;
  }
  try {
    await updateDoc(docPath('voiceStates', username), { channelId, serverId: state.activeServerId, movedBy: normUser(state.currentUser.username) });
    showToast(`${name} foi movido para ${ch.name}`);
  } catch (e) {
    showToast('Não foi possível mover essa pessoa.');
  }
}
