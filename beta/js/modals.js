// =========================================================================
// JANELAS E MODAIS (CONVITE, REDE/ADMIN, PERFIL/ÁUDIO, SERVIDOR/CANAL)
// =========================================================================
import { AVATAR_COLORS } from './config.js';
import { state } from './state.js';
import { normUser, isCurrentUserAdmin, escapeHtml, showToast, ic, avatarHtml, paintAvatarEl, imageFileToAvatarDataUrl, THEMES, applyTheme } from './utils.js';
import { docPath, setDoc, updateDoc } from './firebase.js';
import { loadUserAudioPrefs } from './audio.js';
import { isAutoLoginEnabled } from './auth.js';
import { renderMeBar, renderMembers, renderServers, renderChannels, renderMessages, renderVoiceStage } from './ui.js';

export function openModal(html, widthClass = 'max-w-md') {
  const box = document.getElementById('modal-box');
  box.className = `modal-box w-full ${widthClass} max-h-[92vh] overflow-y-auto`;
  box.innerHTML = html;
  document.getElementById('modal-overlay').classList.remove('hidden');
}

export const closeModal = () => {
  window.stopDiagnosticsMic();
  window.stopAudioSettingsPreview();
  if (state.peerReportRefreshTimer) {
    clearInterval(state.peerReportRefreshTimer);
    state.peerReportRefreshTimer = null;
  }
  document.getElementById('modal-overlay').classList.add('hidden');
};

export const closeModalOnBackdrop = (e) => {
  if (e.target.id === 'modal-overlay') window.closeModal();
};

export const openNetworkModal = () => {
  const ghStatus = state.netStats.githubOnline === null
    ? '<span class="text-[#8f96b8]">Não configurado</span>'
    : (state.netStats.githubOnline
        ? `<span class="text-[#2ec98a] font-bold">● Online (${state.netStats.githubPing}ms)</span>`
        : '<span class="text-[#ff5a6a] font-bold">● Offline</span>');

  const pcStatus = state.netStats.pcOnline === null
    ? '<span class="text-[#8f96b8]">Não configurado</span>'
    : (state.netStats.pcOnline
        ? `<span class="text-[#2ec98a] font-bold">● Online (${state.netStats.pcPing}ms)</span>`
        : '<span class="text-[#ff5a6a] font-bold">● Offline</span>');

  const bestHost = (state.netStats.githubOnline && state.netStats.pcOnline)
    ? (state.netStats.githubPing <= state.netStats.pcPing ? 'GitHub Pages (menor latência)' : 'PC Local Backup (menor latência)')
    : (state.netStats.pcOnline ? 'PC Local Backup' : 'GitHub Pages (Principal)');

  const isAdmin = isCurrentUserAdmin();
  const regsOpen = state.securityConfig.registrationsOpen !== false;
  const allAccounts = Object.values(state.usersMap);

  openModal(`
    <div class="p-5 space-y-4 max-h-[88vh] overflow-y-auto">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-lg font-bold text-white">Rede, Backup & Painel Admin</h3>
          <p class="text-xs text-[#8f96b8]">Gerenciamento de membros, cadastros e alternância GitHub ↔ PC</p>
        </div>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>

      ${isAdmin ? `
        <div class="bg-[#11152a] border border-[#6f7dff]/50 rounded-lg p-3.5 space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <p class="text-xs font-bold uppercase text-[#a9b2ff]">Controle de Novos Cadastros (Admin)</p>
              <p class="text-[11px] text-[#8f96b8] mt-0.5">${regsOpen ? 'Aberto para amigos com o código secreto' : 'Trancado — ninguém consegue criar contas'}</p>
            </div>
            <button type="button" onclick="toggleRegistrationsLock()" class="px-3 py-1.5 rounded text-xs font-bold cursor-pointer transition ${regsOpen ? 'bg-[#ff5a6a] hover:bg-[#ec4757] text-white' : 'bg-[#2ec98a] hover:bg-[#24ab74] text-white'}">
              ${regsOpen ? 'Fechar Cadastros' : 'Reabrir Cadastros'}
            </button>
          </div>
          <form onsubmit="handleSaveInviteCode(event)" class="flex items-center gap-2 pt-2 border-t border-[#181d33]">
            <div class="flex-1">
              <label class="block text-[10px] font-bold uppercase text-[#b6bbd6] mb-1">Código de Convite Secreto</label>
              <input id="admin-invite-code" type="text" required maxlength="24" value="${escapeHtml(state.securityConfig.inviteCode)}" class="w-full bg-[#0f1326] text-white rounded px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider outline-none focus:ring-2 focus:ring-[#6f7dff]" />
            </div>
            <button type="submit" class="mt-4 px-3 py-1.5 rounded bg-[#6f7dff] hover:bg-[#5b69f0] text-white text-xs font-semibold cursor-pointer">Salvar Código</button>
          </form>
        </div>

        <div class="bg-[#11152a] border border-[#222844] rounded-lg p-3.5 space-y-2">
          <p class="text-xs font-bold uppercase text-[#a9b2ff]">Gerenciar Contas & Salas (${allAccounts.length})</p>
          <div class="space-y-1.5 max-h-44 overflow-y-auto pr-1">
            ${allAccounts.map(u => {
              const uKey = normUser(u.username);
              const inVoice = Boolean(state.voiceStatesMap[uKey]);
              const isMe = state.currentUser && uKey === normUser(state.currentUser.username);
              return `
                <div class="flex items-center justify-between gap-2 bg-[#0f1326] px-2.5 py-1.5 rounded">
                  <div class="flex items-center gap-2 min-w-0">
                    ${avatarHtml(uKey, u, 'w-6 h-6 text-[11px]')}
                    <div class="min-w-0">
                      <p class="text-xs font-semibold text-white truncate">${escapeHtml(u.name)} ${u.isAdmin ? '<span class="text-[9px] text-[#a9b2ff]">(ADMIN)</span>' : ''}</p>
                      <p class="text-[10px] text-[#8f96b8] truncate">@${escapeHtml(u.username)} ${inVoice ? '· Em call' : ''}</p>
                    </div>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    ${!isMe ? `<button type="button" onclick="adminTogglePromoteUser('${u.username}', event)" class="px-2 py-1 rounded ${u.isAdmin ? 'bg-[#6f7dff]/25 hover:bg-[#6f7dff] text-[#a9b2ff] hover:text-white' : 'bg-[#2ec98a]/20 hover:bg-[#2ec98a] text-[#2ec98a] hover:text-white'} text-[10px] font-bold cursor-pointer transition">${u.isAdmin ? 'Tirar Admin' : 'Promover'}</button>` : ''}
                    ${!isMe && inVoice ? `<button type="button" onclick="adminKickFromVoice('${u.username}', event)" class="px-2 py-1 rounded bg-[#ffb84a]/20 hover:bg-[#ffb84a] text-[#ffb84a] hover:text-black text-[10px] font-bold cursor-pointer transition">Desconectar</button>` : ''}
                    ${!isMe && !u.isAdmin ? `<button type="button" onclick="adminDeleteUserProfile('${u.username}', event)" class="px-2 py-1 rounded bg-[#ff5a6a]/20 hover:bg-[#ff5a6a] text-[#ff5a6a] hover:text-white text-[10px] font-bold cursor-pointer transition">Excluir</button>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}

      <div class="bg-[#11152a] border border-[#222844] rounded-lg p-3 space-y-1.5">
        <div class="flex items-center justify-between text-xs">
          <span class="text-[#b6bbd6] font-semibold">Qualidade Voz/Vídeo (P2P Direto):</span>
          <span class="text-[#2ec98a] font-bold">${state.netStats.qualityMode}</span>
        </div>
        <div class="flex items-center justify-between text-xs">
          <span class="text-[#b6bbd6]">Ping da Call / Perda de Pacotes:</span>
          <span class="text-white font-mono">${state.netStats.webrtcRtt ? Math.round(state.netStats.webrtcRtt) + 'ms' : 'Sem call ativa'} · ${state.netStats.packetLoss}%</span>
        </div>
        <div class="flex items-center justify-between text-xs">
          <span class="text-[#b6bbd6]">Melhor rota detectada:</span>
          <span class="text-[#5cc6ff] font-semibold">${bestHost}</span>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <div class="bg-[#151a2e] border border-[#2a3156] rounded-lg p-3">
          <p class="text-[11px] font-bold uppercase text-[#8f96b8]">1. GitHub Pages</p>
          <p class="text-xs mt-1">${ghStatus}</p>
          ${isAdmin ? `
            <button type="button" onclick="switchToHost('github')" class="mt-2.5 w-full py-1.5 rounded bg-[#1d2340] hover:bg-[#6f7dff] text-white text-xs font-semibold cursor-pointer transition">Usar GitHub</button>
          ` : ''}
        </div>
        <div class="bg-[#151a2e] border border-[#2a3156] rounded-lg p-3">
          <p class="text-[11px] font-bold uppercase text-[#8f96b8]">2. PC Local (Backup)</p>
          <p class="text-xs mt-1">${pcStatus}</p>
          ${isAdmin ? `
            <button type="button" onclick="switchToHost('pc')" class="mt-2.5 w-full py-1.5 rounded bg-[#1d2340] hover:bg-[#2ec98a] text-white text-xs font-semibold cursor-pointer transition">Usar PC Backup</button>
          ` : ''}
        </div>
      </div>

      ${isAdmin ? `
        <form onsubmit="handleSaveNetworkConfig(event)" class="space-y-3 border-t border-[#1f2542] pt-3">
          <p class="text-[11px] font-bold uppercase text-[#a9b2ff]">Configuração de Servidores (Apenas Admin)</p>
          <div>
            <label class="block text-[11px] font-bold uppercase text-[#b6bbd6] mb-1">URL Principal (GitHub Pages)</label>
            <input id="net-github-url" type="url" value="${escapeHtml(state.netConfig.githubUrl)}" placeholder="https://seu-usuario.github.io/fubascord/" class="w-full bg-[#0f1326] text-white rounded px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#6f7dff]" />
          </div>
          <div>
            <label class="block text-[11px] font-bold uppercase text-[#b6bbd6] mb-1">URL Backup (Seu PC via Túnel HTTPS / Local)</label>
            <input id="net-pc-url" type="url" value="${escapeHtml(state.netConfig.pcBackupUrl)}" placeholder="https://meu-pc.trycloudflare.com" class="w-full bg-[#0f1326] text-white rounded px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#6f7dff]" />
          </div>
          <label class="flex items-center gap-2 text-xs text-[#e6e8f5] cursor-pointer">
            <input id="net-auto-failover" type="checkbox" ${state.netConfig.autoFailover ? 'checked' : ''} class="accent-[#6f7dff]" />
            <span>Alternar automaticamente se a hospedagem atual ficar instável</span>
          </label>

          <div class="flex items-center justify-between gap-2 pt-1">
            <button type="button" onclick="checkHostsHealth(true)" class="px-3 py-2 rounded bg-[#1d2340] hover:bg-[#2f3760] text-white text-xs font-semibold cursor-pointer">Testar Ping Agora</button>
            <button type="submit" class="px-4 py-2 rounded bg-[#6f7dff] hover:bg-[#5b69f0] text-white text-xs font-semibold cursor-pointer">Salvar Links</button>
          </div>
        </form>
      ` : `
        <div class="bg-[#151a2e]/60 border border-[#222844] rounded-lg p-3 flex items-center justify-between gap-2">
          <span class="text-[11px] text-[#8f96b8]">A troca manual de servidor e cadastros é restrita ao Administrador.</span>
          <button type="button" onclick="checkHostsHealth(true)" class="px-3 py-1.5 rounded bg-[#1d2340] hover:bg-[#2f3760] text-white text-xs font-semibold cursor-pointer shrink-0">Testar Ping</button>
        </div>
      `}
    </div>
  `);
};

export const openInviteModal = () => {
  const link = window.location.href.split('#')[0];
  const regsOpen = state.securityConfig.registrationsOpen !== false;
  openModal(`
    <div class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-lg font-bold text-white">Convidar Amigos para o FubasCord</h3>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>
      <p class="text-xs text-[#b6bbd6]">Envie o link e o código secreto abaixo para seus amigos criarem uma conta:</p>
      <div class="flex items-center gap-2 bg-[#0f1326] p-2 rounded border border-[#151a2e]">
        <input id="invite-url-input" readonly value="${escapeHtml(link)}" class="flex-1 bg-transparent text-xs text-white outline-none selectable" />
        <button type="button" onclick="copyInviteLink()" class="px-3 py-1.5 rounded bg-[#6f7dff] hover:bg-[#5b69f0] text-white text-xs font-semibold cursor-pointer">Copiar Link</button>
      </div>
      <div class="bg-[#11152a] border border-[#222844] rounded-lg p-3 flex items-center justify-between">
        <div>
          <p class="text-[11px] font-bold uppercase text-[#8f96b8]">Código de Convite Secreto</p>
          <p class="text-sm font-extrabold text-white tracking-wider mt-0.5 selectable">${regsOpen ? escapeHtml(state.securityConfig.inviteCode) : 'CADASTROS FECHADOS'}</p>
        </div>
        ${regsOpen ? `<button type="button" onclick="copyInviteCode()" class="px-3 py-1.5 rounded bg-[#2ec98a] hover:bg-[#24ab74] text-white text-xs font-semibold cursor-pointer">Copiar Código</button>` : ''}
      </div>
    </div>
  `);
};

export const copyInviteLink = () => {
  const inp = document.getElementById('invite-url-input');
  inp.select();
  navigator.clipboard?.writeText(inp.value);
  showToast('Link copiado!');
};

export const copyInviteCode = () => {
  navigator.clipboard?.writeText(state.securityConfig.inviteCode);
  showToast('Código de convite copiado!');
};

export const openProfileModal = (activeTab = 'profile') => {
  if (!state.currentUser) return;
  loadUserAudioPrefs();
  window.stopAudioSettingsPreview();
  const isAudioTab = activeTab === 'audio';
  const isThemeTab = activeTab === 'theme';
  const isProfileTab = !isAudioTab && !isThemeTab;
  const autoLoginChecked = isAutoLoginEnabled();
  const gateMarkerPct = Math.min(98, Math.round(Number(state.audioPrefs.gateThreshold || 14) * 2.2));
  if (isProfileTab) {
    state.profileDraft = { photo: state.currentUser.photo || '', color: state.currentUser.color || '#6f7dff' };
  }
  const tabBtn = (id, label) => `<button type="button" onclick="openProfileModal('${id}')" class="py-2 text-xs font-semibold rounded-full transition cursor-pointer ${activeTab === id || (id === 'profile' && isProfileTab) ? 'bg-[#6f7dff] text-white' : 'text-[#b6bbd6] hover:text-white'}">${label}</button>`;
  const currentTheme = document.body.dataset.theme || THEMES[0].id;

  openModal(`
    <div class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-lg font-bold text-white">Configurações</h3>
          <p class="text-xs text-[#8f96b8]">@${escapeHtml(state.currentUser.username)} · salvas na sua conta</p>
        </div>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>

      <div class="grid grid-cols-3 bg-[#0f1326] p-1 rounded-full border border-[#1f2542]">
        ${tabBtn('profile', 'Perfil')}
        ${tabBtn('theme', 'Aparência')}
        ${tabBtn('audio', 'Voz e áudio')}
      </div>

      ${isThemeTab ? `
        <div class="space-y-3">
          <p class="text-xs text-[#8f96b8]">Escolha o fundo do FubasCord. Vale só para você e acompanha sua conta.</p>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            ${THEMES.map(t => `
              <button type="button" onclick="selectTheme('${t.id}')" aria-pressed="${t.id === currentTheme}" class="group text-left rounded-2xl p-1.5 border transition cursor-pointer ${t.id === currentTheme ? 'border-[#6f7dff] bg-[#6f7dff]/10' : 'border-[#1f2542] hover:border-[#2f3760]'}">
                <span class="block h-16 rounded-xl relative overflow-hidden" style="background: radial-gradient(120% 90% at 0% 0%, ${t.a}55, transparent 60%), radial-gradient(100% 80% at 100% 100%, ${t.b}40, transparent 60%), ${t.bg}">
                  <span class="absolute left-2 top-2 bottom-2 w-3 rounded-md bg-white/10"></span>
                  <span class="absolute left-6 right-2 top-2 bottom-2 rounded-md bg-white/[0.06]"></span>
                  ${t.id === currentTheme ? `<span class="absolute right-1.5 top-1.5 w-5 h-5 rounded-full bg-[#6f7dff] text-white flex items-center justify-center">${ic('check', 'w-3 h-3')}</span>` : ''}
                </span>
                <span class="block px-1 pt-1.5 pb-0.5 text-xs font-semibold ${t.id === currentTheme ? 'text-white' : 'text-[#b6bbd6]'}">${t.name}</span>
              </button>
            `).join('')}
          </div>
        </div>
      ` : isProfileTab ? `
        <form onsubmit="handleSaveProfile(event)" class="space-y-4">
          <div class="flex items-center gap-4 bg-[#0f1326] border border-[#1f2542] rounded-2xl p-3">
            <div id="prof-avatar-preview" class="w-20 h-20 shrink-0"></div>
            <div class="min-w-0 space-y-2">
              <div class="flex flex-wrap gap-1.5">
                <label class="btn btn-primary h-8 px-3 text-xs cursor-pointer">
                  ${ic('image', 'w-3.5 h-3.5')}<span>Enviar foto</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" onchange="handleProfilePhotoSelected(event)" class="hidden" />
                </label>
                <button type="button" id="prof-remove-photo" onclick="removeProfilePhoto()" class="btn btn-soft h-8 px-3 text-xs">${ic('trash', 'w-3.5 h-3.5')}<span>Remover</span></button>
              </div>
              <p class="text-[11px] text-[#8f96b8]">Sem foto, aparece a primeira letra do seu apelido na cor escolhida.</p>
              <div id="prof-color-picker" class="flex gap-1.5"></div>
            </div>
          </div>
          <div>
            <label class="label" for="prof-name">Apelido</label>
            <input id="prof-name" type="text" required maxlength="24" value="${escapeHtml(state.currentUser.name)}" oninput="refreshProfileAvatarPreview()" class="field" />
          </div>
          <div>
            <label class="label" for="prof-status">Status</label>
            <select id="prof-status" class="field">
              <option value="online" ${state.currentUser.status === 'online' ? 'selected' : ''}>Online</option>
              <option value="idle" ${state.currentUser.status === 'idle' ? 'selected' : ''}>Ausente</option>
              <option value="dnd" ${state.currentUser.status === 'dnd' ? 'selected' : ''}>Não perturbe</option>
            </select>
          </div>
          <div class="bg-[#11152a] border border-[#222844] rounded-lg p-3">
            <label class="flex items-center justify-between gap-2 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">Entrar automaticamente ao abrir o site</p>
                <p class="text-[11px] text-[#8f96b8]">Desmarque para sempre parar na tela de login</p>
              </div>
              <input id="prof-auto-login" type="checkbox" ${autoLoginChecked ? 'checked' : ''} onchange="setAutoLoginPreference(this.checked)" class="w-4 h-4 accent-[#6f7dff] cursor-pointer" />
            </label>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1f2542]">
            <div class="flex items-center gap-1.5">
              <button type="button" onclick="switchAccountKeepSaved()" class="px-3 py-2 rounded bg-[#1d2340] hover:bg-[#2f3760] text-white text-xs font-semibold cursor-pointer transition">Trocar Conta</button>
              <button type="button" onclick="logoutUser()" class="px-3 py-2 rounded bg-[#ff5a6a]/15 hover:bg-[#ff5a6a] text-[#ff5a6a] hover:text-white text-xs font-semibold cursor-pointer transition">Sair</button>
            </div>
            <button type="submit" class="px-4 py-2 rounded bg-[#6f7dff] hover:bg-[#5b69f0] text-white text-xs font-semibold cursor-pointer">Salvar</button>
          </div>
        </form>
      ` : `
        <div class="space-y-3">
          <div class="bg-[#11152a] border border-[#222844] rounded-lg p-3 space-y-2.5">
            <div>
              <label class="block text-[11px] font-bold uppercase text-[#b6bbd6] mb-1">Dispositivo de Entrada</label>
              <select id="audio-device-select" onchange="updateAudioPrefDevice(this.value)" class="w-full bg-[#0f1326] text-white rounded px-2.5 py-2 text-xs outline-none focus:ring-2 focus:ring-[#6f7dff]">
                <option value="default">Padrão do Sistema</option>
              </select>
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="text-[11px] text-[#8f96b8]">Teste de captação (fale para ver o nível):</span>
                <button id="btn-mic-loopback" type="button" onclick="toggleMicLoopbackTest()" class="px-3 py-1.5 rounded bg-[#1d2340] hover:bg-[#6f7dff] text-white text-xs font-semibold cursor-pointer transition">Ouvir Minha Voz</button>
              </div>
              <div class="relative w-full h-3 bg-[#0f1326] rounded-full overflow-hidden border border-[#222844]">
                <div id="audio-settings-meter" class="h-full bg-[#2ec98a] transition-all duration-75" style="width: 0%"></div>
                <div id="audio-gate-threshold-marker" title="Linha de corte do Noise Gate" class="absolute inset-y-0 w-0.5 bg-[#ffb84a]" style="left: ${gateMarkerPct}%"></div>
              </div>
            </div>
          </div>

          <div class="bg-[#11152a] border border-[#222844] rounded-lg p-3 space-y-1.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-white">Volume / Ganho do Microfone</span>
              <span id="lbl-audio-micGain" class="text-xs font-mono font-bold text-[#a9b2ff]">${state.audioPrefs.micGain}%</span>
            </div>
            <input type="range" min="20" max="200" step="5" value="${state.audioPrefs.micGain}" oninput="updateAudioPrefSlider('micGain', this.value)" class="w-full accent-[#6f7dff] cursor-pointer" />
            <p class="text-[10px] text-[#8f96b8]">Acima de 100% amplifica sua voz caso seu microfone seja baixo.</p>
          </div>

          <div class="bg-[#11152a] border border-[#222844] rounded-lg divide-y divide-[#181d33]">
            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">Supressão de Ruído</p>
                <p class="text-[11px] text-[#8f96b8]">Remove chiados constantes, ventilador e ruído ambiente</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.noiseSuppression ? 'checked' : ''} onchange="updateAudioPrefToggle('noiseSuppression', this.checked)" class="w-4 h-4 accent-[#2ec98a] cursor-pointer shrink-0" />
            </label>

            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">Voz Nítida Estúdio (Filtro + Compressor)</p>
                <p class="text-[11px] text-[#8f96b8]">Corta graves abafados (&lt;90Hz) e nivela gritos e sussurros</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.voiceClarity ? 'checked' : ''} onchange="updateAudioPrefToggle('voiceClarity', this.checked)" class="w-4 h-4 accent-[#2ec98a] cursor-pointer shrink-0" />
            </label>

            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">Cancelamento de Eco</p>
                <p class="text-[11px] text-[#8f96b8]">Impede que a voz dos amigos retorne pelo seu microfone</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.echoCancellation ? 'checked' : ''} onchange="updateAudioPrefToggle('echoCancellation', this.checked)" class="w-4 h-4 accent-[#2ec98a] cursor-pointer shrink-0" />
            </label>

            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">Controle Automático de Ganho (AGC)</p>
                <p class="text-[11px] text-[#8f96b8]">Ajusta automaticamente o volume do hardware pelo navegador</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.autoGainControl ? 'checked' : ''} onchange="updateAudioPrefToggle('autoGainControl', this.checked)" class="w-4 h-4 accent-[#2ec98a] cursor-pointer shrink-0" />
            </label>

            <div class="p-3 space-y-2">
              <label class="flex items-center justify-between gap-3 cursor-pointer select-none">
                <div>
                  <p class="text-xs font-semibold text-white">Noise Gate (Corte de Teclado / Respiração)</p>
                  <p class="text-[11px] text-[#8f96b8]">Silencia totalmente o microfone abaixo da linha amarela</p>
                </div>
                <input type="checkbox" ${state.audioPrefs.noiseGate ? 'checked' : ''} onchange="updateAudioPrefToggle('noiseGate', this.checked)" class="w-4 h-4 accent-[#2ec98a] cursor-pointer shrink-0" />
              </label>
              <div class="pt-1">
                <div class="flex items-center justify-between text-[11px] text-[#b6bbd6] mb-1">
                  <span>Sensibilidade do corte (linha amarela)</span>
                  <span id="lbl-audio-gateThreshold" class="font-mono font-bold text-[#ffb84a]">${state.audioPrefs.gateThreshold}</span>
                </div>
                <input type="range" min="4" max="38" step="1" value="${state.audioPrefs.gateThreshold}" oninput="updateAudioPrefSlider('gateThreshold', this.value)" class="w-full accent-[#ffb84a] cursor-pointer" />
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between pt-2 border-t border-[#1f2542]">
            <button type="button" onclick="resetAudioPrefsDefault()" class="px-3 py-2 rounded bg-[#1d2340] hover:bg-[#2f3760] text-white text-xs font-semibold cursor-pointer">Restaurar Padrão</button>
            <button type="button" onclick="closeModal()" class="px-4 py-2 rounded bg-[#2ec98a] hover:bg-[#24ab74] text-white text-xs font-semibold cursor-pointer">Concluir</button>
          </div>
        </div>
      `}
    </div>
  `, 'max-w-lg');

  if (isAudioTab) {
    setTimeout(() => window.startAudioSettingsMeter(false), 100);
  }
  if (isProfileTab) refreshProfileAvatarPreview();
};

// ---------- Foto de perfil e cor do avatar ----------
export const refreshProfileAvatarPreview = () => {
  const draft = state.profileDraft;
  const box = document.getElementById('prof-avatar-preview');
  if (!draft || !box) return;
  const nick = document.getElementById('prof-name')?.value || state.currentUser.name || '';
  const letter = (Array.from(nick.trim())[0] || '?').toUpperCase();
  box.innerHTML = draft.photo
    ? `<img src="${draft.photo}" alt="Sua foto" class="w-20 h-20 rounded-full object-cover" />`
    : `<div style="background:${escapeHtml(draft.color)}" class="w-20 h-20 rounded-full flex items-center justify-center font-display font-bold text-3xl text-white">${escapeHtml(letter)}</div>`;
  const removeBtn = document.getElementById('prof-remove-photo');
  if (removeBtn) removeBtn.classList.toggle('hidden', !draft.photo);
  const picker = document.getElementById('prof-color-picker');
  if (picker) {
    picker.innerHTML = AVATAR_COLORS.map(c => `
      <button type="button" onclick="selectProfileColor('${c}')" style="background:${c}" aria-label="Cor ${c}" class="w-6 h-6 rounded-full cursor-pointer transition ${draft.color === c ? 'ring-2 ring-offset-2 ring-offset-[#0f1326] ring-white' : 'opacity-60 hover:opacity-100'}"></button>
    `).join('');
  }
};

export const selectProfileColor = (c) => {
  if (!state.profileDraft) return;
  state.profileDraft.color = c;
  refreshProfileAvatarPreview();
};

export const handleProfilePhotoSelected = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !state.profileDraft) return;
  try {
    state.profileDraft.photo = await imageFileToAvatarDataUrl(file);
    refreshProfileAvatarPreview();
  } catch (err) {
    showToast('Não deu para usar essa imagem. Tente um arquivo JPG ou PNG.');
  }
};

export const removeProfilePhoto = () => {
  if (!state.profileDraft) return;
  state.profileDraft.photo = '';
  refreshProfileAvatarPreview();
};

// ---------- Temas de fundo ----------
export const selectTheme = async (themeId) => {
  const id = applyTheme(themeId);
  if (state.currentUser) {
    state.currentUser.theme = id;
    if (state.isCloudReady) {
      updateDoc(docPath('users', normUser(state.currentUser.username)), { theme: id }).catch(() => {});
    }
  }
  if (!document.getElementById('modal-overlay').classList.contains('hidden')) openProfileModal('theme');
};

export const handleSaveProfile = async (e) => {
  e.preventDefault();
  if (!state.currentUser) return;
  const name = document.getElementById('prof-name').value.trim();
  const status = document.getElementById('prof-status').value;
  const draft = state.profileDraft || {};
  const photo = draft.photo || '';
  const color = draft.color || state.currentUser.color || '#6f7dff';
  const autoLoginEl = document.getElementById('prof-auto-login');
  if (!name) return;

  const prev = { name: state.currentUser.name, status: state.currentUser.status, photo: state.currentUser.photo, color: state.currentUser.color };
  Object.assign(state.currentUser, { name, status, photo, color });
  const meKey = normUser(state.currentUser.username);
  if (state.usersMap[meKey] && state.usersMap[meKey] !== state.currentUser) Object.assign(state.usersMap[meKey], { name, status, photo, color });

  if (autoLoginEl) {
    window.setAutoLoginPreference(autoLoginEl.checked);
  }

  if (state.isCloudReady) {
    try {
      await updateDoc(docPath('users', meKey), { name, status, photo, color });
    } catch (err) {
      console.error('Erro ao salvar perfil:', err);
      Object.assign(state.currentUser, prev);
      showToast('Não foi possível salvar o perfil. Tente de novo.');
      return;
    }
  }
  state.profileDraft = null;
  renderMeBar();
  renderMembers();
  renderChannels();
  renderMessages();
  window.closeModal();
  showToast('Perfil atualizado!');
};

export const openCreateServerModal = () => {
  openModal(`
    <form onsubmit="handleCreateServer(event)" class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-lg font-bold text-white">Criar Novo Servidor</h3>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>
      <div class="flex gap-2">
        <div class="w-20">
          <label class="block text-[11px] font-bold uppercase text-[#b6bbd6] mb-1">Ícone</label>
          <input id="new-srv-icon" type="text" maxlength="2" value="" placeholder="Ex: F" class="field text-center text-xl font-display font-bold" />
        </div>
        <div class="flex-1">
          <label class="block text-[11px] font-bold uppercase text-[#b6bbd6] mb-1">Nome do Servidor</label>
          <input id="new-srv-name" type="text" required maxlength="30" placeholder="Ex: Squad Ranked" class="w-full bg-[#0f1326] text-white rounded px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#6f7dff]" />
        </div>
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="px-3 py-2 text-xs text-[#b6bbd6] hover:text-white cursor-pointer">Cancelar</button>
        <button type="submit" class="px-4 py-2 rounded bg-[#6f7dff] hover:bg-[#5b69f0] text-white text-xs font-semibold cursor-pointer">Criar Servidor</button>
      </div>
    </form>
  `);
};

export const handleCreateServer = async (e) => {
  e.preventDefault();
  const name = document.getElementById('new-srv-name').value.trim();
  const icon = document.getElementById('new-srv-icon').value.trim();
  if (!name) return;
  const id = 'srv-' + Date.now();
  const srv = {
    id,
    name,
    icon,
    channels: [
      { id: 'ch-' + Date.now(), name: 'geral', type: 'text', topic: `Canal principal de ${name}` },
      { id: 'vc-' + (Date.now() + 1), name: 'Sala de Voz', type: 'voice' }
    ]
  };
  if (state.isCloudReady) {
    await setDoc(docPath('servers', id), srv);
  } else {
    state.serversMap[id] = srv;
  }
  state.activeServerId = id;
  state.activeChannelId = srv.channels[0].id;
  window.closeModal();
  renderServers();
  renderChannels();
  renderMessages();
};

export const openCreateChannelModal = (type) => {
  openModal(`
    <form onsubmit="handleCreateChannel(event, '${type}')" class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-lg font-bold text-white">Criar ${type === 'voice' ? 'roda de voz' : 'conversa'}</h3>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>
      <div>
        <label class="block text-[11px] font-bold uppercase text-[#b6bbd6] mb-1">Nome</label>
        <input id="new-ch-name" type="text" required maxlength="25" placeholder="${type === 'voice' ? 'Ex: Squad 2' : 'Ex: estrategias'}" class="w-full bg-[#0f1326] text-white rounded px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#6f7dff]" />
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="px-3 py-2 text-xs text-[#b6bbd6] hover:text-white cursor-pointer">Cancelar</button>
        <button type="submit" class="px-4 py-2 rounded bg-[#6f7dff] hover:bg-[#5b69f0] text-white text-xs font-semibold cursor-pointer">Criar</button>
      </div>
    </form>
  `);
};

export const handleCreateChannel = async (e, type) => {
  e.preventDefault();
  const srv = state.serversMap[state.activeServerId];
  if (!srv) return;
  let name = document.getElementById('new-ch-name').value.trim();
  if (!name) return;
  if (type === 'text') name = name.toLowerCase().replace(/\s+/g, '-');
  const newCh = {
    id: (type === 'voice' ? 'vc-' : 'ch-') + Date.now(),
    name,
    type,
    topic: type === 'text' ? `Conversas em #${name}` : ''
  };
  const updatedChannels = [...(srv.channels || []), newCh];
  if (state.isCloudReady) {
    await updateDoc(docPath('servers', srv.id), { channels: updatedChannels });
  } else {
    srv.channels = updatedChannels;
    renderChannels();
  }
  window.closeModal();
};

// ---------- Personalização da sala e dos canais (apenas admin) ----------
const normalizeTextChannelName = (name) => name.trim().toLowerCase().replace(/\s+/g, '-').slice(0, 25);

async function saveServerPatch(srv, patch) {
  if (state.isCloudReady) {
    await updateDoc(docPath('servers', srv.id), patch);
  } else {
    Object.assign(srv, patch);
  }
  renderServers();
  renderChannels();
  renderVoiceStage();
}

export const openServerSettingsModal = () => {
  const srv = state.serversMap[state.activeServerId];
  if (!srv) return;
  if (!isCurrentUserAdmin()) {
    window.openInviteModal();
    return;
  }
  const channels = srv.channels || [];
  const iconValue = /\p{Extended_Pictographic}/u.test(srv.icon || '') ? '' : (srv.icon || '');
  const row = (ch) => `
    <div class="flex items-start gap-2 bg-[#0f1326] border border-[#1f2542] rounded-xl p-2">
      <span class="w-8 h-10 flex items-center justify-center text-[#6c7397] shrink-0">${ic(ch.type === 'voice' ? 'radio' : 'message', 'w-4 h-4')}</span>
      <div class="flex-1 min-w-0 space-y-1.5">
        <input data-ch-name="${escapeHtml(ch.id)}" data-ch-type="${ch.type}" type="text" required maxlength="25" value="${escapeHtml(ch.name)}" aria-label="Nome do canal" class="field !h-10" />
        ${ch.type === 'text' ? `<input data-ch-topic="${escapeHtml(ch.id)}" type="text" maxlength="80" value="${escapeHtml(ch.topic || '')}" placeholder="Descrição do canal (opcional)" aria-label="Descrição do canal" class="field !h-9 !text-xs" />` : ''}
      </div>
    </div>`;

  openModal(`
    <form onsubmit="handleSaveServerSettings(event)" class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-lg font-bold text-white">Personalizar sala</h3>
          <p class="text-xs text-[#8f96b8]">Nome da sala e dos canais. Todos os membros veem as mudanças.</p>
        </div>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>

      <div class="flex gap-2">
        <div class="w-20">
          <label class="label" for="srv-edit-icon">Ícone</label>
          <input id="srv-edit-icon" type="text" maxlength="2" value="${escapeHtml(iconValue)}" placeholder="${escapeHtml((Array.from(srv.name || '?')[0] || '?').toUpperCase())}" class="field text-center text-lg font-display font-bold" />
        </div>
        <div class="flex-1">
          <label class="label" for="srv-edit-name">Nome da sala</label>
          <input id="srv-edit-name" type="text" required maxlength="30" value="${escapeHtml(srv.name)}" class="field" />
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-xs font-semibold text-[#6c7397]">Conversas</p>
        ${channels.filter(c => c.type === 'text').map(row).join('') || '<p class="text-xs text-[#6c7397]">Nenhuma conversa.</p>'}
      </div>
      <div class="space-y-2">
        <p class="text-xs font-semibold text-[#6c7397]">Rodas de voz</p>
        ${channels.filter(c => c.type === 'voice').map(row).join('') || '<p class="text-xs text-[#6c7397]">Nenhuma roda de voz.</p>'}
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1f2542]">
        <button type="button" onclick="openInviteModal()" class="btn btn-soft h-9 px-3 text-xs">${ic('users', 'w-4 h-4')}<span>Convidar amigos</span></button>
        <div class="flex gap-2">
          <button type="button" onclick="closeModal()" class="btn h-9 px-3 text-xs text-[#b6bbd6] hover:text-white">Cancelar</button>
          <button type="submit" class="btn btn-primary h-9 px-4 text-xs">Salvar alterações</button>
        </div>
      </div>
    </form>
  `, 'max-w-lg');
};

export const handleSaveServerSettings = async (e) => {
  e.preventDefault();
  const srv = state.serversMap[state.activeServerId];
  if (!srv || !isCurrentUserAdmin()) return;
  const name = document.getElementById('srv-edit-name').value.trim();
  const icon = document.getElementById('srv-edit-icon').value.trim();
  if (!name) return;

  const channels = (srv.channels || []).map(ch => {
    const nameEl = document.querySelector(`[data-ch-name="${CSS.escape(ch.id)}"]`);
    const topicEl = document.querySelector(`[data-ch-topic="${CSS.escape(ch.id)}"]`);
    let chName = nameEl ? nameEl.value.trim() : ch.name;
    if (ch.type === 'text') chName = normalizeTextChannelName(chName);
    return {
      ...ch,
      name: chName || ch.name,
      ...(ch.type === 'text' && topicEl ? { topic: topicEl.value.trim() } : {})
    };
  });

  try {
    await saveServerPatch(srv, { name, icon, channels });
    window.closeModal();
    showToast('Sala atualizada.');
  } catch (err) {
    console.error('Erro ao salvar sala:', err);
    showToast('Não foi possível salvar. Confira se você ainda é admin e tente de novo.');
  }
};

export const openEditChannelModal = (chId, e) => {
  if (e) e.stopPropagation();
  const srv = state.serversMap[state.activeServerId];
  const ch = srv?.channels?.find(c => c.id === chId);
  if (!ch) return;
  if (!isCurrentUserAdmin()) {
    showToast('Só o admin pode renomear canais.');
    return;
  }
  const isVoice = ch.type === 'voice';
  openModal(`
    <form onsubmit="handleSaveChannelEdit(event, '${escapeHtml(ch.id)}')" class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-lg font-bold text-white">Editar ${isVoice ? 'roda de voz' : 'conversa'}</h3>
        <button type="button" onclick="closeModal()" class="text-[#8f96b8] hover:text-white cursor-pointer" aria-label="Fechar">${ic('x', 'w-5 h-5')}</button>
      </div>
      <div>
        <label class="label" for="edit-ch-name">Nome</label>
        <input id="edit-ch-name" type="text" required maxlength="25" value="${escapeHtml(ch.name)}" class="field" />
        ${!isVoice ? '<p class="text-[11px] text-[#6c7397] mt-1.5">Espaços viram hífen e letras ficam minúsculas, ex: <span class="font-mono">bate-papo</span>.</p>' : ''}
      </div>
      ${!isVoice ? `
        <div>
          <label class="label" for="edit-ch-topic">Descrição</label>
          <input id="edit-ch-topic" type="text" maxlength="80" value="${escapeHtml(ch.topic || '')}" placeholder="Sobre o que é este canal?" class="field" />
        </div>
      ` : ''}
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="btn h-9 px-3 text-xs text-[#b6bbd6] hover:text-white">Cancelar</button>
        <button type="submit" class="btn btn-primary h-9 px-4 text-xs">Salvar</button>
      </div>
    </form>
  `);
  setTimeout(() => document.getElementById('edit-ch-name')?.select(), 50);
};

export const handleSaveChannelEdit = async (e, chId) => {
  e.preventDefault();
  const srv = state.serversMap[state.activeServerId];
  if (!srv || !isCurrentUserAdmin()) return;
  const target = srv.channels?.find(c => c.id === chId);
  if (!target) return;
  let name = document.getElementById('edit-ch-name').value.trim();
  if (target.type === 'text') name = normalizeTextChannelName(name);
  if (!name) return;
  const topicEl = document.getElementById('edit-ch-topic');
  const channels = srv.channels.map(c => c.id === chId
    ? { ...c, name, ...(c.type === 'text' && topicEl ? { topic: topicEl.value.trim() } : {}) }
    : c);
  try {
    await saveServerPatch(srv, { channels });
    window.closeModal();
    showToast('Alterações salvas.');
  } catch (err) {
    console.error('Erro ao editar canal:', err);
    showToast('Não foi possível salvar. Confira se você ainda é admin e tente de novo.');
  }
};

export const openImageLightbox = (src) => {
  openModal(`
    <div class="bg-black p-2 flex flex-col items-center">
      <img src="${src}" class="max-h-[80vh] max-w-full rounded" />
      <button type="button" onclick="closeModal()" class="mt-2 px-4 py-1.5 rounded bg-[#181d33] text-white text-xs cursor-pointer">Fechar</button>
    </div>
  `);
};
