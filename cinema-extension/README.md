# FubasCord Cinema (extensão)

Extensão para Chrome e Edge que deixa a roda do **telão** do FubasCord controlar o filme de quem está projetando: play, pausa, voltar e avançar 10 s e pular para qualquer ponto.

Só **quem projeta** precisa dela. Quem assiste usa o FubasCord normalmente, inclusive pelo app do Windows.

## Instalar

1. Baixe este repositório (botão **Code → Download ZIP**) e descompacte.
2. Abra `chrome://extensions` (ou `edge://extensions`) e ligue o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e escolha esta pasta, `cinema-extension`.
4. Recarregue a aba do FubasCord.

## Usar

1. Abra o FubasCord **no Chrome ou no Edge** (o site, não o app do Windows, que não roda extensões) e entre no **Telão** de uma sala de cinema.
2. Abra o filme em outra aba: Netflix, Prime Video, Crunchyroll, Disney+, Max, YouTube ou qualquer site com vídeo.
3. No telão, clique em **Transmitir o filme**, escolha a **aba** do filme e marque **Compartilhar áudio da aba**.
4. A barra de controle aparece para todo mundo da roda.

A extensão escolhe sozinha a aba do telão: a primeira que começar a tocar um vídeo, ou a que o catálogo abriu. Para trocar, clique no ícone da extensão na aba certa (aparece **ON** nela).

## Tela preta para quem assiste

Alguns serviços escurecem o vídeo quando a aba é capturada. No navegador de quem projeta, desligue **Configurações → Sistema → Usar aceleração gráfica quando disponível** e reinicie o navegador.

## Como funciona

- `bridge.js` roda no site do FubasCord e conversa com a página por `postMessage`.
- `agent.js` roda nas abas de vídeo: acha o player principal (inclusive dentro de iframes e shadow DOM), manda tempo, pausa e título, e obedece aos comandos.
- `netflix-main.js` usa o player da própria Netflix para pular no tempo, porque mexer direto no `<video>` da Netflix trava o player.
- `background.js` liga as duas pontas e guarda qual é a aba do telão.

Nada sai do seu computador pela extensão. Os comandos da roda chegam pelo FubasCord (Firestore), e a extensão só repassa para a aba do filme.

Se o FubasCord estiver em outro endereço (por exemplo o servidor reserva no seu PC), acrescente esse endereço em `matches` do `bridge.js` no `manifest.json`.
