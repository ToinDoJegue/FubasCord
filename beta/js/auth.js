// =========================================================================
// AUTENTICAÇÃO, CONTAS, SESSÃO SALVA E LOGIN AUTOMÁTICO
// =========================================================================
import { AVATAR_EMOJIS, AVATAR_COLORS, DEFAULT_INVITE_CODE } from './config.js';
import { state } from './state.js';
import { normUser, sanitizeUsername, hashPassword, showToast, applyRegistrationLockUI, escapeHtml, paintAvatarEl, applyTheme } from './utils.js';
import { colPath, docPath, setDoc, getDoc, getDocs, updateDoc, deleteDoc, query, limit } from './firebase.js';
import { loadUserAudioPrefs } from './audio.js';
import { renderAll } from './ui.js';

export function renderAuthPickers() {
  const nick = document.getElementById('reg-name')?.value || '';
  const letter = (Array.from(nick.trim())[0] || '?').toUpperCase();
  document.getElementById('reg-emoji-picker').innerHTML = `
    <div class="flex items-center gap-2.5">
      <div style="background:${state.selectedRegColor}" class="w-9 h-9 rounded-full flex items-center justify-center font-display font-bold text-white">${escapeHtml(letter)}</div>
      <span class="text-xs text-[#8f96b8] leading-tight">Inicial do apelido.<br>Foto você coloca no perfil.</span>
    </div>`;
  document.getElementById('reg-color-picker').innerHTML = AVATAR_COLORS.map(c => `
    <button type="button" onclick="selectRegColor('${c}')" style="background:${c}" aria-label="Cor ${c}" class="w-5 h-5 rounded-full cursor-pointer transition ${state.selectedRegColor === c ? 'ring-2 ring-offset-2 ring-offset-[#0f1326] ring-white' : 'opacity-70 hover:opacity-100'}"></button>
  `).join('');
}

export const selectRegEmoji = (e) => { state.selectedRegEmoji = e; renderAuthPickers(); };
export const selectRegColor = (c) => { state.selectedRegColor = c; renderAuthPickers(); };

export const switchAuthTab = (tab) => {
  const isLogin = tab === 'login';
  document.getElementById('form-login').classList.toggle('hidden', !isLogin);
  document.getElementById('form-register').classList.toggle('hidden', isLogin);
  document.getElementById('tab-login').className = `py-2 text-sm font-semibold rounded-full transition cursor-pointer ${isLogin ? 'bg-[#6f7dff] text-white' : 'text-[#b6bbd6] hover:text-white'}`;
  document.getElementById('tab-register').className = `py-2 text-sm font-semibold rounded-full transition cursor-pointer ${!isLogin ? 'bg-[#6f7dff] text-white' : 'text-[#b6bbd6] hover:text-white'}`;
  if (!isLogin) applyRegistrationLockUI();
};

export const handleRegister = async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('reg-error');
  errEl.classList.add('hidden');

  const hasAnyAdmin = Object.values(state.usersMap).some(u => u && u.isAdmin === true);
  if (hasAnyAdmin && state.securityConfig.registrationsOpen === false) {
    errEl.textContent = 'O administrador fechou novos cadastros neste servidor.';
    errEl.classList.remove('hidden');
    applyRegistrationLockUI();
    return;
  }

  const enteredCode = document.getElementById('reg-invite-code').value.trim().toUpperCase();
  const expectedCode = (state.securityConfig.inviteCode || DEFAULT_INVITE_CODE).toUpperCase();
  if (enteredCode !== expectedCode) {
    errEl.textContent = 'Código de convite inválido! Peça o código secreto ao Admin do grupo.';
    errEl.classList.remove('hidden');
    return;
  }

  const name = document.getElementById('reg-name').value.trim();
  const username = sanitizeUsername(document.getElementById('reg-username').value);
  const password = document.getElementById('reg-password').value;

  if (!name || username.length < 2) {
    errEl.textContent = 'Escolha um @usuário válido (mínimo 2 letras/números).';
    errEl.classList.remove('hidden');
    return;
  }

  if (password.length < 4) {
    errEl.textContent = 'A senha precisa ter pelo menos 4 caracteres.';
    errEl.classList.remove('hidden');
    return;
  }

  const passwordHash = await hashPassword(password);
  // Pergunta ao servidor se já existe alguém: a lista local pode ainda não ter carregado
  let isFirstUser = Object.keys(state.usersMap).length === 0;
  if (isFirstUser && state.isCloudReady) {
    const anyUser = await getDocs(query(colPath('users'), limit(1)));
    isFirstUser = anyUser.empty;
  }

  const userData = {
    username,
    name,
    passwordHash,
    emoji: state.selectedRegEmoji,
    color: state.selectedRegColor,
    status: 'online',
    isAdmin: isFirstUser,
    createdAt: Date.now(),
    lastSeen: Date.now()
  };

  if (state.isCloudReady) {
    const uRef = docPath('users', username);
    const existing = await getDoc(uRef);
    if (existing.exists()) {
      errEl.textContent = 'Esse @usuário já está em uso. Escolha outro ou faça login.';
      errEl.classList.remove('hidden');
      return;
    }
    await setDoc(uRef, userData);
  } else {
    if (state.usersMap[username]) {
      errEl.textContent = 'Esse @usuário já existe.';
      errEl.classList.remove('hidden');
      return;
    }
    state.usersMap[username] = userData;
  }

  completeSignIn(userData, true);
  showToast(isFirstUser
    ? `Conta Admin criada! Código de convite ativo: ${expectedCode}`
    : `Conta criada! Bem-vindo ao FubasCord, ${name}!`);
};

export const handleLogin = async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('login-error');
  errEl.classList.add('hidden');

  const username = sanitizeUsername(document.getElementById('login-username').value);
  const password = document.getElementById('login-password').value;
  const passwordHash = await hashPassword(password);

  let foundUser = state.usersMap[username];
  if (!foundUser && state.isCloudReady) {
    const snap = await getDoc(docPath('users', username));
    if (snap.exists()) foundUser = snap.data();
  }

  if (!foundUser) {
    errEl.textContent = 'Usuário não encontrado. Crie uma conta na aba ao lado.';
    errEl.classList.remove('hidden');
    return;
  }

  if (foundUser.passwordHash !== passwordHash) {
    errEl.textContent = 'Senha incorreta. Tente novamente.';
    errEl.classList.remove('hidden');
    return;
  }

  foundUser.username = username;
  foundUser.status = 'online';
  if (state.isCloudReady) {
    await updateDoc(docPath('users', username), { status: 'online', lastSeen: Date.now() });
  }

  const autoLogin = Boolean(document.getElementById('login-auto-signin')?.checked);
  const isFirstDeviceVisit = !localStorage.getItem('fubascord_diag_done');
  completeSignIn(foundUser, isFirstDeviceVisit, autoLogin);
  showToast(`Bem-vindo de volta, ${foundUser.name}!`);
};

export function completeSignIn(user, openChecklist = false, autoLogin = false) {
  const normalized = { ...user, username: normUser(user.username) };
  state.currentUser = normalized;
  state.pendingSavedUser = null;
  state.usersMap[normalized.username] = normalized;
  if (normalized.theme) applyTheme(normalized.theme);
  loadUserAudioPrefs();
  localStorage.setItem('fubascord_session', JSON.stringify({
    username: normalized.username,
    passwordHash: normalized.passwordHash,
    autoLogin: Boolean(autoLogin)
  }));
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  renderAll();

  if (openChecklist) {
    localStorage.setItem('fubascord_diag_done', '1');
    setTimeout(() => window.openDiagnosticsModal(), 300);
  }
}

export function showSavedSessionCard(user) {
  const card = document.getElementById('saved-session-card');
  const av = document.getElementById('saved-session-avatar');
  const nameEl = document.getElementById('saved-session-name');
  const userEl = document.getElementById('saved-session-user');
  if (!card || !user) return;
  paintAvatarEl(av, user);
  nameEl.textContent = user.name || user.username;
  userEl.textContent = `@${normUser(user.username)}`;
  card.classList.remove('hidden');
}

export const continueSavedSession = async () => {
  if (!state.pendingSavedUser) return;
  const u = state.pendingSavedUser;
  const uname = normUser(u.username);
  u.username = uname;
  u.status = 'online';
  if (state.isCloudReady) {
    await updateDoc(docPath('users', uname), { status: 'online', lastSeen: Date.now() }).catch(() => {});
  }
  const autoLogin = Boolean(document.getElementById('login-auto-signin')?.checked);
  completeSignIn(u, false, autoLogin);
  showToast(`Bem-vindo de volta, ${u.name}!`);
};

export const clearSavedSession = () => {
  state.pendingSavedUser = null;
  localStorage.removeItem('fubascord_session');
  const card = document.getElementById('saved-session-card');
  if (card) card.classList.add('hidden');
  showToast('Sessão salva removida.');
};

export async function restoreSavedSession() {
  try {
    const saved = JSON.parse(localStorage.getItem('fubascord_session') || 'null');
    if (!saved || !saved.username) return;
    const uname = sanitizeUsername(saved.username);
    let u = state.usersMap[uname];
    if (!u && state.isCloudReady) {
      const snap = await getDoc(docPath('users', uname));
      if (snap.exists()) u = snap.data();
    }
    if (u && u.passwordHash === saved.passwordHash) {
      u.username = uname;
      if (saved.autoLogin === true) {
        u.status = 'online';
        if (state.isCloudReady) await updateDoc(docPath('users', uname), { status: 'online', lastSeen: Date.now() });
        completeSignIn(u, false, true);
      } else {
        state.pendingSavedUser = u;
        // Pré-logado: a tela de entrada já usa o tema da conta (mesmo que trocado em outro aparelho)
        if (u.theme) applyTheme(u.theme);
        showSavedSessionCard(u);
      }
    }
  } catch (e) {}
}

export const logoutUser = async () => {
  if (state.connectedVoiceChannelId) await window.disconnectVoice();
  if (state.currentUser && state.isCloudReady) {
    const me = normUser(state.currentUser.username);
    await updateDoc(docPath('users', me), { status: 'offline' }).catch(() => {});
    await deleteDoc(docPath('voiceStates', me)).catch(() => {});
  }
  localStorage.removeItem('fubascord_session');
  state.currentUser = null;
  state.pendingSavedUser = null;
  const card = document.getElementById('saved-session-card');
  if (card) card.classList.add('hidden');
  window.closeModal();
  document.getElementById('app').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
  applyRegistrationLockUI();
};

export function isAutoLoginEnabled() {
  try {
    const saved = JSON.parse(localStorage.getItem('fubascord_session') || 'null');
    return Boolean(saved && saved.autoLogin === true);
  } catch (e) {
    return false;
  }
}

export const setAutoLoginPreference = (enabled) => {
  if (!state.currentUser) return;
  try {
    localStorage.setItem('fubascord_session', JSON.stringify({
      username: normUser(state.currentUser.username),
      passwordHash: state.currentUser.passwordHash,
      autoLogin: Boolean(enabled)
    }));
    showToast(enabled
      ? 'Login automático ativado para próximas visitas.'
      : 'Login automático desativado! Na próxima visita vai parar na tela de login.');
  } catch (e) {}
};

export const switchAccountKeepSaved = async () => {
  if (state.connectedVoiceChannelId) await window.disconnectVoice();
  if (state.currentUser && state.isCloudReady) {
    const me = normUser(state.currentUser.username);
    await updateDoc(docPath('users', me), { status: 'offline' }).catch(() => {});
    await deleteDoc(docPath('voiceStates', me)).catch(() => {});
  }
  if (state.currentUser) {
    try {
      localStorage.setItem('fubascord_session', JSON.stringify({
        username: normUser(state.currentUser.username),
        passwordHash: state.currentUser.passwordHash,
        autoLogin: false
      }));
    } catch (e) {}
  }
  state.pendingSavedUser = state.currentUser;
  state.currentUser = null;
  window.closeModal();
  document.getElementById('app').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
  if (state.pendingSavedUser) showSavedSessionCard(state.pendingSavedUser);
  applyRegistrationLockUI();
};
