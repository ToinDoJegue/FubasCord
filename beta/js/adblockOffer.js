// =========================================================================
// Botão "Instalar adblock" no painel de música. Só aparece no programa para
// Windows (no navegador o adblock não funciona) e some quando o adblock já está
// instalado: aí o próprio programa põe o botão "Adblock ligado/desligado" ali.
// O zip vem de beta/downloads/ e é montado com: npm run pacote-adblock (desktop/).
// =========================================================================
import { showToast } from './utils.js';

const ZIP_URL = './downloads/FubasCord-adblock.zip';
const BUTTON_ID = 'web-adblock-install';
const DESKTOP_BUTTON_ID = 'desktop-adblock-btn';   // criado pelo programa (desktop/adblock-preload.js)

const inDesktopApp = () => /\bElectron\//.test(navigator.userAgent);

function makeButton() {
  const link = document.createElement('a');
  link.id = BUTTON_ID;
  link.href = ZIP_URL;
  link.download = 'FubasCord-adblock.zip';
  link.textContent = 'Instalar adblock';
  link.title = 'Baixa o adblock do FubasCord. Depois, abra o LEIA-ME dentro do zip.';
  link.className = 'ml-auto px-2.5 py-1 rounded-full border border-[#6c7397] text-[11px] font-semibold text-[#b6bbd6] hover:text-white hover:border-white whitespace-nowrap';
  link.addEventListener('click', () => {
    showToast('Salve o zip, extraia e siga o LEIA-ME que vem dentro dele.');
  });
  return link;
}

export function initAdblockOffer() {
  if (!inDesktopApp()) return;
  const header = document.querySelector('#music-panel > div');
  if (!header) return;

  const sync = () => {
    const installed = Boolean(document.getElementById(DESKTOP_BUTTON_ID));
    const offer = document.getElementById(BUTTON_ID);
    if (installed && offer) offer.remove();
    if (!installed && !offer) header.insertBefore(makeButton(), document.getElementById('music-settings-btn'));
  };
  sync();
  // O botão do programa pode chegar depois deste script
  new MutationObserver(sync).observe(header, { childList: true });
}
