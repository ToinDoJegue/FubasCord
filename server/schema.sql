-- Esquema do FubasCord no Postgres.
-- Idempotente: roda a cada inicialização do servidor (create ... if not exists).

create table if not exists users (
  id             bigint generated always as identity primary key,
  username       text not null unique check (username ~ '^[a-z0-9._-]{2,20}$'),
  name           text not null check (char_length(name) between 1 and 24),
  password_hash  text,            -- scrypt (formato: scrypt$N$r$p$salt$hash)
  legacy_sha256  text,            -- hash antigo do Firebase; apagado no primeiro login
  emoji          text not null default '😎',
  color          text not null default '#5865f2' check (color ~ '^#[0-9a-f]{6}$'),
  status         text not null default 'online' check (status in ('online', 'idle', 'dnd')),
  is_admin       boolean not null default false,
  created_at     timestamptz not null default now(),
  last_seen      timestamptz not null default now(),
  check (password_hash is not null or legacy_sha256 is not null)
);

create table if not exists sessions (
  token_hash  text primary key,   -- sha256 do token do cookie (o token em si nunca é salvo)
  user_id     bigint not null references users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists sessions_user_id_idx on sessions (user_id);
create index if not exists sessions_expires_at_idx on sessions (expires_at);

create table if not exists servers (
  id          text primary key check (id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  name        text not null check (char_length(name) between 1 and 30),
  icon        text not null default '💬',
  created_by  bigint references users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists servers_created_by_idx on servers (created_by);

create table if not exists channels (
  id          text primary key check (id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  server_id   text not null references servers (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 25),
  type        text not null check (type in ('text', 'voice')),
  topic       text not null default '',
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists channels_server_id_idx on channels (server_id, position);

create table if not exists messages (
  id            bigint generated always as identity primary key,
  legacy_id     text unique,       -- id do documento no Firebase (migração idempotente)
  channel_id    text not null references channels (id) on delete cascade,
  author_id     bigint references users (id) on delete set null,  -- null = bot/sistema
  author_name   text not null,
  author_emoji  text not null default '😎',
  author_color  text not null default '#5865f2' check (author_color ~ '^#[0-9a-f]{6}$'),
  text          text not null default '' check (char_length(text) <= 4000),
  image         text check (image is null or image ~ '^data:image/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$'),
  reply_to      jsonb,
  created_at    timestamptz not null default now()
);
-- Carrega as últimas mensagens de um canal (paginação por cursor em id)
create index if not exists messages_channel_id_idx on messages (channel_id, id desc);
create index if not exists messages_author_id_idx on messages (author_id);

create table if not exists message_reactions (
  message_id  bigint not null references messages (id) on delete cascade,
  emoji       text not null check (char_length(emoji) between 1 and 16),
  user_id     bigint not null references users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (message_id, emoji, user_id)
);
create index if not exists message_reactions_user_id_idx on message_reactions (user_id);

create table if not exists settings (
  key         text primary key,
  value       jsonb not null,
  updated_by  bigint references users (id) on delete set null,
  updated_at  timestamptz not null default now()
);
create index if not exists settings_updated_by_idx on settings (updated_by);
