// =========================================================================
// FubasCord para Windows
// Abre o site oficial numa janela própria. Atualizações chegam sozinhas:
// tudo o que for enviado ao GitHub aparece aqui na próxima abertura.
// =========================================================================
const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell, Menu } = require('electron');
const path = require('path');
const { setupAdblock } = require('./adblock');

const APP_URL = 'https://toindojegue.github.io/FubasCord/beta/';
const APP_ORIGIN = new URL(APP_URL).origin;
const ALLOWED_PERMISSIONS = new Set([
  'media', 'display-capture', 'notifications', 'fullscreen',
  'clipboard-sanitized-write', 'clipboard-read', 'speaker-selection'
]);

// Voz e vídeo continuam rodando com a janela minimizada
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.setAppUserModelId('com.toindojegue.fubascord');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;

const originOf = (url) => {
  try { return new URL(url).origin; } catch { return ''; }
};

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: 'FubasCord',
    backgroundColor: '#0b0e1a',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'adblock-preload.js'),
      nodeIntegrationInSubFrames: true, // só leva o preload ao iframe do YouTube; não dá Node à página
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  setupAdblock(session.defaultSession, mainWindow.webContents, APP_ORIGIN);
  mainWindow.loadURL(APP_URL);

  // Sem internet: mostra uma tela simples com "Tentar de novo"
  mainWindow.webContents.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) mainWindow.loadFile(path.join(__dirname, 'offline.html'));
  });

  // Links de fora abrem no navegador normal
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (originOf(url) === APP_ORIGIN) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  // Atalhos: F5 / Ctrl+R recarrega, F11 tela cheia, Ctrl +/-/0 zoom, Ctrl+Shift+I ferramentas
  mainWindow.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const wc = mainWindow.webContents;
    const ctrl = input.control || input.meta;
    if (input.key === 'F5' || (ctrl && input.key.toLowerCase() === 'r')) { wc.reload(); e.preventDefault(); }
    else if (input.key === 'F11') { mainWindow.setFullScreen(!mainWindow.isFullScreen()); e.preventDefault(); }
    else if (ctrl && (input.key === '=' || input.key === '+')) { wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4)); e.preventDefault(); }
    else if (ctrl && input.key === '-') { wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3)); e.preventDefault(); }
    else if (ctrl && input.key === '0') { wc.setZoomLevel(0); e.preventDefault(); }
    else if (ctrl && input.shift && input.key.toLowerCase() === 'i') { wc.toggleDevTools(); e.preventDefault(); }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ------------------------------------------------------------------ permissões
function setupPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = originOf(details?.requestingUrl || wc.getURL());
    callback(origin === APP_ORIGIN && ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    return originOf(requestingOrigin) === APP_ORIGIN && ALLOWED_PERMISSIONS.has(permission);
  });

  // "Compartilhar tela": abre o seletor do FubasCord com as telas e janelas
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      if (originOf(request.securityOrigin || request.frame?.url) !== APP_ORIGIN) return callback({});
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: true
      });
      const choice = await openScreenPicker(sources, Boolean(request.audioRequested));
      const source = choice && sources.find(s => s.id === choice.id);
      if (!source) return callback({});
      const streams = { video: source };
      if (choice.audio && process.platform === 'win32') streams.audio = 'loopback';
      callback(streams);
    } catch (err) {
      console.error('Erro ao escolher tela:', err);
      callback({});
    }
  }, { useSystemPicker: false });
}

// ------------------------------------------------------------------ seletor de tela
let pickerWindow = null;
let pendingPick = null;

function openScreenPicker(sources, audioRequested) {
  if (pickerWindow) { pickerWindow.focus(); return Promise.resolve(null); }
  return new Promise((resolve) => {
    pendingPick = {
      resolve,
      payload: {
        audioAvailable: audioRequested && process.platform === 'win32',
        sources: sources.map(s => ({
          id: s.id,
          name: s.name,
          isScreen: s.id.startsWith('screen:'),
          thumbnail: s.thumbnail?.isEmpty() ? '' : s.thumbnail.toDataURL(),
          icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : ''
        }))
      }
    };
    pickerWindow = new BrowserWindow({
      width: 760,
      height: 600,
      parent: mainWindow || undefined,
      modal: Boolean(mainWindow),
      resizable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      title: 'Compartilhar tela',
      backgroundColor: '#131829',
      autoHideMenuBar: true,
      icon: path.join(__dirname, 'build', 'icon.png'),
      webPreferences: {
        preload: path.join(__dirname, 'picker-preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    });
    pickerWindow.once('ready-to-show', () => pickerWindow.show());
    pickerWindow.loadFile(path.join(__dirname, 'picker.html'));
    pickerWindow.on('closed', () => {
      pickerWindow = null;
      if (pendingPick) { pendingPick.resolve(null); pendingPick = null; }
    });
  });
}

ipcMain.handle('picker:get', (e) => {
  if (!pickerWindow || e.sender !== pickerWindow.webContents) return null;
  return pendingPick?.payload || null;
});

ipcMain.on('picker:done', (e, result) => {
  if (!pickerWindow || e.sender !== pickerWindow.webContents || !pendingPick) return;
  const valid = result && typeof result.id === 'string' && pendingPick.payload.sources.some(s => s.id === result.id);
  pendingPick.resolve(valid ? { id: result.id, audio: Boolean(result.audio) } : null);
  pendingPick = null;
  pickerWindow.close();
});

// ------------------------------------------------------------------ ciclo de vida
app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  setupPermissions();
  createMainWindow();
});

app.on('window-all-closed', () => app.quit());
