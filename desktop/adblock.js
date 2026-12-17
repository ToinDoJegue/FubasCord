// =========================================================================
// Adblock do app desktop (estudo). O botão fica no painel "Música da roda" e só
// existe no executável: quem o cria é o adblock-preload.js, não o site.
//
// Camada 1 (rede): cancela pedidos a servidores de anúncio e rastreio.
// Camada 2 (player): o vídeo do anúncio pode vir do mesmo servidor da música
//   (googlevideo.com), então bloquear por endereço não basta. A lista de anúncios
//   chega no JSON do player; o adblock-preload.js a apaga antes de o player ler.
//
// Limite conhecido: em parte das sessões o player recebe os anúncios sem fazer o pedido
// /youtubei/v1/player. Nelas a camada 2 não pega nada e o anúncio aparece.
// =========================================================================
const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const BLOCKED_URLS = [
  '*://*.doubleclick.net/*',
  '*://*.googlesyndication.com/*',
  '*://*.googleadservices.com/*',
  '*://*.youtube.com/pagead/*',
  '*://*.youtube.com/api/stats/ads*',
  '*://*.youtube.com/get_midroll_info*'
];

const PLAYER_HOSTS = new Set(['www.youtube.com', 'www.youtube-nocookie.com']);

const isPlayerFrame = (url) => {
  try {
    const u = new URL(url);
    return PLAYER_HOSTS.has(u.hostname) && u.pathname.startsWith('/embed/');
  } catch { return false; }
};

// ------------------------------------------------------------------ escolha salva neste PC
const settingsFile = () => path.join(app.getPath('userData'), 'adblock.json');

function loadEnabled() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')).enabled !== false; } catch { return true; }
}

function saveEnabled(enabled) {
  try { fs.writeFileSync(settingsFile(), JSON.stringify({ enabled })); }
  catch (err) { console.warn('[adblock] não salvou a escolha:', err.message); }
}

// ------------------------------------------------------------------ ligação com o app
function setupAdblock(ses, webContents, appOrigin) {
  let enabled = loadEnabled();

  ses.webRequest.onBeforeRequest({ urls: BLOCKED_URLS }, (_details, callback) => callback({ cancel: enabled }));

  // Só a página do FubasCord, e não um iframe dentro dela, pode usar o botão
  const fromApp = (e) => e.senderFrame && e.senderFrame === webContents.mainFrame && e.senderFrame.origin === appOrigin;

  // O preload pergunta o estado antes de qualquer script do player rodar
  ipcMain.on('adblock:player', (e) => { e.returnValue = Boolean(e.senderFrame && isPlayerFrame(e.senderFrame.url) && enabled); });
  ipcMain.handle('adblock:get', (e) => (fromApp(e) ? enabled : null));
  ipcMain.handle('adblock:set', (e, value) => {
    if (!fromApp(e) || typeof value !== 'boolean') return null;
    enabled = value;
    saveEnabled(enabled);
    webContents.mainFrame.framesInSubtree.filter(f => isPlayerFrame(f.url)).forEach((frame) => {
      frame.executeJavaScript(`if (window.__fubasAdblock) window.__fubasAdblock.enabled = ${enabled}; 0`)
        .catch(err => console.warn('[adblock] não atualizou o player:', err.message));
    });
    return enabled;
  });
}

module.exports = { setupAdblock };
