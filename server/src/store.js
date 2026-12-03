import { query, tx } from './db.js';
import { randomInviteCode, randomId } from './security.js';

// ---------------------------------------------------------------------------
// Configurações (tabela settings)
// ---------------------------------------------------------------------------
export async function getSetting(key, fallback) {
  const { rows } = await query('select value from settings where key = $1', [key]);
  return rows[0] ? { ...fallback, ...rows[0].value } : { ...fallback };
}

export async function setSetting(key, value, userId = null) {
  await query(
    `insert into settings (key, value, updated_by, updated_at) values ($1, $2, $3, now())
     on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), userId]
  );
}

export const DEFAULT_NETWORK = { githubUrl: '', pcBackupUrl: '', autoFailover: true, preferredHost: 'github' };

export async function getSecurity() {
  return getSetting('security', { registrationsOpen: true, inviteCode: '' });
}

export async function getNetwork() {
  return getSetting('network', DEFAULT_NETWORK);
}

// ---------------------------------------------------------------------------
// Usuários
// ---------------------------------------------------------------------------
export function toPublicUser(row, isOnline) {
  return {
    username: row.username,
    name: row.name,
    emoji: row.emoji,
    color: row.color,
    status: isOnline ? row.status : 'offline',
    isAdmin: row.is_admin,
    lastSeen: new Date(row.last_seen).getTime()
  };
}

export async function getUserById(id) {
  const { rows } = await query('select * from users where id = $1', [id]);
  return rows[0] || null;
}

export async function getUserByUsername(username) {
  const { rows } = await query('select * from users where username = $1', [username]);
  return rows[0] || null;
}

export async function listUsers() {
  const { rows } = await query('select * from users order by lower(name), username');
  return rows;
}

// ---------------------------------------------------------------------------
// Sessões
// ---------------------------------------------------------------------------
export async function createSession(tokenHash, userId, ttlMs) {
  await query(
    'insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + ($3::bigint * interval \'1 millisecond\'))',
    [tokenHash, userId, ttlMs]
  );
}

export async function getSessionUser(tokenHash) {
  const { rows } = await query(
    `select u.* from sessions s join users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now()`,
    [tokenHash]
  );
  return rows[0] || null;
}

export async function deleteSession(tokenHash) {
  await query('delete from sessions where token_hash = $1', [tokenHash]);
}

export async function deleteExpiredSessions() {
  await query('delete from sessions where expires_at <= now()');
}

// ---------------------------------------------------------------------------
// Servidores e canais
// ---------------------------------------------------------------------------
export async function listServers() {
  const { rows: servers } = await query('select id, name, icon from servers order by created_at, id');
  const { rows: channels } = await query(
    'select id, server_id, name, type, topic from channels order by server_id, position, created_at'
  );
  const byServer = new Map(servers.map(s => [s.id, { ...s, channels: [] }]));
  for (const ch of channels) {
    byServer.get(ch.server_id)?.channels.push({ id: ch.id, name: ch.name, type: ch.type, topic: ch.topic });
  }
  return [...byServer.values()];
}

export async function getChannel(channelId) {
  const { rows } = await query('select * from channels where id = $1', [channelId]);
  return rows[0] || null;
}

export async function createServer({ name, icon, userId }) {
  const id = randomId('srv');
  await tx(async (client) => {
    await client.query('insert into servers (id, name, icon, created_by) values ($1, $2, $3, $4)', [id, name, icon, userId]);
    await client.query(
      `insert into channels (id, server_id, name, type, topic, position) values
       ($1, $3, 'geral', 'text', $4, 0),
       ($2, $3, 'Sala de Voz', 'voice', '', 1)`,
      [randomId('ch'), randomId('vc'), id, `Canal principal de ${name}`]
    );
  });
  return id;
}

export async function createChannel({ serverId, name, type }) {
  const id = randomId(type === 'voice' ? 'vc' : 'ch');
  const topic = type === 'text' ? `Conversas em #${name}` : '';
  await query(
    `insert into channels (id, server_id, name, type, topic, position)
     values ($1, $2, $3, $4, $5, coalesce((select max(position) + 1 from channels where server_id = $2), 0))`,
    [id, serverId, name, type, topic]
  );
  return id;
}

// ---------------------------------------------------------------------------
// Mensagens e reações
// ---------------------------------------------------------------------------
const MESSAGE_SELECT = `
  select m.id, m.channel_id, m.author_name, m.author_emoji, m.author_color, m.text, m.image,
         m.reply_to, m.created_at, coalesce(u.username, 'system') as author_username,
         coalesce((
           select jsonb_object_agg(x.emoji, x.users)
           from (
             select r.emoji, jsonb_agg(ru.username order by r.created_at) as users
             from message_reactions r join users ru on ru.id = r.user_id
             where r.message_id = m.id
             group by r.emoji
           ) x
         ), '{}'::jsonb) as reactions
  from messages m
  left join users u on u.id = m.author_id`;

export function toClientMessage(row) {
  return {
    id: String(row.id),
    channelId: row.channel_id,
    authorId: row.author_username,
    authorName: row.author_name,
    authorEmoji: row.author_emoji,
    authorColor: row.author_color,
    text: row.text,
    image: row.image,
    replyTo: row.reply_to,
    reactions: row.reactions || {},
    timestamp: new Date(row.created_at).getTime()
  };
}

// Últimas N mensagens do canal (paginação por cursor: before = id da mais antiga já carregada)
export async function listMessages(channelId, beforeId = null, limit = 100) {
  const { rows } = await query(
    `${MESSAGE_SELECT}
     where m.channel_id = $1 and ($2::bigint is null or m.id < $2)
     order by m.id desc
     limit $3`,
    [channelId, beforeId, limit]
  );
  return rows.reverse().map(toClientMessage);
}

export async function getMessage(id) {
  const { rows } = await query(`${MESSAGE_SELECT} where m.id = $1`, [id]);
  return rows[0] ? toClientMessage(rows[0]) : null;
}

export async function getMessageRow(id) {
  const { rows } = await query('select * from messages where id = $1', [id]);
  return rows[0] || null;
}

export async function insertMessage({ channelId, user, text, image, replyTo }) {
  const { rows } = await query(
    `insert into messages (channel_id, author_id, author_name, author_emoji, author_color, text, image, reply_to)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [channelId, user ? user.id : null, user ? user.name : 'FubasCord Bot', user ? user.emoji : '🤖',
      user ? user.color : '#5865f2', text, image, replyTo ? JSON.stringify(replyTo) : null]
  );
  return getMessage(rows[0].id);
}

export async function deleteMessage(id) {
  await query('delete from messages where id = $1', [id]);
}

// Liga/desliga a reação do usuário; atômico (sem perder reações de quem clicou junto)
export async function toggleReaction(messageId, emoji, userId) {
  const inserted = await query(
    `insert into message_reactions (message_id, emoji, user_id) values ($1, $2, $3)
     on conflict do nothing returning message_id`,
    [messageId, emoji, userId]
  );
  if (inserted.rowCount === 0) {
    await query('delete from message_reactions where message_id = $1 and emoji = $2 and user_id = $3', [messageId, emoji, userId]);
  }
  return getMessage(messageId);
}

// ---------------------------------------------------------------------------
// Dados iniciais
// ---------------------------------------------------------------------------
export async function seedDefaults() {
  const security = await query("select 1 from settings where key = 'security'");
  if (security.rowCount === 0) {
    const inviteCode = (process.env.INVITE_CODE || randomInviteCode()).toUpperCase();
    await setSetting('security', { registrationsOpen: true, inviteCode });
  }

  const servers = await query('select 1 from servers limit 1');
  if (servers.rowCount === 0) {
    await tx(async (client) => {
      await client.query("insert into servers (id, name, icon) values ('srv-geral', 'Q.G. da Galera', '🎮')");
      await client.query(
        `insert into channels (id, server_id, name, type, topic, position) values
         ('ch-geral', 'srv-geral', 'geral', 'text', 'Bate-papo principal da galera', 0),
         ('ch-clips', 'srv-geral', 'clipes-e-prints', 'text', 'Mande imagens, memes e prints', 1),
         ('vc-sala1', 'srv-geral', 'Sala Principal', 'voice', '', 2),
         ('vc-chill', 'srv-geral', 'AFK / De Boa', 'voice', '', 3)`
      );
      await client.query(
        `insert into messages (channel_id, author_name, author_emoji, author_color, text)
         values ('ch-geral', 'FubasCord Bot', '🤖', '#5865f2', $1)`,
        ['Bem-vindos ao **FubasCord**! Clique em **🩺 Checklist** no topo se quiser testar seu microfone e conexão antes de entrar na **Sala Principal**.']
      );
    });
  }
}
