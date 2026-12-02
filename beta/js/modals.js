// =========================================================================
// JANELAS E MODAIS (CONVITE, REDE/ADMIN, PERFIL/ÁUDIO, SERVIDOR/CANAL)
// =========================================================================
import { AVATAR_EMOJIS } from './config.js';
import { state } from './state.js';
import { normUser, isCurrentUserAdmin, escapeHtml, showToast } from './utils.js';
import { docPath, setDoc, updateDoc } from './firebase.js';
import { loadUserAudioPrefs } from './audio.js';
import { isAutoLoginEnabled } from './auth.js';
import { renderMeBar, renderMembers, renderServers, renderChannels, renderMessages } from './ui.js';

export function openModal(html, widthClass = 'max-w-md') {
  const box = document.getElementById('modal-box');
  box.className = `bg-[#313338] rounded-xl shadow-2xl w-full ${widthClass} overflow-hidden border border-[#1e1f22]`;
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
    ? '<span class="text-[#949ba4]">Não configurado</span>'
    : (state.netStats.githubOnline
        ? `<span class="text-[#23a55a] font-bold">● Online (${state.netStats.githubPing}ms)</span>`
        : '<span class="text-[#f23f43] font-bold">● Offline</span>');

  const pcStatus = state.netStats.pcOnline === null
    ? '<span class="text-[#949ba4]">Não configurado</span>'
    : (state.netStats.pcOnline
        ? `<span class="text-[#23a55a] font-bold">● Online (${state.netStats.pcPing}ms)</span>`
        : '<span class="text-[#f23f43] font-bold">● Offline</span>');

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
          <h3 class="text-lg font-bold text-white">📡 Rede, Backup & Painel Admin</h3>
          <p class="text-xs text-[#949ba4]">Gerenciamento de membros, cadastros e alternância GitHub ↔ PC</p>
        </div>
        <button type="button" onclick="closeModal()" class="text-[#949ba4] hover:text-white cursor-pointer">✕</button>
      </div>

      ${isAdmin ? `
        <div class="bg-[#232428] border border-[#5865f2]/50 rounded-lg p-3.5 space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <p class="text-xs font-bold uppercase text-[#949cf7]">🛡️ Controle de Novos Cadastros (Admin)</p>
              <p class="text-[11px] text-[#949ba4] mt-0.5">${regsOpen ? 'Aberto para amigos com o código secreto' : 'Trancado — ninguém consegue criar contas'}</p>
            </div>
            <button type="button" onclick="toggleRegistrationsLock()" class="px-3 py-1.5 rounded text-xs font-bold cursor-pointer transition ${regsOpen ? 'bg-[#f23f43] hover:bg-[#da373c] text-white' : 'bg-[#23a55a] hover:bg-[#1a8245] text-white'}">
              ${regsOpen ? '🔒 Fechar Cadastros' : '🔓 Reabrir Cadastros'}
            </button>
          </div>
          <form onsubmit="handleSaveInviteCode(event)" class="flex items-center gap-2 pt-2 border-t border-[#313338]">
            <div class="flex-1">
              <label class="block text-[10px] font-bold uppercase text-[#b5bac1] mb-1">Código de Convite Secreto</label>
              <input id="admin-invite-code" type="text" required maxlength="24" value="${escapeHtml(state.securityConfig.inviteCode)}" class="w-full bg-[#1e1f22] text-white rounded px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider outline-none focus:ring-2 focus:ring-[#5865f2]" />
            </div>
            <button type="submit" class="mt-4 px-3 py-1.5 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">Salvar Código</button>
          </form>
        </div>

        <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3.5 space-y-2">
          <p class="text-xs font-bold uppercase text-[#949cf7]">👥 Gerenciar Contas & Salas (${allAccounts.length})</p>
          <div class="space-y-1.5 max-h-44 overflow-y-auto pr-1">
            ${allAccounts.map(u => {
              const uKey = normUser(u.username);
              const inVoice = Boolean(state.voiceStatesMap[uKey]);
              const isMe = state.currentUser && uKey === normUser(state.currentUser.username);
              return `
                <div class="flex items-center justify-between gap-2 bg-[#1e1f22] px-2.5 py-1.5 rounded">
                  <div class="flex items-center gap-2 min-w-0">
                    <span style="background:${u.color || '#5865f2'}" class="w-6 h-6 rounded-full flex items-center justify-center text-xs text-white shrink-0">${escapeHtml(u.emoji || '😎')}</span>
                    <div class="min-w-0">
                      <p class="text-xs font-semibold text-white truncate">${escapeHtml(u.name)} ${u.isAdmin ? '<span class="text-[9px] text-[#949cf7]">(ADMIN)</span>' : ''}</p>
                      <p class="text-[10px] text-[#949ba4] truncate">@${escapeHtml(u.username)} ${inVoice ? '· 🔊 Em call' : ''}</p>
                    </div>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    ${!isMe ? `<button type="button" onclick="adminTogglePromoteUser('${u.username}', event)" class="px-2 py-1 rounded ${u.isAdmin ? 'bg-[#5865f2]/25 hover:bg-[#5865f2] text-[#949cf7] hover:text-white' : 'bg-[#23a55a]/20 hover:bg-[#23a55a] text-[#23a55a] hover:text-white'} text-[10px] font-bold cursor-pointer transition">${u.isAdmin ? '⬇️ Tirar Admin' : '👑 Promover'}</button>` : ''}
                    ${!isMe && inVoice ? `<button type="button" onclick="adminKickFromVoice('${u.username}', event)" class="px-2 py-1 rounded bg-[#f0b232]/20 hover:bg-[#f0b232] text-[#f0b232] hover:text-black text-[10px] font-bold cursor-pointer transition">👢 Desconectar</button>` : ''}
                    ${!isMe && !u.isAdmin ? `<button type="button" onclick="adminDeleteUserProfile('${u.username}', event)" class="px-2 py-1 rounded bg-[#f23f43]/20 hover:bg-[#f23f43] text-[#f23f43] hover:text-white text-[10px] font-bold cursor-pointer transition">🗑️ Excluir</button>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}

      <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3 space-y-1.5">
        <div class="flex items-center justify-between text-xs">
          <span class="text-[#b5bac1] font-semibold">Qualidade Voz/Vídeo (P2P Direto):</span>
          <span class="text-[#23a55a] font-bold">${state.netStats.qualityMode}</span>
        </div>
        <div class="flex items-center justify-between text-xs">
          <span class="text-[#b5bac1]">Ping da Call / Perda de Pacotes:</span>
          <span class="text-white font-mono">${state.netStats.webrtcRtt ? Math.round(state.netStats.webrtcRtt) + 'ms' : 'Sem call ativa'} · ${state.netStats.packetLoss}%</span>
        </div>
        <div class="flex items-center justify-between text-xs">
          <span class="text-[#b5bac1]">Melhor rota detectada:</span>
          <span class="text-[#00a8fc] font-semibold">${bestHost}</span>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <div class="bg-[#2b2d31] border border-[#3f4147] rounded-lg p-3">
          <p class="text-[11px] font-bold uppercase text-[#949ba4]">1. GitHub Pages</p>
          <p class="text-xs mt-1">${ghStatus}</p>
          ${isAdmin ? `
            <button type="button" onclick="switchToHost('github')" class="mt-2.5 w-full py-1.5 rounded bg-[#383a40] hover:bg-[#5865f2] text-white text-xs font-semibold cursor-pointer transition">Usar GitHub</button>
          ` : ''}
        </div>
        <div class="bg-[#2b2d31] border border-[#3f4147] rounded-lg p-3">
          <p class="text-[11px] font-bold uppercase text-[#949ba4]">2. PC Local (Backup)</p>
          <p class="text-xs mt-1">${pcStatus}</p>
          ${isAdmin ? `
            <button type="button" onclick="switchToHost('pc')" class="mt-2.5 w-full py-1.5 rounded bg-[#383a40] hover:bg-[#23a55a] text-white text-xs font-semibold cursor-pointer transition">Usar PC Backup</button>
          ` : ''}
        </div>
      </div>

      ${isAdmin ? `
        <form onsubmit="handleSaveNetworkConfig(event)" class="space-y-3 border-t border-[#26272d] pt-3">
          <p class="text-[11px] font-bold uppercase text-[#949cf7]">⚙️ Configuração de Servidores (Apenas Admin)</p>
          <div>
            <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">URL Principal (GitHub Pages)</label>
            <input id="net-github-url" type="url" value="${escapeHtml(state.netConfig.githubUrl)}" placeholder="https://seu-usuario.github.io/fubascord/" class="w-full bg-[#1e1f22] text-white rounded px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#5865f2]" />
          </div>
          <div>
            <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">URL Backup (Seu PC via Túnel HTTPS / Local)</label>
            <input id="net-pc-url" type="url" value="${escapeHtml(state.netConfig.pcBackupUrl)}" placeholder="https://meu-pc.trycloudflare.com" class="w-full bg-[#1e1f22] text-white rounded px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#5865f2]" />
          </div>
          <label class="flex items-center gap-2 text-xs text-[#dbdee1] cursor-pointer">
            <input id="net-auto-failover" type="checkbox" ${state.netConfig.autoFailover ? 'checked' : ''} class="accent-[#5865f2]" />
            <span>Alternar automaticamente se a hospedagem atual ficar instável</span>
          </label>

          <div class="flex items-center justify-between gap-2 pt-1">
            <button type="button" onclick="checkHostsHealth(true)" class="px-3 py-2 rounded bg-[#383a40] hover:bg-[#43464d] text-white text-xs font-semibold cursor-pointer">Testar Ping Agora</button>
            <button type="submit" class="px-4 py-2 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">Salvar Links</button>
          </div>
        </form>
      ` : `
        <div class="bg-[#2b2d31]/60 border border-[#35373c] rounded-lg p-3 flex items-center justify-between gap-2">
          <span class="text-[11px] text-[#949ba4]">🔒 A troca manual de servidor e cadastros é restrita ao Administrador.</span>
          <button type="button" onclick="checkHostsHealth(true)" class="px-3 py-1.5 rounded bg-[#383a40] hover:bg-[#43464d] text-white text-xs font-semibold cursor-pointer shrink-0">Testar Ping</button>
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
        <button type="button" onclick="closeModal()" class="text-[#949ba4] hover:text-white cursor-pointer">✕</button>
      </div>
      <p class="text-xs text-[#b5bac1]">Envie o link e o código secreto abaixo para seus amigos criarem uma conta:</p>
      <div class="flex items-center gap-2 bg-[#1e1f22] p-2 rounded border border-[#2b2d31]">
        <input id="invite-url-input" readonly value="${escapeHtml(link)}" class="flex-1 bg-transparent text-xs text-white outline-none selectable" />
        <button type="button" onclick="copyInviteLink()" class="px-3 py-1.5 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">Copiar Link</button>
      </div>
      <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3 flex items-center justify-between">
        <div>
          <p class="text-[11px] font-bold uppercase text-[#949ba4]">Código de Convite Secreto</p>
          <p class="text-sm font-extrabold text-white tracking-wider mt-0.5 selectable">${regsOpen ? escapeHtml(state.securityConfig.inviteCode) : '🔒 CADASTROS FECHADOS'}</p>
        </div>
        ${regsOpen ? `<button type="button" onclick="copyInviteCode()" class="px-3 py-1.5 rounded bg-[#23a55a] hover:bg-[#1a8245] text-white text-xs font-semibold cursor-pointer">Copiar Código</button>` : ''}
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
  const autoLoginChecked = isAutoLoginEnabled();
  const gateMarkerPct = Math.min(98, Math.round(Number(state.audioPrefs.gateThreshold || 14) * 2.2));

  openModal(`
    <div class="p-5 space-y-4 max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-lg font-bold text-white">Configurações (@${escapeHtml(state.currentUser.username)})</h3>
          <p class="text-[11px] text-[#949ba4]">Ajustes salvos individualmente na sua conta</p>
        </div>
        <button type="button" onclick="closeModal()" class="text-[#949ba4] hover:text-white cursor-pointer">✕</button>
      </div>

      <div class="grid grid-cols-2 bg-[#232428] p-1 rounded-lg border border-[#1e1f22]">
        <button type="button" onclick="openProfileModal('profile')" class="py-1.5 text-xs font-bold rounded-md transition cursor-pointer ${!isAudioTab ? 'bg-[#5865f2] text-white' : 'text-[#b5bac1] hover:text-white'}">👤 Meu Perfil</button>
        <button type="button" onclick="openProfileModal('audio')" class="py-1.5 text-xs font-bold rounded-md transition cursor-pointer ${isAudioTab ? 'bg-[#5865f2] text-white' : 'text-[#b5bac1] hover:text-white'}">🎙️ Voz & Áudio</button>
      </div>

      ${!isAudioTab ? `
        <form onsubmit="handleSaveProfile(event)" class="space-y-4">
          <div>
            <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">Apelido</label>
            <input id="prof-name" type="text" required maxlength="24" value="${escapeHtml(state.currentUser.name)}" class="w-full bg-[#1e1f22] text-white rounded px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#5865f2]" />
          </div>
          <div>
            <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">Status</label>
            <select id="prof-status" class="w-full bg-[#1e1f22] text-white rounded px-3 py-2 text-sm outline-none">
              <option value="online" ${state.currentUser.status === 'online' ? 'selected' : ''}>🟢 Online</option>
              <option value="idle" ${state.currentUser.status === 'idle' ? 'selected' : ''}>🌙 Ausente</option>
              <option value="dnd" ${state.currentUser.status === 'dnd' ? 'selected' : ''}>⛔ Não Perturbe</option>
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1.5">Avatar</label>
            <div class="flex flex-wrap gap-1.5 bg-[#1e1f22] p-2 rounded">
              ${AVATAR_EMOJIS.map(e => `
                <button type="button" onclick="document.getElementById('prof-emoji-val').value='${e}'; showToast('Avatar ${e} selecionado')" class="w-8 h-8 rounded hover:bg-[#313338] text-lg cursor-pointer">${e}</button>
              `).join('')}
            </div>
            <input type="hidden" id="prof-emoji-val" value="${escapeHtml(state.currentUser.emoji)}" />
          </div>
          <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3">
            <label class="flex items-center justify-between gap-2 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">Entrar automaticamente ao abrir o site</p>
                <p class="text-[11px] text-[#949ba4]">Desmarque para sempre parar na tela de login</p>
              </div>
              <input id="prof-auto-login" type="checkbox" ${autoLoginChecked ? 'checked' : ''} onchange="setAutoLoginPreference(this.checked)" class="w-4 h-4 accent-[#5865f2] cursor-pointer" />
            </label>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#26272d]">
            <div class="flex items-center gap-1.5">
              <button type="button" onclick="switchAccountKeepSaved()" class="px-3 py-2 rounded bg-[#383a40] hover:bg-[#43464d] text-white text-xs font-semibold cursor-pointer transition">Trocar Conta</button>
              <button type="button" onclick="logoutUser()" class="px-3 py-2 rounded bg-[#f23f43]/15 hover:bg-[#f23f43] text-[#f23f43] hover:text-white text-xs font-semibold cursor-pointer transition">Sair</button>
            </div>
            <button type="submit" class="px-4 py-2 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">Salvar</button>
          </div>
        </form>
      ` : `
        <div class="space-y-3">
          <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3 space-y-2.5">
            <div>
              <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">🎙️ Dispositivo de Entrada</label>
              <select id="audio-device-select" onchange="updateAudioPrefDevice(this.value)" class="w-full bg-[#1e1f22] text-white rounded px-2.5 py-2 text-xs outline-none focus:ring-2 focus:ring-[#5865f2]">
                <option value="default">Padrão do Sistema</option>
              </select>
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="text-[11px] text-[#949ba4]">Teste de captação (fale para ver o nível):</span>
                <button id="btn-mic-loopback" type="button" onclick="toggleMicLoopbackTest()" class="px-3 py-1.5 rounded bg-[#383a40] hover:bg-[#5865f2] text-white text-xs font-semibold cursor-pointer transition">🎧 Ouvir Minha Voz</button>
              </div>
              <div class="relative w-full h-3 bg-[#1e1f22] rounded-full overflow-hidden border border-[#35373c]">
                <div id="audio-settings-meter" class="h-full bg-[#23a55a] transition-all duration-75" style="width: 0%"></div>
                <div id="audio-gate-threshold-marker" title="Linha de corte do Noise Gate" class="absolute inset-y-0 w-0.5 bg-[#f0b232]" style="left: ${gateMarkerPct}%"></div>
              </div>
            </div>
          </div>

          <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3 space-y-1.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-white">🔊 Volume / Ganho do Microfone</span>
              <span id="lbl-audio-micGain" class="text-xs font-mono font-bold text-[#949cf7]">${state.audioPrefs.micGain}%</span>
            </div>
            <input type="range" min="20" max="200" step="5" value="${state.audioPrefs.micGain}" oninput="updateAudioPrefSlider('micGain', this.value)" class="w-full accent-[#5865f2] cursor-pointer" />
            <p class="text-[10px] text-[#949ba4]">Acima de 100% amplifica sua voz caso seu microfone seja baixo.</p>
          </div>

          <div class="bg-[#232428] border border-[#35373c] rounded-lg divide-y divide-[#313338]">
            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">🔇 Supressão de Ruído</p>
                <p class="text-[11px] text-[#949ba4]">Remove chiados constantes, ventilador e ruído ambiente</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.noiseSuppression ? 'checked' : ''} onchange="updateAudioPrefToggle('noiseSuppression', this.checked)" class="w-4 h-4 accent-[#23a55a] cursor-pointer shrink-0" />
            </label>

            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">✨ Voz Nítida Estúdio (Filtro + Compressor)</p>
                <p class="text-[11px] text-[#949ba4]">Corta graves abafados (&lt;90Hz) e nivela gritos e sussurros</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.voiceClarity ? 'checked' : ''} onchange="updateAudioPrefToggle('voiceClarity', this.checked)" class="w-4 h-4 accent-[#23a55a] cursor-pointer shrink-0" />
            </label>

            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">🔁 Cancelamento de Eco</p>
                <p class="text-[11px] text-[#949ba4]">Impede que a voz dos amigos retorne pelo seu microfone</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.echoCancellation ? 'checked' : ''} onchange="updateAudioPrefToggle('echoCancellation', this.checked)" class="w-4 h-4 accent-[#23a55a] cursor-pointer shrink-0" />
            </label>

            <label class="flex items-center justify-between gap-3 p-3 cursor-pointer select-none">
              <div>
                <p class="text-xs font-semibold text-white">🎚️ Controle Automático de Ganho (AGC)</p>
                <p class="text-[11px] text-[#949ba4]">Ajusta automaticamente o volume do hardware pelo navegador</p>
              </div>
              <input type="checkbox" ${state.audioPrefs.autoGainControl ? 'checked' : ''} onchange="updateAudioPrefToggle('autoGainControl', this.checked)" class="w-4 h-4 accent-[#23a55a] cursor-pointer shrink-0" />
            </label>

            <div class="p-3 space-y-2">
              <label class="flex items-center justify-between gap-3 cursor-pointer select-none">
                <div>
                  <p class="text-xs font-semibold text-white">⌨️ Noise Gate (Corte de Teclado / Respiração)</p>
                  <p class="text-[11px] text-[#949ba4]">Silencia totalmente o microfone abaixo da linha amarela</p>
                </div>
                <input type="checkbox" ${state.audioPrefs.noiseGate ? 'checked' : ''} onchange="updateAudioPrefToggle('noiseGate', this.checked)" class="w-4 h-4 accent-[#23a55a] cursor-pointer shrink-0" />
              </label>
              <div class="pt-1">
                <div class="flex items-center justify-between text-[11px] text-[#b5bac1] mb-1">
                  <span>Sensibilidade do corte (linha amarela)</span>
                  <span id="lbl-audio-gateThreshold" class="font-mono font-bold text-[#f0b232]">${state.audioPrefs.gateThreshold}</span>
                </div>
                <input type="range" min="4" max="38" step="1" value="${state.audioPrefs.gateThreshold}" oninput="updateAudioPrefSlider('gateThreshold', this.value)" class="w-full accent-[#f0b232] cursor-pointer" />
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between pt-2 border-t border-[#26272d]">
            <button type="button" onclick="resetAudioPrefsDefault()" class="px-3 py-2 rounded bg-[#383a40] hover:bg-[#43464d] text-white text-xs font-semibold cursor-pointer">↺ Restaurar Padrão</button>
            <button type="button" onclick="closeModal()" class="px-4 py-2 rounded bg-[#23a55a] hover:bg-[#1a8245] text-white text-xs font-semibold cursor-pointer">Concluir</button>
          </div>
        </div>
      `}
    </div>
  `, 'max-w-lg');

  if (isAudioTab) {
    setTimeout(() => window.startAudioSettingsMeter(false), 100);
  }
};

export const handleSaveProfile = async (e) => {
  e.preventDefault();
  if (!state.currentUser) return;
  const name = document.getElementById('prof-name').value.trim();
  const status = document.getElementById('prof-status').value;
  const emoji = document.getElementById('prof-emoji-val').value;
  const autoLoginEl = document.getElementById('prof-auto-login');
  if (!name) return;

  state.currentUser.name = name;
  state.currentUser.status = status;
  state.currentUser.emoji = emoji;

  if (autoLoginEl) {
    window.setAutoLoginPreference(autoLoginEl.checked);
  }

  if (state.isCloudReady) {
    await updateDoc(docPath('users', normUser(state.currentUser.username)), { name, status, emoji });
  }
  renderMeBar();
  renderMembers();
  window.closeModal();
  showToast('Perfil atualizado!');
};

export const openCreateServerModal = () => {
  openModal(`
    <form onsubmit="handleCreateServer(event)" class="p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-lg font-bold text-white">Criar Novo Servidor</h3>
        <button type="button" onclick="closeModal()" class="text-[#949ba4] hover:text-white cursor-pointer">✕</button>
      </div>
      <div class="flex gap-2">
        <div class="w-20">
          <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">Ícone</label>
          <input id="new-srv-icon" type="text" maxlength="2" value="🚀" class="w-full bg-[#1e1f22] text-white text-center text-xl rounded px-2 py-2 outline-none" />
        </div>
        <div class="flex-1">
          <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">Nome do Servidor</label>
          <input id="new-srv-name" type="text" required maxlength="30" placeholder="Ex: Squad Ranked" class="w-full bg-[#1e1f22] text-white rounded px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#5865f2]" />
        </div>
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="px-3 py-2 text-xs text-[#b5bac1] hover:text-white cursor-pointer">Cancelar</button>
        <button type="submit" class="px-4 py-2 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">Criar Servidor</button>
      </div>
    </form>
  `);
};

export const handleCreateServer = async (e) => {
  e.preventDefault();
  const name = document.getElementById('new-srv-name').value.trim();
  const icon = document.getElementById('new-srv-icon').value.trim() || '💬';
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
        <h3 class="text-lg font-bold text-white">Criar Canal de ${type === 'voice' ? 'Voz' : 'Texto'}</h3>
        <button type="button" onclick="closeModal()" class="text-[#949ba4] hover:text-white cursor-pointer">✕</button>
      </div>
      <div>
        <label class="block text-[11px] font-bold uppercase text-[#b5bac1] mb-1">Nome do Canal</label>
        <input id="new-ch-name" type="text" required maxlength="25" placeholder="${type === 'voice' ? 'Ex: Squad 2' : 'Ex: estrategias'}" class="w-full bg-[#1e1f22] text-white rounded px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#5865f2]" />
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" onclick="closeModal()" class="px-3 py-2 text-xs text-[#b5bac1] hover:text-white cursor-pointer">Cancelar</button>
        <button type="submit" class="px-4 py-2 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">Criar Canal</button>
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

export const openImageLightbox = (src) => {
  openModal(`
    <div class="bg-black p-2 flex flex-col items-center">
      <img src="${src}" class="max-h-[80vh] max-w-full rounded" />
      <button type="button" onclick="closeModal()" class="mt-2 px-4 py-1.5 rounded bg-[#313338] text-white text-xs cursor-pointer">Fechar</button>
    </div>
  `);
};
