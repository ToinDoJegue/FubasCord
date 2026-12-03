// Copia contas, servidores, canais, mensagens, reações e configurações do Firebase para o Postgres.
//
// Uso (precisa da variável DATABASE_URL):
//   1. Abra https://SEU-SITE.github.io/FubasCord/export-firebase.html e baixe o arquivo .json
//   2. cd server && npm install && npm run migrate:firebase -- caminho/fubascord-firebase-XXXX.json
//
// Sem arquivo, o script tenta ler direto do Firebase (só funciona se a chave da API não tiver
// restrição de domínio).
//
// Pode rodar mais de uma vez: o que já foi copiado é ignorado (não duplica).
// As senhas antigas continuam funcionando e viram hash scrypt no primeiro login de cada pessoa.

import { readFile } from 'node:fs/promises';
import { pool, tx, runSchema } from '../src/db.js';
import { normUser, USERNAME_RE, cleanColor, cleanSymbol, cleanStatus } from '../src/validation.js';

const FIREBASE_CONFIG = {
  apiKey: process.env.FIREBASE_API_KEY || 'AIzaSyD5D9dBV50PY1OJsDtZmufIVbfOyI1Hf7o',
  authDomain: 'fubascord.firebaseapp.com',
  projectId: process.env.FIREBASE_PROJECT_ID || 'fubascord',
  appId: '1:445713812896:web:aa8bb02b8d36d6021728c5'
};
const APP_ID = process.env.FIREBASE_APP_ID_PATH || 'fubascord-prod-v1';

const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const DATA_IMAGE_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;

const cut = (value, max) => String(value ?? '').trim().slice(0, max);
const toDate = (ms) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Number(ms)) : new Date());

async function loadFirebase() {
  let firebaseApp, firebaseAuth, firestore;
  try {
    firebaseApp = await import('firebase/app');
    firebaseAuth = await import('firebase/auth');
    firestore = await import('firebase/firestore');
  } catch {
    console.error('❌ Pacote "firebase" não instalado. Rode "npm install" dentro da pasta server.');
    process.exit(1);
  }
  const app = firebaseApp.initializeApp(FIREBASE_CONFIG);
  await firebaseAuth.signInAnonymously(firebaseAuth.getAuth(app));
  const db = firestore.getFirestore(app);
  const base = ['artifacts', APP_ID, 'public', 'data'];

  const readCollection = async (name) => {
    const snap = await firestore.getDocs(firestore.collection(db, ...base, name));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  };
  const readDoc = async (col, id) => {
    const snap = await firestore.getDoc(firestore.doc(db, ...base, col, id));
    return snap.exists() ? snap.data() : null;
  };
  return { readCollection, readDoc };
}

async function readSource() {
  const file = process.argv[2];
  if (file) {
    console.log(`📄 Lendo exportação: ${file}`);
    const data = JSON.parse(await readFile(file, 'utf8'));
    return {
      users: data.users || [],
      servers: data.servers || [],
      messages: data.messages || [],
      security: data.settings?.security || null,
      network: data.settings?.network || null
    };
  }
  console.log('🔌 Lendo dados direto do Firebase...');
  let fb;
  try {
    fb = await loadFirebase();
  } catch (err) {
    console.error(`❌ O Firebase recusou a leitura direta (${err.code || err.message}).`);
    console.error('   Use a página export-firebase.html no site antigo para baixar o .json e rode:');
    console.error('   npm run migrate:firebase -- caminho/do/arquivo.json');
    throw err;
  }
  const [users, servers, messages, security, network] = await Promise.all([
    fb.readCollection('users'),
    fb.readCollection('servers'),
    fb.readCollection('messages'),
    fb.readDoc('settings', 'security'),
    fb.readDoc('settings', 'network')
  ]);
  return { users, servers, messages, security, network };
}

async function main() {
  const { users, servers, messages, security, network } = await readSource();
  console.log(`   ${users.length} contas, ${servers.length} servidores, ${messages.length} mensagens`);

  await runSchema();
  const stats = { users: 0, usersSkipped: [], servers: 0, channels: 0, messages: 0, messagesSkipped: 0, reactions: 0 };

  await tx(async (client) => {
    // ---------------- Contas ----------------
    for (const u of users) {
      const username = normUser(u.username || u.id);
      const legacy = String(u.passwordHash || '').toLowerCase();
      if (!USERNAME_RE.test(username) || !HEX64_RE.test(legacy)) {
        stats.usersSkipped.push(username || u.id);
        continue;
      }
      const res = await client.query(
        `insert into users (username, name, legacy_sha256, emoji, color, status, is_admin, created_at, last_seen)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (username) do nothing`,
        [username, cut(u.name, 24) || username, legacy, cleanSymbol(u.emoji, '😎'), cleanColor(u.color),
          cleanStatus(u.status), u.isAdmin === true, toDate(u.createdAt), toDate(u.lastSeen || u.createdAt)]
      );
      stats.users += res.rowCount;
    }
    const { rows: userRows } = await client.query('select id, username from users');
    const userIdByName = new Map(userRows.map(r => [r.username, r.id]));

    // ---------------- Servidores e canais ----------------
    for (const s of servers) {
      const serverId = String(s.id || '');
      if (!ID_RE.test(serverId)) continue;
      const res = await client.query(
        'insert into servers (id, name, icon) values ($1, $2, $3) on conflict (id) do nothing',
        [serverId, cut(s.name, 30) || 'Servidor', cleanSymbol(s.icon, '💬')]
      );
      stats.servers += res.rowCount;

      const channels = Array.isArray(s.channels) ? s.channels : [];
      for (const [index, ch] of channels.entries()) {
        if (!ch || !ID_RE.test(String(ch.id || '')) || !['text', 'voice'].includes(ch.type)) continue;
        const chRes = await client.query(
          `insert into channels (id, server_id, name, type, topic, position)
           values ($1, $2, $3, $4, $5, $6) on conflict (id) do nothing`,
          [ch.id, serverId, cut(ch.name, 25) || 'canal', ch.type, cut(ch.topic, 200), index]
        );
        stats.channels += chRes.rowCount;
      }
    }
    const { rows: channelRows } = await client.query("select id from channels where type = 'text'");
    const textChannels = new Set(channelRows.map(r => r.id));

    // ---------------- Mensagens e reações (na ordem em que foram enviadas) ----------------
    messages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    for (const m of messages) {
      if (!textChannels.has(m.channelId)) {
        stats.messagesSkipped += 1;
        continue;
      }
      const text = cut(m.text, 4000);
      const image = typeof m.image === 'string' && m.image.length <= 2_500_000 && DATA_IMAGE_RE.test(m.image) ? m.image : null;
      if (!text && !image) {
        stats.messagesSkipped += 1;
        continue;
      }
      const replyTo = m.replyTo && typeof m.replyTo === 'object'
        ? { authorName: cut(m.replyTo.authorName, 24), text: cut(m.replyTo.text, 200) }
        : null;

      const res = await client.query(
        `insert into messages (legacy_id, channel_id, author_id, author_name, author_emoji, author_color, text, image, reply_to, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (legacy_id) do nothing returning id`,
        [m.id, m.channelId, userIdByName.get(normUser(m.authorId)) || null, cut(m.authorName, 40) || 'Desconhecido',
          cleanSymbol(m.authorEmoji, '😎'), cleanColor(m.authorColor), text, image,
          replyTo ? JSON.stringify(replyTo) : null, toDate(m.timestamp)]
      );
      if (res.rowCount === 0) continue; // já migrada antes
      stats.messages += 1;

      const messageId = res.rows[0].id;
      for (const [emojiRaw, list] of Object.entries(m.reactions || {})) {
        const emoji = cleanSymbol(emojiRaw, null);
        if (!emoji || !Array.isArray(list)) continue;
        for (const who of new Set(list.map(normUser))) {
          const userId = userIdByName.get(who);
          if (!userId) continue;
          const r = await client.query(
            'insert into message_reactions (message_id, emoji, user_id) values ($1, $2, $3) on conflict do nothing',
            [messageId, emoji, userId]
          );
          stats.reactions += r.rowCount;
        }
      }
    }

    // ---------------- Configurações ----------------
    if (security) {
      const inviteCode = String(security.inviteCode || '').trim().toUpperCase();
      const value = { registrationsOpen: security.registrationsOpen !== false };
      if (/^[A-Z0-9_-]{3,24}$/.test(inviteCode)) value.inviteCode = inviteCode;
      await client.query(
        `insert into settings (key, value) values ('security', $1)
         on conflict (key) do update set value = settings.value || excluded.value, updated_at = now()`,
        [JSON.stringify(value)]
      );
    }
    if (network) {
      const value = {
        githubUrl: typeof network.githubUrl === 'string' ? network.githubUrl : '',
        pcBackupUrl: typeof network.pcBackupUrl === 'string' ? network.pcBackupUrl : '',
        autoFailover: network.autoFailover !== false
      };
      await client.query(
        `insert into settings (key, value) values ('network', $1)
         on conflict (key) do update set value = settings.value || excluded.value, updated_at = now()`,
        [JSON.stringify(value)]
      );
    }
  });

  console.log('✅ Migração concluída:');
  console.log(`   Contas novas: ${stats.users}`);
  if (stats.usersSkipped.length) console.log(`   Contas ignoradas (usuário ou senha inválidos): ${stats.usersSkipped.join(', ')}`);
  console.log(`   Servidores novos: ${stats.servers} · Canais novos: ${stats.channels}`);
  console.log(`   Mensagens novas: ${stats.messages} · Ignoradas (canal apagado/vazias): ${stats.messagesSkipped}`);
  console.log(`   Reações: ${stats.reactions}`);
}

main()
  .catch((err) => {
    if (!err?.code?.startsWith?.('auth/')) console.error('❌ Erro na migração:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
    // Dá tempo do SDK do Firebase fechar as conexões antes de sair
    setTimeout(() => process.exit(), 200);
  });
