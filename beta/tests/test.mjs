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

// ===================================================== Sala de cinema (telão)
const CS = await M('cinemaSync.js');
const CIN = await M('cinema.js');
const ROOMS = await M('rooms.js');
CIN.initCinema();

test('cinema: Opus estéreo e bitrate alto no SDP, sem mexer no resto', () => {
  const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1;stereo=0\r\na=rtpmap:0 PCMU/8000\r\n';
  const out = CS.preferStereoOpus(sdp);
  assert.match(out, /a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=192000\r\n/);
  assert.doesNotMatch(out, /stereo=0/);
  assert.match(out, /a=rtpmap:0 PCMU\/8000/);
  assert.equal(CS.preferStereoOpus('v=0\r\n'), 'v=0\r\n');
});

test('cinema: comandos inválidos são descartados', () => {
  assert.equal(CS.normalizeCommand({ id: 'x', action: 'rm -rf' }), null);
  assert.equal(CS.normalizeCommand({ id: 'x', action: 'seek', value: -5 }), null);
  assert.equal(CS.normalizeCommand({ id: 'x', action: 'skip', value: 9999 }), null);
  assert.equal(CS.normalizeCommand({ id: 'x', action: 'open', value: 'javascript:alert(1)' }), null);
  assert.equal(CS.normalizeCommand({ action: 'play' }), null);
  assert.deepEqual(CS.normalizeCommand({ id: 'a', action: 'skip', value: -10, by: 'ana', byName: 'Ana' }), { id: 'a', action: 'skip', value: -10, by: 'ana', byName: 'Ana' });
});

test('cinema: aviso do telão em português', () => {
  assert.equal(CS.describeCommand({ action: 'skip', value: -10, byName: 'Ana' }), 'Ana voltou 10s');
  assert.equal(CS.describeCommand({ action: 'toggle', result: 'pause', byName: 'Rafa' }), 'Rafa pausou');
  assert.equal(CS.describeCommand({ action: 'seek', value: 3725, byName: 'Bia' }), 'Bia pulou para 1:02:05');
});

test('cinema: posição estimada entre as atualizações do transmissor', () => {
  assert.equal(CS.estimatePosition({ position: 100, paused: true }, 0, 50_000), 100);
  assert.equal(CS.estimatePosition({ position: 100, paused: false }, 1_000, 6_000), 105);
  assert.equal(CS.estimatePosition({ position: 100, paused: false, duration: 102 }, 1, 60_000), 102);
});

test('cinema: qualidade do telão (30 fps, 1080p até 4 pessoas)', () => {
  assert.deepEqual(CS.cinemaQualityPlan({ peers: 3, rtt: 40 }).height, 1080);
  assert.equal(CS.cinemaQualityPlan({ peers: 3, rtt: 40 }).fps, 30);
  assert.equal(CS.cinemaQualityPlan({ peers: 6, rtt: 40 }).height, 720);
  assert.equal(CS.cinemaQualityPlan({ peers: 6, res: '1080' }).height, 1080);
});

test('cinema: criar sala de cinema já vem com chat e Telão', async () => {
  resetState();
  state.currentUser = { username: 'ana', name: 'Ana', isAdmin: true };
  w.closeModal = () => {};
  ROOMS.openCreateServerModal();
  document.getElementById('new-srv-name').value = 'Cineminha';
  document.querySelector('input[name="new-srv-kind"][value="cinema"]').checked = true;
  await ROOMS.handleCreateServer({ preventDefault() {} });
  const srv = Object.values(state.serversMap).find(s => s.name === 'Cineminha');
  assert.equal(srv.kind, 'cinema');
  assert.deepEqual(srv.channels.map(c => [c.type, c.kind || '']), [['text', ''], ['voice', 'cinema']]);
});

function setupCinemaRoom(meName, streamer) {
  resetState();
  CIN.syncCinemaSubscription(); // sai do telão anterior: cada teste entra do zero
  state.isCloudReady = true;
  state.currentUser = { username: meName, name: meName.toUpperCase() };
  state.serversMap = { srv: { id: 'srv', name: 'Cine', kind: 'cinema', channels: [{ id: 'ch', type: 'text', name: 'chat' }, { id: 'vc', type: 'voice', name: 'Telão', kind: 'cinema' }] } };
  state.activeServerId = 'srv';
  state.connectedVoiceChannelId = 'vc';
  state.connectedVoiceServerId = 'srv';
  state.watchingStreamId = 'x'; // evita abrir a transmissão automaticamente no teste
  state.isSharingScreen = streamer === meName;
  state.voiceStatesMap = {
    [meName]: { username: meName, channelId: 'vc', serverId: 'srv', isStreaming: streamer === meName },
    [streamer]: { username: streamer, name: streamer.toUpperCase(), channelId: 'vc', serverId: 'srv', isStreaming: true }
  };
  CIN.syncCinemaSubscription();
  return globalThis.__snap['artifacts/fubascord-prod-v1/public/data/cinema/srv__vc'];
}

test('cinema: quem assiste manda o comando para quem projeta', async () => {
  const snap = setupCinemaRoom('bia', 'ana');
  assert.equal(CIN.cinemaHost(), 'ana');
  snap({ exists: () => true, data: () => ({ host: 'ana', hostHasExt: true, status: { hasVideo: true, position: 60, duration: 7200, paused: false } }) });
  globalThis.__writes.length = 0;
  await CIN.cinemaCommand('skip', -10);
  const w1 = globalThis.__writes.find(x => x.path.endsWith('cinema/srv__vc') && x.data.cmd);
  assert.equal(w1.data.cmd.action, 'skip');
  assert.equal(w1.data.cmd.value, -10);
  assert.equal(w1.data.cmd.to, 'ana');
  assert.equal(w1.data.cmd.by, 'bia');
});

test('cinema: sem extensão no transmissor, o comando não é mandado', async () => {
  const snap = setupCinemaRoom('bia', 'ana');
  snap({ exists: () => true, data: () => ({ host: 'ana', hostHasExt: false, status: null }) });
  globalThis.__writes.length = 0;
  await CIN.cinemaCommand('toggle');
  assert.equal(globalThis.__writes.filter(x => x.data?.cmd).length, 0);
});

test('cinema: quem projeta executa o comando novo na extensão e ignora o antigo', async () => {
  const sent = [];
  const origPost = w.postMessage.bind(w);
  w.postMessage = (msg, origin) => { if (msg?.source === 'fubascord-page') sent.push(msg); else origPost(msg, origin); };
  try {
    const snap = setupCinemaRoom('ana', 'ana');
    w.dispatchEvent(new w.MessageEvent('message', { data: { source: 'fubascord-ext', type: 'ready', version: '1.0.0' }, source: w }));
    w.dispatchEvent(new w.MessageEvent('message', { data: { source: 'fubascord-ext', type: 'status', hasVideo: true, position: 30, duration: 5000, paused: false }, source: w }));
    const old = { id: 'velho', action: 'pause', by: 'bia', byName: 'Bia', to: 'ana' };
    snap({ exists: () => true, data: () => ({ host: 'ana', cmd: old }) });
    assert.equal(sent.filter(m => m.type === 'command').length, 0, 'comando de antes de eu entrar não roda');
    globalThis.__writes.length = 0;
    snap({ exists: () => true, data: () => ({ host: 'ana', cmd: { id: 'novo', action: 'toggle', by: 'bia', byName: 'Bia', to: 'ana' } }) });
    const cmds = sent.filter(m => m.type === 'command');
    assert.deepEqual(cmds.map(c => c.action), ['pause']);
    const la = globalThis.__writes.find(x => x.data?.lastAction);
    assert.equal(la.data.lastAction.result, 'pause');
    assert.equal(document.getElementById('cinema-notice').textContent, 'Bia pausou');
    // O mesmo comando chegando de novo não roda duas vezes
    snap({ exists: () => true, data: () => ({ host: 'ana', cmd: { id: 'novo', action: 'toggle', by: 'bia', byName: 'Bia', to: 'ana' } }) });
    assert.equal(sent.filter(m => m.type === 'command').length, 1);
    // "Abrir" só aceita streaming/YouTube
    snap({ exists: () => true, data: () => ({ host: 'ana', cmd: { id: 'mal', action: 'open', value: 'https://golpe.example/x', by: 'bia', to: 'ana' } }) });
    assert.equal(sent.filter(m => m.type === 'command').length, 1);
  } finally {
    w.postMessage = origPost;
    state.isSharingScreen = false;
  }
});

test('cinema: controle remoto aceita só cliques, rolagem, texto e teclas conhecidas', () => {
  assert.deepEqual(CS.normalizeInput({ kind: 'click', x: 0.5, y: 0.25 }), { id: '', kind: 'click', x: 0.5, y: 0.25, double: false });
  assert.equal(CS.normalizeInput({ kind: 'click', x: 1.5, y: 0 }), null);
  assert.equal(CS.normalizeInput({ kind: 'key', key: 'F12' }), null);
  assert.equal(CS.normalizeInput({ kind: 'eval', code: 'x' }), null);
  assert.equal(CS.normalizeInput({ kind: 'text', text: 'a'.repeat(500) }).text.length, 200);
  assert.equal(CS.normalizeInput({ kind: 'wheel', x: 0.5, y: 0.5, dy: 99999 }).dy, 3000);
});

test('cinema: clique no vídeo vira fração da aba, descontando as faixas pretas', () => {
  const rect = { left: 0, top: 0, width: 1000, height: 1000 }; // vídeo 16:9 numa caixa quadrada
  assert.deepEqual(CS.videoFraction(500, 500, rect, 1600, 900), { x: 0.5, y: 0.5 });
  assert.equal(CS.videoFraction(500, 100, rect, 1600, 900), null); // clicou na faixa preta
});

test('cinema: quem projeta repassa os cliques da roda e descarta os antigos', () => {
  const sent = [];
  const origPost = w.postMessage.bind(w);
  w.postMessage = (msg, origin) => { if (msg?.source === 'fubascord-page') sent.push(msg); else origPost(msg, origin); };
  try {
    setupCinemaRoom('ana', 'ana');
    w.dispatchEvent(new w.MessageEvent('message', { data: { source: 'fubascord-ext', type: 'ready' }, source: w }));
    const inputCb = globalThis.__snap['artifacts/fubascord-prod-v1/public/data/cinemaInput'];
    assert.ok(inputCb, 'quem projeta escuta os cliques');
    const docs = (list) => ({ docChanges: () => list.map(([id, data]) => ({ type: 'added', doc: { id, data: () => data } })) });
    inputCb(docs([['velho', { kind: 'click', x: 0.1, y: 0.1, to: 'ana', room: 'srv__vc', by: 'bia', byName: 'Bia' }]]));
    assert.equal(sent.filter(m => m.type === 'input').length, 0);
    globalThis.__writes.length = 0;
    inputCb(docs([
      ['b', { kind: 'text', text: 'Duna', to: 'ana', room: 'srv__vc', by: 'bia', byName: 'Bia', at: 2 }],
      ['a', { kind: 'click', x: 0.5, y: 0.5, to: 'ana', room: 'srv__vc', by: 'bia', byName: 'Bia', at: 1 }],
      ['c', { kind: 'click', x: 0.5, y: 0.5, to: 'rafa', room: 'srv__vc', by: 'bia', at: 3 }],
      ['d', { kind: 'eval', to: 'ana', room: 'srv__vc', by: 'bia', at: 4 }]
    ]));
    const inputs = sent.filter(m => m.type === 'input');
    assert.deepEqual(inputs.map(m => m.input.kind), ['click', 'text'], 'na ordem, só os meus e só os válidos');
    assert.equal(inputs[0].byName, 'Bia');
    assert.ok(globalThis.__writes.some(x => x.op === 'deleteDoc' && x.path.endsWith('cinemaInput/a')), 'apaga depois de usar');
  } finally {
    w.postMessage = origPost;
    state.isSharingScreen = false;
  }
});

// ===================================================== Música: MP3 e votação do vídeo
globalThis.Audio ??= w.Audio;
const MUSIC = await M('music.js');
const mp3 = (id) => ({ id, fileId: 'f-abc-' + id, chunks: 1, duration: 100, title: id });
const yt = (id) => ({ id, videoId: 'dQw4w9WgXcQ', title: id });

test('música: com o vídeo desligado, toca o MP3 e deixa o YouTube esperando', () => {
  const r = MUSIC.settleQueue({ queue: [yt('y1'), mp3('m1'), yt('y2')], current: null, videoOn: false });
  assert.equal(r.current.id, 'm1');
  assert.deepEqual(r.queue.map(q => q.id), ['y1', 'y2']);
});

test('música: só YouTube na fila e vídeo desligado não toca nada', () => {
  const r = MUSIC.settleQueue({ queue: [yt('y1')], current: null, videoOn: false });
  assert.equal(r.current, null);
  assert.equal(r.queue.length, 1);
});

test('música: desligar o vídeo devolve a atual do YouTube para a fila', () => {
  const r = MUSIC.settleQueue({ queue: [mp3('m1')], current: { ...yt('y1'), startedAt: 5 }, videoOn: false });
  assert.equal(r.current.id, 'm1');
  assert.deepEqual(r.queue, [yt('y1')]);
});

test('música: ativar o vídeo não interrompe o MP3 que está tocando', () => {
  const cur = { ...mp3('m1'), startedAt: 5 };
  const r = MUSIC.settleQueue({ queue: [yt('y1')], current: cur, videoOn: true });
  assert.deepEqual(r.current, cur);
  assert.equal(r.queue.length, 1);
});

test('música: MP3 vai em pedaços para a nuvem, volta igual e é apagado', async () => {
  resetState(); state.isCloudReady = true;
  const FILES = await M('musicFiles.js');
  const origAudio = globalThis.Audio, oc = URL.createObjectURL, or = URL.revokeObjectURL;
  globalThis.Audio = class { duration = 120; set src(_v) { queueMicrotask(() => this.onloadedmetadata()); } };
  let lastBlob = null;
  URL.createObjectURL = (b) => { lastBlob = b; return 'blob:teste'; };
  URL.revokeObjectURL = () => {};
  try {
    const bytes = new Uint8Array(2 * 1024 * 1024).map((_, i) => i % 251);
    const item = await FILES.uploadMp3(new Blob([bytes], { type: 'audio/mpeg' }));
    assert.equal(item.chunks, 3);
    assert.equal(item.duration, 120);
    const writes = globalThis.__writes.filter(x => x.op === 'setDoc' && x.path.includes('/musicFiles/'));
    assert.equal(writes.length, 3);
    assert.ok(writes.every(x => x.data.data.toUint8Array().length < 1000000), 'cada pedaço cabe em um documento');
    for (const x of writes) globalThis.__docs[x.path] = x.data;
    FILES.finishUpload(item.fileId);
    FILES.pruneMp3Cache([]);
    lastBlob = null;
    await FILES.loadMp3(item);
    assert.deepEqual(new Uint8Array(await lastBlob.arrayBuffer()), bytes);
    FILES.deleteMp3(item);
    assert.equal(globalThis.__writes.filter(x => x.op === 'deleteDoc' && x.path.includes('/musicFiles/')).length, 3);
    await assert.rejects(FILES.loadMp3({ fileId: 'f-nao-existe', chunks: 1 }), { code: 'missing' });
  } finally {
    globalThis.Audio = origAudio; URL.createObjectURL = oc; URL.revokeObjectURL = or; resetState();
  }
});
