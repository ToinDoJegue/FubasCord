# FubasCord no Easypanel (Node.js + Postgres)

O FubasCord deixou de usar o Firebase. Agora um servidor Node.js:

- serve o site (`index.html`);
- guarda contas, servidores, canais, mensagens e reações no **Postgres**;
- faz o tempo real (chat, quem está online, salas de voz) e a sinalização WebRTC pelo **Socket.IO**;
- cuida do login com senha (hash scrypt) e sessão em cookie `HttpOnly`.

```
Navegador ──HTTPS/WebSocket──▶ App "fubascord" (Node, porta 3000) ──▶ Postgres
         ◀────── voz/vídeo P2P (WebRTC) + TURN 129.148.57.27 ──────▶ outros membros
```

## 1. Criar o Postgres

1. No projeto do Easypanel: **+ Service → Postgres**.
2. Nome: `postgres`. Banco: `fubascord`. Anote a senha.
3. Depois de criado, copie a **Internal Connection URL** (algo como
   `postgres://postgres:SENHA@NOMEDOPROJETO_postgres:5432/fubascord`).

O banco precisa estar em **UTF8** (padrão do Postgres no Easypanel). As tabelas são criadas
sozinhas quando o app inicia.

## 2. Criar o app

1. **+ Service → App**, nome `fubascord`.
2. **Source → GitHub**: repositório `ToinDoJegue/FubasCord`, branch `main`.
3. **Build → Dockerfile** (o arquivo `Dockerfile` está na raiz do repositório).
4. **Environment**: cole as variáveis de [`server/.env.example`](server/.env.example) e preencha:
   - `DATABASE_URL` = a Internal Connection URL do passo 1
   - `INVITE_CODE` = o código para criar a primeira conta (Admin)
   - `TURN_URLS` + `TURN_USERNAME`/`TURN_PASSWORD` (ou `TURN_SECRET`)
5. **Domains**: adicione um domínio (o do Easypanel ou o seu) apontando para a **porta 3000**,
   com HTTPS ligado. HTTPS é obrigatório: sem ele o navegador bloqueia microfone e tela.
6. **Deploy**. No log deve aparecer `✅ FubasCord rodando na porta 3000`.

Teste: `https://SEU-DOMINIO/api/health` deve responder `{"ok":true}`.

## 3. Migrar os dados do Firebase

A chave do Firebase só aceita pedidos vindos do site, então a exportação é feita no navegador:

1. Abra `https://SEU-USUARIO.github.io/FubasCord/export-firebase.html`
   (a página está no repositório; o GitHub Pages publica junto com o site).
2. Clique em **Baixar dados do Firebase**. Sai um arquivo `fubascord-firebase-XXXX.json`.
3. Importe no Postgres. Duas formas:
   - **No seu PC** (se o Postgres do Easypanel estiver com porta exposta):
     ```bash
     cd server
     npm install
     DATABASE_URL="postgres://...:PORTA_EXPOSTA/fubascord" npm run migrate:firebase -- caminho/fubascord-firebase-XXXX.json
     ```
   - **No console do app no Easypanel**: envie o arquivo para o container e rode
     `node server/scripts/migrate-firebase.js /caminho/do/arquivo.json`.
4. O script mostra quantas contas, servidores, canais, mensagens e reações foram copiados.
   Pode rodar de novo sem duplicar nada.
5. **Apague o arquivo `.json`** depois (ele tem os hashes de senha antigos).

Todos entram com o mesmo usuário e senha de antes. No primeiro login de cada pessoa a senha
antiga é convertida para o formato seguro (scrypt).

## 4. Depois da migração

- Avise a galera do novo endereço (o domínio do Easypanel).
- O GitHub Pages **não funciona mais** como site do FubasCord (ele não tem o servidor).
  Desligue em *Settings → Pages* do repositório, ou mantenha só enquanto usa o `export-firebase.html`.
- No console do Firebase, apague os dados ou o projeto, já que eles estavam abertos para leitura.
- Troque a senha do TURN no coturn (a antiga ficou pública no código) e atualize `TURN_PASSWORD`,
  ou passe a usar `TURN_SECRET`.

## Rodar localmente (desenvolvimento)

```bash
cd server
npm install
DATABASE_URL="postgres://usuario:senha@localhost:5432/fubascord" INVITE_CODE=TESTE npm start
# abra http://localhost:3000
```
