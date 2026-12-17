// =========================================================================
// Adblock do app desktop (estudo). Ligado por padrão.
// Desliga com:  npm start -- --no-adblock     ou     FUBASCORD_ADBLOCK=0
//
// Camada 1 (rede): cancela pedidos a servidores de anúncio e rastreio.
// Camada 2 (player): o vídeo do anúncio pode vir do mesmo servidor da música
//   (googlevideo.com), então bloquear por endereço não basta. A lista de anúncios
//   chega no JSON do player; ela é apagada antes de o player ler.
// =========================================================================
const { webFrameMain } = require('electron');

const BLOCKED_URLS = [
  '*://*.doubleclick.net/*',
  '*://*.googlesyndication.com/*',
  '*://*.googleadservices.com/*',
  '*://*.youtube.com/pagead/*',
  '*://*.youtube.com/api/stats/ads*',
  '*://*.youtube.com/get_midroll_info*'
];

const PLAYER_HOSTS = new Set(['www.youtube.com', 'www.youtube-nocookie.com']);

const isEnabled = () => !process.argv.includes('--no-adblock') && process.env.FUBASCORD_ADBLOCK !== '0';

const isPlayerFrame = (url) => {
  try {
    const u = new URL(url);
    return PLAYER_HOSTS.has(u.hostname) && u.pathname.startsWith('/embed/');
  } catch { return false; }
};

// Roda DENTRO do iframe do YouTube (vai como texto): não pode usar nada deste arquivo.
function cleanPlayerResponses() {
  if (window.__fubasAdblock) return;
  window.__fubasAdblock = { cleaned: 0 };
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];

  const strip = (data) => {
    if (!data || typeof data !== 'object') return data;
    for (const target of [data, data.playerResponse]) {
      if (!target || typeof target !== 'object') continue;
      for (const key of AD_KEYS) {
        if (key in target) { delete target[key]; window.__fubasAdblock.cleaned++; }
      }
    }
    return data;
  };

  const parse = JSON.parse;
  JSON.parse = function (...args) { return strip(parse.apply(this, args)); };
  const json = Response.prototype.json;
  Response.prototype.json = function () { return json.call(this).then(strip); };
}

function setupAdblock(ses, webContents) {
  if (!isEnabled()) return false;

  let blocked = 0;
  ses.webRequest.onBeforeRequest({ urls: BLOCKED_URLS }, (details, callback) => {
    blocked++;
    console.log(`[adblock] bloqueado #${blocked}: ${new URL(details.url).hostname}`);
    callback({ cancel: true });
  });

  const script = `(${cleanPlayerResponses})()`;
  webContents.on('did-frame-navigate', (_e, url, _code, _status, isMainFrame, processId, routingId) => {
    if (isMainFrame || !isPlayerFrame(url)) return;
    const frame = webFrameMain.fromId(processId, routingId);
    frame?.executeJavaScript(script)
      .then(() => console.log('[adblock] filtro ativo no player'))
      .catch(err => console.warn('[adblock] não entrou no player:', err.message));
  });

  console.log('[adblock] ligado');
  return true;
}

module.exports = { setupAdblock };
