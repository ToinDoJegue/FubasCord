// Monta o zip que o botão "Instalar adblock" do site baixa:
//   node scripts/make-adblock-zip.js   (depois de gerar o app com electron-builder)
// Junta o app.asar gerado com o atualizador e o LEIA-ME, em ../beta/downloads/.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const asar = path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar');
const extras = path.join(__dirname, 'atualizador');
const out = path.join(root, '..', 'beta', 'downloads', 'FubasCord-adblock.zip');

if (!fs.existsSync(asar)) throw new Error('Gere o app antes: npx electron-builder --win nsis --x64');
const version = require(path.join(root, 'package.json')).version;
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'fubascord-adblock-'));
const folder = path.join(stage, `FubasCord-adblock-${version}`);
fs.mkdirSync(folder);
fs.copyFileSync(asar, path.join(folder, 'app.asar'));
for (const f of fs.readdirSync(extras)) fs.copyFileSync(path.join(extras, f), path.join(folder, f));

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });
execFileSync('powershell.exe', ['-NoProfile', '-Command',
  `Compress-Archive -Path '${folder}' -DestinationPath '${out}'`], { stdio: 'inherit' });
fs.rmSync(stage, { recursive: true, force: true });
console.log(`Pronto: ${path.relative(path.join(root, '..'), out)} (${version})`);
