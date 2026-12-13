// Testes das funções da pasta beta do FubasCord + provas de conceito das falhas
// Rodar (dentro de beta/tests): npm install && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';

import { fileURLToPath } from 'node:url';
const BETA = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const dom = new JSDOM(readFileSync(`${BETA}/index.html`, 'utf8'), { url: 'https://toindojegue.github.io/fubascord/beta/' });
const w = dom.window;
globalThis.window = w;
globalThis.document = w.document;
globalThis.localStorage = w.localStorage;
globalThis.Image = w.Image;
globalThis.CSS = { escape: (s) => String(s).replace(/["\\]/g, '\\$&') };
Object.defineProperty(globalThis, 'navigator', { value: w.navigator, configurable: true });

// Captura o setInterval do heartbeat sem rodar timers de verdade
const intervals = [];
globalThis.setInterval = (fn) => { intervals.push(fn); return intervals.length; };
globalThis.clearInterval = () => {};

const M = (f) => import(new URL(`../js/${f}`, import.meta.url).href);
const { state } = await M('state.js');
const U = await M('utils.js');
const UI = await M('ui.js');
const AUTH = await M('auth.js');
const FB = await M('firebase.js');
const RTC = await M('webrtc.js');
Object.assign(w, { joinVoiceChannel: RTC.joinVoiceChannel, retryWatchStream: RTC.retryWatchStream, closeMobileDrawers: () => {}, openDiagnosticsModal: () => {} });

const resetState = () => {
  state.usersMap = {}; state.serversMap = {}; state.messagesList = []; state.voiceStatesMap = {}; state.rawVoiceStates = {}; state.connectedVoiceServerId = null;
  state.currentUser = null; state.isCloudReady = false; state.connectedVoiceChannelId = null; state.watchingStreamId = null;
  state.activeServerId = 'srv-geral'; state.activeChannelId = 'ch-geral'; state.voiceViewMode = 'text';
  localStorage.clear(); globalThis.__writes.length = 0; globalThis.__docs = {};
};

// ===================================================== 1. Funções puras
test('normUser: apara e põe em minúsculas', () => {
  assert.equal(U.normUser('  ToIn '), 'toin');
  assert.equal(U.normUser(null), '');
});

test('escapeHtml: escapa os 5 caracteres perigosos', () => {
  assert.equal(U.escapeHtml(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
});

test('CORRIGIDO: escapeHtml(0) devolve "0"', () => {
  assert.equal(U.escapeHtml(0), '0');
  assert.equal(U.escapeHtml(null), '');
});

test('jsStr: argumento seguro dentro de onclick (qualquer texto volta igual, sem quebrar o JS)', () => {
  const div = document.createElement('div');
  for (const v of ["x');alert(1);//", 'a"b', 'c\\d', '<img src=x onerror=1>', "O'Neil"]) {
    div.innerHTML = `<button onclick="f(${U.jsStr(v)}, event)"></button>`;
    const code = div.firstChild.getAttribute('onclick');
    let got; new Function('f', 'event', code)((x) => { got = x; }, null);
    assert.equal(got, v);
  }
});

test('formatMessageText: negrito, código, itálico e link', () => {
  assert.match(U.formatMessageText('**oi**'), /<strong[^>]*>oi<\/strong>/);
  assert.match(U.formatMessageText('`x`'), /<code[^>]*>x<\/code>/);
  assert.match(U.formatMessageText('*a*'), /<em[^>]*>a<\/em>/);
  assert.match(U.formatMessageText('veja https://a.com/b'), /<a href="https:\/\/a\.com\/b"/);
});

test('formatMessageText: barra tentativas de XSS no texto', () => {
  const div = document.createElement('div');
  for (const p of ['<img src=x onerror=alert(1)>', 'https://a.com/"onmouseover="alert(1)', 'javascript:alert(1)', '**<script>x</script>**', '`<svg onload=1>`']) {
    div.innerHTML = U.formatMessageText(p);
    assert.equal(div.querySelectorAll('[onerror],[onmouseover],[onload],script,svg').length, 0, p);
    div.querySelectorAll('a').forEach(a => assert.match(a.getAttribute('href'), /^https?:\/\//));
  }
});

test('CORRIGIDO: pontuação no fim fica fora do link', () => {
  const html = U.formatMessageText('abre https://a.com/x. e (https://b.com/y) ok https://c.com/a.b');
  assert.match(html, /href="https:\/\/a\.com\/x"[^>]*>https:\/\/a\.com\/x<\/a>\./);
  assert.match(html, /href="https:\/\/b\.com\/y"[^>]*>https:\/\/b\.com\/y<\/a>\)/);
  assert.match(html, /href="https:\/\/c\.com\/a\.b"/);
});

test('formatBytesCompact', () => {
  assert.equal(U.formatBytesCompact(512), '512 B');
  assert.equal(U.formatBytesCompact(2048), '2.0 KB');
  assert.equal(U.formatBytesCompact(3 * 1048576), '3.00 MB');
});

test('hashPassword: determinístico e igual a SHA-256("fubascord_salt_" + senha)', async () => {
  const h = await U.hashPassword('abc');
  assert.equal(h, createHash('sha256').update('fubascord_salt_abc').digest('hex'));
});

test('regras de sala: privada só para dono e convidados; admin gerencia pública', () => {
  resetState();
  const priv = { id: 's1', visibility: 'private', ownerId: 'dono', members: ['Amigo'] };
  state.currentUser = { username: 'estranho' };
  assert.equal(U.canSeeServer(priv), false);
  state.currentUser = { username: 'amigo' };
  assert.equal(U.canSeeServer(priv), true);
  assert.equal(U.canManageServer(priv), false);
  state.currentUser = { username: 'dono' };
  assert.equal(U.canManageServer(priv), true);
  state.currentUser = { username: 'adm', isAdmin: true };
  assert.equal(U.canManageServer({ id: 'p' }), true);
});

test('canAccessVoice: roda restrita por cargo', () => {
  resetState();
  const srv = { id: 's', memberRoles: { ana: 'role-a' } };
  const ch = { id: 'v', allowedRoles: ['role-a'] };
  state.currentUser = { username: 'ana' };
  assert.equal(U.canAccessVoice(srv, ch), true);
  state.currentUser = { username: 'bia' };
  assert.equal(U.canAccessVoice(srv, ch), false);
});

test('roomPhotoSrc: só aceita data URL de imagem válida', () => {
  assert.equal(U.roomPhotoSrc({ photo: 'javascript:alert(1)' }), '');
  assert.equal(U.roomPhotoSrc({ photo: 'data:image/png;base64,AAAA" onerror="x' }), '');
  assert.equal(U.roomPhotoSrc({ photo: 'data:image/gif;base64,AAAA' }), 'data:image/gif;base64,AAAA');
});

// ===================================================== 2. Provas de conceito de segurança
function renderOneMessage(extra) {
  resetState();
  state.currentUser = { username: 'vitima', name: 'Vítima' };
  state.usersMap = { vitima: state.currentUser };
  state.messagesList = [{ id: 'm1', channelId: 'ch-geral', authorId: 'atacante', authorName: 'A', text: 'oi', timestamp: Date.now(), ...extra }];
  UI.renderMessages();
  return document.getElementById('messages-container');
}

test('CORRIGIDO XSS: "image" inválido não é desenhado; válido aparece', () => {
  let c = renderOneMessage({ image: 'x" onerror="alert(document.cookie)' });
  assert.equal(c.querySelector('img[onerror]'), null);
  assert.equal(c.querySelector('img[alt="Imagem enviada"]'), null);
  c = renderOneMessage({ image: 'data:image/jpeg;base64,AAAA' });
  assert.equal(c.querySelector('img[alt="Imagem enviada"]').getAttribute('onclick'), 'openImageLightbox(this.src)');
});

test('CORRIGIDO XSS: reação fora da lista é ignorada; 👍 continua aparecendo', () => {
  const c = renderOneMessage({ reactions: { '<img src=x onerror=alert(1)>': ['atacante'], '👍': ['bia'] } });
  assert.equal(c.querySelector('img[onerror]'), null);
  assert.match(c.textContent, /👍\s*1/);
});

test('CORRIGIDO XSS: @usuário com aspas não escapa do onclick', () => {
  resetState();
  const evil = "x');alert(1);//";
  state.usersMap = { [evil]: { username: evil, name: 'Mal', status: 'online' } };
  UI.renderMembers();
  const code = document.querySelector('#members-drawer .more-btn').getAttribute('onclick');
  let got; new Function('openMemberMenu', 'event', code)((x) => { got = x; }, null);
  assert.equal(got, evil);
});

test('CORRIGIDO: @usuário com aspas não quebra o data-speaking-avatar', () => {
  resetState();
  const evil = 'x" onmouseover="alert(1)';
  state.usersMap = { [evil]: { username: evil, name: 'Mal', status: 'online' } };
  UI.renderMembers();
  assert.equal(document.querySelector('#members-drawer [onmouseover]'), null);
  assert.ok(document.querySelector(`[data-speaking-avatar="${CSS.escape(evil)}"]`));
});

test('AINDA ABERTO (precisa do Firebase Auth): login com o hash público (pass-the-hash) vira admin sem senha', async () => {
  resetState();
  const adminHash = await U.hashPassword('senha-secreta-do-admin');
  // Isto é o que qualquer visitante recebe pela coleção "users"
  state.usersMap = { dono: { username: 'dono', name: 'Dono', isAdmin: true, passwordHash: adminHash } };
  localStorage.setItem('fubascord_session', JSON.stringify({ username: 'dono', passwordHash: adminHash, autoLogin: true }));
  await AUTH.restoreSavedSession();
  assert.equal(state.currentUser?.username, 'dono');
  assert.equal(U.isCurrentUserAdmin(), true);
});

test('AINDA ABERTO (precisa do Firebase Auth): hash sem salt individual e rápido — senha de 6 dígitos quebra em segundos', () => {
  const alvo = createHash('sha256').update('fubascord_salt_' + '482913').digest('hex');
  const t0 = Date.now();
  let achada = null;
  for (let i = 0; i < 1_000_000 && !achada; i++) {
    const s = String(i).padStart(6, '0');
    if (createHash('sha256').update('fubascord_salt_' + s).digest('hex') === alvo) achada = s;
  }
  const seg = (Date.now() - t0) / 1000;
  console.log(`   senha achada: ${achada} em ${seg.toFixed(1)} s, num só núcleo de CPU`);
  assert.equal(achada, '482913');
});

test('CORRIGIDO: cadastro recusa senha curta mesmo chamando a função direto', async () => {
  resetState();
  document.getElementById('reg-invite-code').value = 'FUBA2026';
  document.getElementById('reg-name').value = 'Teste';
  document.getElementById('reg-username').value = 'teste';
  document.getElementById('reg-password').value = '';
  state.usersMap = { outro: { username: 'outro' } };
  await AUTH.handleRegister({ preventDefault() {} });
  assert.equal(state.currentUser, null);
  assert.match(document.getElementById('reg-error').textContent, /4 caracteres/);
});

test('CORRIGIDO: lista local vazia mas servidor com usuários → novato NÃO vira admin', async () => {
  resetState();
  state.isCloudReady = true;
  globalThis.__docs['artifacts/fubascord-prod-v1/public/data/users/dono'] = { username: 'dono', isAdmin: true };
  document.getElementById('reg-invite-code').value = 'FUBA2026';
  document.getElementById('reg-name').value = 'Novato';
  document.getElementById('reg-username').value = 'novato';
  document.getElementById('reg-password').value = '123456';
  // usersMap vazio = snapshot dos usuários ainda não carregado
  await AUTH.handleRegister({ preventDefault() {} });
  assert.equal(state.currentUser.isAdmin, false);
});

test('primeiro usuário de verdade (banco vazio) continua virando admin', async () => {
  resetState();
  state.isCloudReady = true;
  document.getElementById('reg-invite-code').value = 'FUBA2026';
  document.getElementById('reg-name').value = 'Dono';
  document.getElementById('reg-username').value = 'dono';
  document.getElementById('reg-password').value = '123456';
  await AUTH.handleRegister({ preventDefault() {} });
  assert.equal(state.currentUser.isAdmin, true);
});

// ===================================================== 3. Bugs de funcionamento
test('CORRIGIDO: @usuário com acento — login acha a conta criada', async () => {
  resetState();
  document.getElementById('reg-invite-code').value = 'FUBA2026';
  document.getElementById('reg-name').value = 'João';
  document.getElementById('reg-username').value = 'João';
  document.getElementById('reg-password').value = 'abc123';
  state.usersMap = { outro: { username: 'outro' } };
  await AUTH.handleRegister({ preventDefault() {} });
  const criado = state.currentUser.username;
  assert.equal(criado, 'joo');
  state.currentUser = null;
  document.getElementById('login-username').value = 'João';
  document.getElementById('login-password').value = 'abc123';
  await AUTH.handleLogin({ preventDefault() {} });
  assert.equal(state.currentUser?.username, 'joo');
});

test('CORRIGIDO: heartbeat grava o serverId da sala em que estou na voz', async () => {
  resetState();
  state.isCloudReady = true;
  state.currentUser = { username: 'ana', name: 'Ana' };
  state.connectedVoiceChannelId = 'vc-a';
  state.connectedVoiceServerId = 'srv-a';
  state.activeServerId = 'srv-b'; // entrei na voz na sala A e fui ler o chat da sala B
  intervals.length = 0;
  FB.startPresenceHeartbeat();
  await intervals.at(-1)();
  const w = globalThis.__writes.find(x => x.op === 'setDoc' && x.path.endsWith('voiceStates/ana'));
  assert.equal(w.data.channelId, 'vc-a');
  assert.equal(w.data.serverId, 'srv-a');
});

test('CORRIGIDO: "Assistir" numa live de outra sala abre a sala certa e entra na voz', async () => {
  resetState();
  state.currentUser = { username: 'eu', name: 'Eu' };
  state.serversMap = {
    'srv-a': { id: 'srv-a', channels: [{ id: 'vc-a', type: 'voice', name: 'A' }] },
    'srv-b': { id: 'srv-b', channels: [{ id: 'vc-b', type: 'voice', name: 'B' }] }
  };
  state.activeServerId = 'srv-a';
  state.voiceStatesMap = { bia: { username: 'bia', serverId: 'srv-b', channelId: 'vc-b', isStreaming: true } };
  globalThis.navigator.mediaDevices = { getUserMedia: async () => { throw new Error('sem microfone no teste'); } };
  await RTC.watchMemberStream('bia');
  assert.equal(state.activeServerId, 'srv-b');
  assert.equal(state.connectedVoiceChannelId, 'vc-b');
  assert.equal(state.watchingStreamId, 'bia');
});

test('CORRIGIDO: live em sala privada que não vejo → não marca como assistindo', async () => {
  resetState();
  state.currentUser = { username: 'eu', name: 'Eu' };
  state.serversMap = { 'srv-p': { id: 'srv-p', visibility: 'private', ownerId: 'bia', members: [], channels: [{ id: 'vc-p', type: 'voice' }] } };
  state.voiceStatesMap = { bia: { username: 'bia', serverId: 'srv-p', channelId: 'vc-p', isStreaming: true } };
  await RTC.watchMemberStream('bia');
  assert.equal(state.connectedVoiceChannelId, null);
  assert.equal(state.watchingStreamId, null);
});

test('CORRIGIDO: reação grava só o próprio nome com arrayUnion/arrayRemove', async () => {
  resetState();
  state.isCloudReady = true;
  state.currentUser = { username: 'ana' };
  state.messagesList = [{ id: 'm1', reactions: {} }]; // cópia local antiga: a reação da Bia ainda não chegou
  await UI.toggleReaction('m1', '👍');
  // A função usa a forma updateDoc(ref, campo, valor): o stub recebe o campo em "data" e o valor em "opts"
  let w = globalThis.__writes.find(x => x.op === 'updateDoc');
  assert.deepEqual(w.data.segments, ['reactions', '👍']);
  assert.deepEqual(w.opts, { __op: 'arrayUnion', v: ['ana'] });
  globalThis.__writes.length = 0;
  state.messagesList = [{ id: 'm1', reactions: { '👍': ['ana', 'bia'] } }];
  await UI.toggleReaction('m1', '👍');
  w = globalThis.__writes.find(x => x.op === 'updateDoc');
  assert.deepEqual(w.opts, { __op: 'arrayRemove', v: ['ana'] });
});

test('CORRIGIDO: reação com emoji fora da lista não é gravada', async () => {
  resetState();
  state.isCloudReady = true;
  state.currentUser = { username: 'ana' };
  state.messagesList = [{ id: 'm1', reactions: {} }];
  await UI.toggleReaction('m1', '<img src=x onerror=1>');
  assert.equal(globalThis.__writes.length, 0);
});

test('NOVO: voiceState sem heartbeat por 90 s some da roda (sem depender do relógio do PC)', async () => {
  resetState();
  state.currentUser = { username: 'eu' };
  const t0 = 1_000_000;
  state.rawVoiceStates = { fantasma: { username: 'fantasma', channelId: 'vc' }, vivo: { username: 'vivo', channelId: 'vc' } };
  FB.noteVoicePing('fantasma', 111, t0);
  FB.noteVoicePing('vivo', 222, t0);
  FB.noteVoicePing('vivo', 333, t0 + 80_000); // o "vivo" mandou heartbeat
  FB.rebuildActiveVoiceStates(t0 + 60_000);
  assert.deepEqual(Object.keys(state.voiceStatesMap).sort(), ['fantasma', 'vivo']);
  FB.rebuildActiveVoiceStates(t0 + 100_000);
  assert.deepEqual(Object.keys(state.voiceStatesMap), ['vivo']);
});
