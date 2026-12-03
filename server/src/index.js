import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import * as cookie from 'cookie';

import { pool, query, tx, runSchema } from './db.js';
import * as store from './store.js';
import {
  hashPassword, verifyPassword, legacyPasswordHash, safeEqualHex, sha256Hex,
  newSessionToken, turnRestCredentials, createRateLimiter
} from './security.js';
import {
  UserError, fail, normUser, cleanText, cleanUsername, cleanColor, cleanSymbol, requireSymbol,
  cleanId, cleanImage, cleanStatus, cleanUrl, cleanInviteCode, MAX_IMAGE_CHARS
} from './validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = path.resolve(__dirname, '../../index.html');
const PORT = Number(process.env.PORT || 3000);
const COOKIE_NAME = 'fc_session';
const REMEMBER_MS = 30 * 24 * 3600 * 1000;
const SHORT_SESSION_MS = 24 * 3600 * 1000;
const AVATAR_COLORS = ['#5865f2', '#23a55a', '#f23f43', '#f0b232', '#eb459e', '#00a8fc'];

// ===========================================================================
// HTTP (site + API de login)
// ===========================================================================
const app = express();
app.set('trust proxy', 1); // Easypanel/Traefik fica na frente do app
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self), display-capture=(self)');
  next();
});

const authLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 20 });

function readSessionToken(cookieHeader) {
  if (!cookieHeader) return null;
  return cookie.parse(cookieHeader)[COOKIE_NAME] || null;
}

async function startSession(req, res, userId, remember) {
  const token = newSessionToken();
  await store.createSession(sha256Hex(token), userId, remember ? REMEMBER_MS : SHORT_SESSION_MS);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true, // JavaScript da página não consegue ler o cookie (protege contra roubo por XSS)
    sameSite: 'lax',
    secure: req.secure,
    path: '/',
    ...(remember ? { maxAge: REMEMBER_MS } : {})
  });
}

function asyncRoute(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof UserError) {
        res.status(400).json({ ok: false, error: err.message });
      } else {
        console.error(err);
        res.status(500).json({ ok: false, error: 'Erro interno do servidor.' });
      }
    }
  };
}

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(INDEX_HTML);
});

app.get('/api/health', asyncRoute(async (req, res) => {
  await query('select 1');
  res.json({ ok: true });
}));

app.get('/api/public-status', asyncRoute(async (req, res) => {
  const security = await store.getSecurity();
  const { rows } = await query('select exists(select 1 from users where is_admin) as has_admin');
  res.json({ ok: true, registrationsOpen: security.registrationsOpen !== false, hasAdmin: rows[0].has_admin });
}));

app.get('/api/session', asyncRoute(async (req, res) => {
  const token = readSessionToken(req.headers.cookie);
  const user = token ? await store.getSessionUser(sha256Hex(token)) : null;
  // 200 com ok:false = "não logado" (evita erro vermelho no console a cada visita)
  if (!user) return res.json({ ok: false, loggedIn: false });
  res.json({ ok: true, user: store.toPublicUser(user, true) });
}));

app.get('/favicon.ico', (req, res) => res.status(204).end());

app.post('/api/register', asyncRoute(async (req, res) => {
  if (authLimiter(`reg:${req.ip}`)) fail('Muitas tentativas. Aguarde alguns minutos.');
  const body = req.body || {};
  const name = cleanText(body.name, { min: 1, max: 24, field: 'Apelido' });
  const username = cleanUsername(body.username);
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 6 || password.length > 200) fail('A senha precisa ter pelo menos 6 caracteres.');
  const emoji = cleanSymbol(body.emoji, '😎');
  const color = cleanColor(body.color, AVATAR_COLORS[0]);
  const passwordHash = await hashPassword(password);

  const user = await tx(async (client) => {
    // Trava global: dois cadastros simultâneos não podem virar "primeiro usuário/Admin"
    await client.query('select pg_advisory_xact_lock(424242)');
    const { rows: secRows } = await client.query("select value from settings where key = 'security'");
    const security = { registrationsOpen: true, inviteCode: '', ...(secRows[0]?.value || {}) };
    const { rows: countRows } = await client.query('select count(*)::int as total, bool_or(is_admin) as has_admin from users');
    const isFirstUser = countRows[0].total === 0;

    if (countRows[0].has_admin && security.registrationsOpen === false) {
      fail('O administrador fechou novos cadastros neste servidor.');
    }
    const entered = String(body.inviteCode || '').trim().toUpperCase();
    if (!security.inviteCode || !safeEqualHex(entered, String(security.inviteCode).toUpperCase())) {
      fail('Código de convite inválido! Peça o código secreto ao Admin do grupo.');
    }
    const exists = await client.query('select 1 from users where username = $1', [username]);
    if (exists.rowCount > 0) fail('Esse @usuário já está em uso. Escolha outro ou faça login.');

    const { rows } = await client.query(
      `insert into users (username, name, password_hash, emoji, color, is_admin)
       values ($1, $2, $3, $4, $5, $6) returning *`,
      [username, name, passwordHash, emoji, color, isFirstUser]
    );
    return rows[0];
  });

  await startSession(req, res, user.id, Boolean(body.remember));
  broadcastUsers();
  res.json({ ok: true, user: store.toPublicUser(user, true), isFirstUser: user.is_admin });
}));

app.post('/api/login', asyncRoute(async (req, res) => {
  const body = req.body || {};
  const username = normUser(body.username);
  if (authLimiter(`login:${req.ip}`) || authLimiter(`login-user:${username}`)) {
    fail('Muitas tentativas de login. Aguarde alguns minutos.');
  }
  const password = typeof body.password === 'string' ? body.password : '';
  const user = await store.getUserByUsername(username);
  const genericError = 'Usuário ou senha incorretos.';
  if (!user) fail(genericError);

  let valid = false;
  if (user.password_hash) {
    valid = await verifyPassword(password, user.password_hash);
  } else if (user.legacy_sha256) {
    // Conta migrada do Firebase: confere o hash antigo e converte para scrypt
    valid = safeEqualHex(legacyPasswordHash(password), user.legacy_sha256);
    if (valid) {
      await query('update users set password_hash = $1, legacy_sha256 = null where id = $2', [await hashPassword(password), user.id]);
    }
  }
  if (!valid) fail(genericError);

  await query('update users set last_seen = now() where id = $1', [user.id]);
  await startSession(req, res, user.id, Boolean(body.remember));
  res.json({ ok: true, user: store.toPublicUser(user, true) });
}));

app.post('/api/logout', asyncRoute(async (req, res) => {
  const token = readSessionToken(req.headers.cookie);
  if (token) {
    const tokenHash = sha256Hex(token);
    await store.deleteSession(tokenHash);
    for (const s of io.sockets.sockets.values()) {
      if (s.data.tokenHash === tokenHash) s.disconnect(true);
    }
  }
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
}));

// ===========================================================================
// TEMPO REAL (Socket.IO)
// ===========================================================================
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: MAX_IMAGE_CHARS + 200_000,
  pingInterval: 10000,
  pingTimeout: 15000
});

const onlineSockets = new Map(); // username -> Set<socketId>
const voiceStates = new Map();   // username -> estado da sala de voz (+ socketId de quem está na call)

function isOnline(username) {
  return (onlineSockets.get(username)?.size || 0) > 0;
}

function publicVoiceStates() {
  const out = {};
  for (const [username, state] of voiceStates) {
    const { socketId, ...rest } = state;
    out[username] = rest;
  }
  return out;
}

async function usersPayload() {
  const rows = await store.listUsers();
  return rows.map(u => store.toPublicUser(u, isOnline(u.username)));
}

function broadcastUsers() {
  usersPayload().then(users => io.to('authed').emit('users', users)).catch(err => console.error('broadcastUsers:', err));
}

function broadcastServers() {
  store.listServers().then(servers => io.to('authed').emit('servers', servers)).catch(err => console.error('broadcastServers:', err));
}

function broadcastVoice() {
  io.to('authed').emit('voice:states', publicVoiceStates());
}

function iceServersFor(username) {
  const stun = (process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302')
    .split(',').map(s => s.trim()).filter(Boolean);
  const servers = stun.length ? [{ urls: stun }] : [];
  const turnUrls = (process.env.TURN_URLS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (turnUrls.length) {
    if (process.env.TURN_SECRET) {
      servers.push({ urls: turnUrls, ...turnRestCredentials(process.env.TURN_SECRET, username) });
    } else if (process.env.TURN_USERNAME && process.env.TURN_PASSWORD) {
      servers.push({ urls: turnUrls, username: process.env.TURN_USERNAME, credential: process.env.TURN_PASSWORD });
    }
  }
  return servers;
}

// Autenticação do socket pelo cookie de sessão
io.use(async (socket, next) => {
  try {
    const token = readSessionToken(socket.request.headers.cookie);
    const user = token ? await store.getSessionUser(sha256Hex(token)) : null;
    if (!user) return next(new Error('unauthorized'));
    socket.data.userId = user.id;
    socket.data.username = user.username;
    socket.data.tokenHash = sha256Hex(token);
    next();
  } catch (err) {
    console.error('Erro na autenticação do socket:', err);
    next(new Error('server-error'));
  }
});

io.on('connection', async (socket) => {
  const username = socket.data.username;
  socket.join('authed');

  let sockets = onlineSockets.get(username);
  if (!sockets) onlineSockets.set(username, (sockets = new Set()));
  const cameOnline = sockets.size === 0;
  sockets.add(socket.id);
  if (cameOnline) {
    query('update users set last_seen = now() where username = $1', [username]).catch(() => {});
    broadcastUsers();
  }

  // Registra um handler com resposta (ack) e tratamento de erro padronizado
  const on = (event, handler) => {
    socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const result = await handler(payload && typeof payload === 'object' ? payload : {});
        reply({ ok: true, ...(result || {}) });
      } catch (err) {
        if (!(err instanceof UserError)) console.error(`Erro em "${event}":`, err);
        reply({ ok: false, error: err instanceof UserError ? err.message : 'Erro interno do servidor.' });
      }
    });
  };

  // Sempre relê o usuário do banco (nome, admin etc. podem ter mudado)
  const me = async () => {
    const user = await store.getUserById(socket.data.userId);
    if (!user) {
      socket.emit('force:logout', { reason: 'deleted' });
      socket.disconnect(true);
      fail('Sua conta não existe mais.');
    }
    return user;
  };
  const requireAdmin = async () => {
    const user = await me();
    if (!user.is_admin) fail('Apenas o Admin pode fazer isso.');
    return user;
  };
  const myVoice = () => {
    const state = voiceStates.get(username);
    return state && state.socketId === socket.id ? state : null;
  };

  on('bootstrap', async () => {
    const user = await me();
    const [users, servers, security, network] = await Promise.all([
      usersPayload(), store.listServers(), store.getSecurity(), store.getNetwork()
    ]);
    return {
      me: store.toPublicUser(user, true),
      users,
      servers,
      voiceStates: publicVoiceStates(),
      security: { registrationsOpen: security.registrationsOpen !== false, inviteCode: security.inviteCode },
      network,
      iceServers: iceServersFor(username)
    };
  });

  on('ping:check', async () => ({ serverTime: Date.now() }));

  // ---------------- Mensagens ----------------
  on('messages:list', async ({ channelId, before }) => {
    const channel = await store.getChannel(cleanId(channelId));
    if (!channel || channel.type !== 'text') fail('Canal não encontrado.');
    const beforeId = before && /^\d+$/.test(String(before)) ? String(before) : null;
    return { messages: await store.listMessages(channel.id, beforeId, 100) };
  });

  on('message:send', async ({ channelId, text, image, replyToId }) => {
    const user = await me();
    const channel = await store.getChannel(cleanId(channelId));
    if (!channel || channel.type !== 'text') fail('Canal não encontrado.');
    const cleanedText = cleanText(text, { max: 4000, field: 'Mensagem' });
    const cleanedImage = cleanImage(image);
    if (!cleanedText && !cleanedImage) fail('Mensagem vazia.');

    let replyTo = null;
    if (replyToId && /^\d+$/.test(String(replyToId))) {
      const original = await store.getMessageRow(String(replyToId));
      if (original && original.channel_id === channel.id) {
        replyTo = { authorName: original.author_name, text: original.text.slice(0, 200) };
      }
    }
    const message = await store.insertMessage({ channelId: channel.id, user, text: cleanedText, image: cleanedImage, replyTo });
    io.to('authed').emit('message:new', message);
    return { message };
  });

  on('message:delete', async ({ id }) => {
    const user = await me();
    if (!/^\d+$/.test(String(id))) fail('Mensagem inválida.');
    const row = await store.getMessageRow(String(id));
    if (!row) return {};
    if (String(row.author_id) !== String(user.id) && !user.is_admin) fail('Apenas o autor ou o Admin pode apagar esta mensagem.');
    await store.deleteMessage(row.id);
    io.to('authed').emit('message:deleted', { id: String(row.id), channelId: row.channel_id });
    return {};
  });

  on('reaction:toggle', async ({ messageId, emoji }) => {
    const user = await me();
    if (!/^\d+$/.test(String(messageId))) fail('Mensagem inválida.');
    const message = await store.toggleReaction(String(messageId), requireSymbol(emoji), user.id);
    if (message) io.to('authed').emit('message:reactions', { id: message.id, channelId: message.channelId, reactions: message.reactions });
    return {};
  });

  // ---------------- Servidores, canais e perfil ----------------
  on('server:create', async ({ name, icon }) => {
    const user = await me();
    const id = await store.createServer({
      name: cleanText(name, { min: 1, max: 30, field: 'Nome do servidor' }),
      icon: cleanSymbol(icon, '💬'),
      userId: user.id
    });
    broadcastServers();
    return { id, servers: await store.listServers() };
  });

  on('channel:create', async ({ serverId, name, type }) => {
    await me();
    const { rows } = await query('select id from servers where id = $1', [cleanId(serverId)]);
    if (!rows[0]) fail('Servidor não encontrado.');
    if (type !== 'text' && type !== 'voice') fail('Tipo de canal inválido.');
    let channelName = cleanText(name, { min: 1, max: 25, field: 'Nome do canal' });
    if (type === 'text') channelName = channelName.toLowerCase().replace(/\s+/g, '-');
    const id = await store.createChannel({ serverId: rows[0].id, name: channelName, type });
    broadcastServers();
    return { id };
  });

  on('profile:update', async ({ name, status, emoji }) => {
    await me();
    const { rows } = await query(
      'update users set name = $1, status = $2, emoji = $3 where id = $4 returning *',
      [cleanText(name, { min: 1, max: 24, field: 'Apelido' }), cleanStatus(status), cleanSymbol(emoji, '😎'), socket.data.userId]
    );
    const state = voiceStates.get(username);
    if (state) {
      state.name = rows[0].name;
      state.emoji = rows[0].emoji;
      broadcastVoice();
    }
    broadcastUsers();
    return { user: store.toPublicUser(rows[0], true) };
  });

  // ---------------- Sala de voz ----------------
  on('voice:join', async ({ serverId, channelId, isMuted, isDeafened, isStreaming }) => {
    const user = await me();
    const channel = await store.getChannel(cleanId(channelId));
    if (!channel || channel.type !== 'voice' || channel.server_id !== serverId) fail('Sala de voz não encontrada.');

    const previous = voiceStates.get(username);
    if (previous && previous.socketId !== socket.id) {
      // A mesma conta entrou na call em outra aba/dispositivo: a anterior sai
      io.to(previous.socketId).emit('voice:kicked', { reason: 'other-session' });
    }
    voiceStates.set(username, {
      username,
      name: user.name,
      emoji: user.emoji,
      color: user.color,
      serverId: channel.server_id,
      channelId: channel.id,
      isMuted: Boolean(isMuted),
      isDeafened: Boolean(isDeafened),
      isStreaming: Boolean(isStreaming),
      joinedAt: Date.now(),
      socketId: socket.id
    });
    broadcastVoice();
    return {};
  });

  on('voice:leave', async () => {
    if (myVoice()) {
      voiceStates.delete(username);
      broadcastVoice();
    }
    return {};
  });

  on('voice:update', async (patch) => {
    const state = myVoice();
    if (!state) return {};
    for (const key of ['isMuted', 'isDeafened', 'isStreaming']) {
      if (key in patch) state[key] = Boolean(patch[key]);
    }
    broadcastVoice();
    return {};
  });

  // Sinalização WebRTC: repassa offer/answer/candidatos só entre quem está na mesma sala
  on('rtc:signal', async ({ to, type, description, candidate }) => {
    const mine = myVoice();
    const target = voiceStates.get(normUser(to));
    if (!mine || !target || target.channelId !== mine.channelId) return {};
    if (!['description', 'candidate', 'request-stream'].includes(type)) fail('Sinal inválido.');
    io.to(target.socketId).emit('rtc:signal', {
      from: username,
      type,
      description: typeof description === 'string' ? description.slice(0, 200000) : undefined,
      candidate: typeof candidate === 'string' ? candidate.slice(0, 5000) : undefined
    });
    return {};
  });

  // ---------------- Admin ----------------
  on('admin:kick', async ({ username: target }) => {
    await requireAdmin();
    const key = normUser(target);
    const state = voiceStates.get(key);
    if (key === username || !state) return {};
    voiceStates.delete(key);
    io.to(state.socketId).emit('voice:kicked', { reason: 'admin' });
    broadcastVoice();
    return {};
  });

  on('admin:promote', async ({ username: target }) => {
    await requireAdmin();
    const key = normUser(target);
    if (key === username) fail('Você não pode alterar o seu próprio cargo.');
    const { rows } = await query('update users set is_admin = not is_admin where username = $1 returning is_admin', [key]);
    if (!rows[0]) fail('Usuário não encontrado.');
    broadcastUsers();
    return { isAdmin: rows[0].is_admin };
  });

  on('admin:deleteUser', async ({ username: target }) => {
    await requireAdmin();
    const key = normUser(target);
    if (key === username) fail('Você não pode excluir a sua própria conta por aqui.');
    const victim = await store.getUserByUsername(key);
    if (!victim) return {};
    if (victim.is_admin) fail('Não é possível excluir uma conta de Administrador.');
    await query('delete from users where id = $1', [victim.id]); // sessões e reações caem em cascata
    if (voiceStates.has(key)) {
      voiceStates.delete(key);
      broadcastVoice();
    }
    for (const socketId of onlineSockets.get(key) || []) {
      const s = io.sockets.sockets.get(socketId);
      s?.emit('force:logout', { reason: 'deleted' });
      s?.disconnect(true);
    }
    broadcastUsers();
    return {};
  });

  on('admin:security', async (patch) => {
    const admin = await requireAdmin();
    const current = await store.getSecurity();
    const next = { ...current };
    if ('registrationsOpen' in patch) next.registrationsOpen = Boolean(patch.registrationsOpen);
    if ('inviteCode' in patch) next.inviteCode = cleanInviteCode(patch.inviteCode);
    await store.setSetting('security', next, admin.id);
    io.to('authed').emit('security', { registrationsOpen: next.registrationsOpen !== false, inviteCode: next.inviteCode });
    return {};
  });

  on('admin:network', async ({ githubUrl, pcBackupUrl, autoFailover }) => {
    const admin = await requireAdmin();
    const next = {
      ...(await store.getNetwork()),
      githubUrl: cleanUrl(githubUrl),
      pcBackupUrl: cleanUrl(pcBackupUrl),
      autoFailover: Boolean(autoFailover)
    };
    await store.setSetting('network', next, admin.id);
    io.to('authed').emit('network', next);
    return {};
  });

  socket.on('disconnect', () => {
    const set = onlineSockets.get(username);
    set?.delete(socket.id);
    const state = voiceStates.get(username);
    if (state && state.socketId === socket.id) {
      // Fechou a aba/caiu a internet: sai da sala na hora (sem usuários fantasmas)
      voiceStates.delete(username);
      broadcastVoice();
    }
    if (set && set.size === 0) {
      onlineSockets.delete(username);
      query('update users set last_seen = now() where username = $1', [username]).catch(() => {});
      broadcastUsers();
    }
  });
});

// ===========================================================================
// INICIALIZAÇÃO
// ===========================================================================
async function main() {
  await runSchema();
  await store.seedDefaults();
  const security = await store.getSecurity();
  const { rows } = await query('select count(*)::int as total from users');
  if (rows[0].total === 0) {
    console.log(`🔑 Nenhuma conta ainda. Código de convite para criar a primeira conta (Admin): ${security.inviteCode}`);
  }
  setInterval(() => store.deleteExpiredSessions().catch(() => {}), 3600 * 1000).unref();

  httpServer.listen(PORT, () => {
    console.log(`✅ FubasCord rodando na porta ${PORT}`);
  });
}

function shutdown() {
  console.log('Encerrando...');
  io.close();
  httpServer.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

main().catch((err) => {
  console.error('Falha ao iniciar o servidor:', err);
  process.exit(1);
});
