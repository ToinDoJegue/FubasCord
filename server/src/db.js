import pg from 'pg';
import { readFile } from 'node:fs/promises';

if (!process.env.DATABASE_URL) {
  console.error('❌ Defina a variável de ambiente DATABASE_URL (ex: postgres://usuario:senha@host:5432/fubascord)');
  process.exit(1);
}

// Pool pequeno e reaproveitado: uma conexão por requisição derrubaria o Postgres.
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined
});

pool.on('error', (err) => {
  console.error('Erro inesperado no pool do Postgres:', err.message);
});

export function query(text, params) {
  return pool.query(text, params);
}

// Executa fn dentro de uma transação; faz rollback se der erro.
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function runSchema() {
  const { rows } = await pool.query("select pg_encoding_to_char(encoding) as enc from pg_database where datname = current_database()");
  if (rows[0]?.enc !== 'UTF8') {
    throw new Error(`O banco precisa estar em UTF8 (emojis), mas está em ${rows[0]?.enc}. Crie o banco com ENCODING 'UTF8'.`);
  }
  const sql = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}
