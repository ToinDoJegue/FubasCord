// =========================================================================
// CONTROLES EXCLUSIVOS DE ADMINISTRADOR
// =========================================================================
import { state } from './state.js';
import { normUser, isCurrentUserAdmin, showToast, escapeHtml, jsStr, applyRegistrationLockUI, ic } from './utils.js';
import { docPath, setDoc, updateDoc, deleteDoc, rebuildActiveVoiceStates } from './firebase.js';
import { destroyPeerEntry } from './webrtc.js';
import { checkHostsHealth } from './network.js';
import { renderChannels, renderMembers, renderVoiceStage, updateLiveJumpBanner } from './ui.js';
import { openModal, openNetworkModal } from './modals.js';

export const adminKickFromVoice = async (rawTargetUsername, e) => {
  if (e) e.stopPropagation();
  if (!isCurrentUserAdmin()) {
    showToast('Apenas o Admin pode desconectar participantes.');
    return;
  }
  const target = normUser(rawTargetUsername);
  if (!target || target === normUser(state.currentUser.username)) return;

  const targetName = state.voiceStatesMap[target]?.name || state.usersMap[target]?.name || target;
  delete state.rawVoiceStates[target];
  rebuildActiveVoiceStates();
  destroyPeerEntry(target);

  if (state.isCloudReady) {
    await deleteDoc(docPath('voiceStates', target)).catch(() => {});
  }

  renderChannels();
  renderMembers();
  renderVoiceStage();
  updateLiveJumpBanner();
  if (!document.getElementById('modal-overlay').classList.contains('hidden')) {
    openNetworkModal();
  }
  showToast(`${targetName} foi desconectado da sala de voz.`);
};

export const adminTogglePromoteUser = async (rawTargetUsername, e) => {
  if (e) e.stopPropagation();
  if (!isCurrentUserAdmin()) {
    showToast('Apenas o Admin pode promover ou rebaixar membros.');
    return;
  }
  const target = normUser(rawTargetUsername);
  if (!target || target === normUser(state.currentUser.username)) return;

  const targetUser = state.usersMap[target];
  if (!targetUser) return;

  const nextIsAdmin = !Boolean(targetUser.isAdmin);
  targetUser.isAdmin = nextIsAdmin;

  if (state.isCloudReady) {
    await updateDoc(docPath('users', target), { isAdmin: nextIsAdmin }).catch(() => {});
  }

  renderMembers();
  renderChannels();
  if (!document.getElementById('modal-overlay').classList.contains('hidden')) {
    openNetworkModal();
  }
  showToast(nextIsAdmin
    ? `${targetUser.name} agora é Administrador!`
    : `${targetUser.name} não é mais Administrador.`);
};

export const adminDeleteUserProfile = (rawTargetUsername, e) => {
  if (e) e.stopPropagation();
  if (!isCurrentUserAdmin()) {
    showToast('Apenas o Admin pode excluir perfis.');
    return;
  }
  const target = normUser(rawTargetUsername);
  if (!target || target === normUser(state.currentUser.username)) return;

  const targetUser = state.usersMap[target];
  if (!targetUser) return;
  if (targetUser.isAdmin) {
    showToast('Não é possível excluir uma conta de Administrador.');
    return;
  }

  openModal(`
    <div class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-bold text-white">Excluir Perfil</h3>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>
      <p class="text-xs text-[#e6e8f5]">Tem certeza que deseja excluir permanentemente o perfil de <strong>${escapeHtml(targetUser.name)}</strong> (@${escapeHtml(target)})?</p>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="px-3 py-2 rounded bg-[#1d2340] hover:bg-[#2f3760] text-white text-xs font-semibold cursor-pointer">Cancelar</button>
        <button type="button" onclick="confirmAdminDeleteUser(${jsStr(target)})" class="px-4 py-2 rounded bg-[#ff5a6a] hover:bg-[#ec4757] text-white text-xs font-semibold cursor-pointer">Excluir Conta</button>
      </div>
    </div>
  `);
};

export const confirmAdminDeleteUser = async (target) => {
  if (!isCurrentUserAdmin()) return;
  const targetUser = state.usersMap[target];
  delete state.usersMap[target];
  delete state.rawVoiceStates[target];
  rebuildActiveVoiceStates();
  destroyPeerEntry(target);

  if (state.isCloudReady) {
    await deleteDoc(docPath('voiceStates', target)).catch(() => {});
    await deleteDoc(docPath('users', target)).catch(() => {});
  }

  window.closeModal();
  renderChannels();
  renderMembers();
  renderVoiceStage();
  updateLiveJumpBanner();
  showToast(`Perfil de ${targetUser?.name || target} (@${target}) excluído com sucesso!`);
};

export const toggleRegistrationsLock = async () => {
  if (!isCurrentUserAdmin()) {
    showToast('Apenas o Admin pode alterar os cadastros.');
    return;
  }
  const nextState = !(state.securityConfig.registrationsOpen !== false);
  state.securityConfig.registrationsOpen = nextState;
  state.securityConfig.updatedBy = normUser(state.currentUser.username);

  if (state.isCloudReady) {
    await setDoc(docPath('settings', 'security'), state.securityConfig, { merge: true });
  }
  applyRegistrationLockUI();
  window.openNetworkModal();
  showToast(nextState ? 'Novos cadastros reabertos!' : 'Novos cadastros fechados! Nenhum estranho pode criar conta.');
};

export const handleSaveInviteCode = async (e) => {
  e.preventDefault();
  if (!isCurrentUserAdmin()) {
    showToast('Apenas o Admin pode alterar o código de convite.');
    return;
  }
  const newCode = document.getElementById('admin-invite-code').value.trim().toUpperCase().replace(/\s+/g, '');
  if (newCode.length < 3) {
    showToast('O código de convite precisa ter pelo menos 3 caracteres.');
    return;
  }
  state.securityConfig.inviteCode = newCode;
  state.securityConfig.updatedBy = normUser(state.currentUser.username);
  if (state.isCloudReady) {
    await setDoc(docPath('settings', 'security'), state.securityConfig, { merge: true });
  }
  window.openNetworkModal();
  showToast(`Código de convite atualizado para: ${newCode}`);
};

export const handleSaveNetworkConfig = async (e) => {
  e.preventDefault();
  if (!isCurrentUserAdmin()) {
    showToast('Apenas o Admin pode alterar os servidores.');
    return;
  }
  state.netConfig.githubUrl = document.getElementById('net-github-url').value.trim();
  state.netConfig.pcBackupUrl = document.getElementById('net-pc-url').value.trim();
  state.netConfig.autoFailover = document.getElementById('net-auto-failover').checked;

  if (state.isCloudReady) {
    await setDoc(docPath('settings', 'network'), state.netConfig, { merge: true });
  }
  await checkHostsHealth(true);
  showToast('Configurações de backup salvas e sincronizadas!');
};

export const switchToHost = (target) => {
  if (!isCurrentUserAdmin()) {
    showToast('Apenas o Admin pode trocar o servidor manualmente.');
    return;
  }
  const url = target === 'pc' ? state.netConfig.pcBackupUrl : state.netConfig.githubUrl;
  if (!url) {
    showToast(target === 'pc' ? 'Configure a URL do PC Backup primeiro.' : 'Configure a URL do GitHub Pages primeiro.');
    return;
  }
  window.location.href = url;
};
