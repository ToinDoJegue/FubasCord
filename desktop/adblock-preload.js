// Só o executável carrega este arquivo. Na página do FubasCord ele cria o botão do
// adblock; no iframe do YouTube ele instala o filtro, antes de qualquer script da página.
const { contextBridge, ipcRenderer } = require('electron');

// ------------------------------------------------------------------ filtro do player
// Roda no mundo da página do YouTube: não pode usar nada de fora da função.
function filterPlayer(enabled) {
  const status = window.__fubasAdblock = { enabled, cleaned: 0 };
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];

  const strip = (data) => {
    if (!status.enabled || !data || typeof data !== 'object') return data;
    // O player recebe a resposta por /player ou, em parte das sessões, dentro de /navigation/resolve_url
    const prefetched = data.endpoint?.watchEndpoint?.unserializedPrefetchData?.playerResponse;
    for (const target of [data, data.playerResponse, prefetched]) {
      if (!target || typeof target !== 'object') continue;
      for (const key of AD_KEYS) {
        if (key in target) { delete target[key]; status.cleaned++; }
      }
    }
    return data;
  };

  const parse = JSON.parse;
  JSON.parse = function (...args) { return strip(parse.apply(this, args)); };
  const json = Response.prototype.json;
  Response.prototype.json = function () { return json.call(this).then(strip); };
}

if (!process.isMainFrame && /^www\.youtube(-nocookie)?\.com$/.test(location.hostname) && location.pathname.startsWith('/embed/')) {
  contextBridge.executeInMainWorld({ func: filterPlayer, args: [ipcRenderer.sendSync('adblock:player')] });
}

// ------------------------------------------------------------------ botão
function paint(button, enabled) {
  button.setAttribute('aria-pressed', String(enabled));
  button.textContent = enabled ? 'Adblock ligado' : 'Adblock desligado';
  button.title = enabled
    ? 'Clique para desligar. Vale a partir da próxima música.'
    : 'Clique para ligar. Vale a partir da próxima música.';
  button.style.color = enabled ? '#7ee2a8' : '#b6bbd6';
  button.style.borderColor = enabled ? '#7ee2a8' : '#6c7397';
}

window.addEventListener('DOMContentLoaded', async () => {
  if (!process.isMainFrame) return;
  const header = document.querySelector('#music-panel > div');
  if (!header) return;
  const initial = await ipcRenderer.invoke('adblock:get');
  if (typeof initial !== 'boolean') return;

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'desktop-adblock-btn';
  button.style.cssText = 'margin-left:auto;padding:4px 10px;border:1px solid;border-radius:999px;background:transparent;font-size:11px;font-weight:600;white-space:nowrap;cursor:pointer';
  paint(button, initial);

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const enabled = await ipcRenderer.invoke('adblock:set', button.getAttribute('aria-pressed') !== 'true');
      if (typeof enabled === 'boolean') paint(button, enabled);
    } finally {
      button.disabled = false;
    }
  });

  header.insertBefore(button, document.getElementById('music-settings-btn'));
});
