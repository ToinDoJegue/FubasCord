// Gera build/icon.png (512x512) a partir de build/icon.svg
const path = require('path');
const sharp = require('sharp');

const src = path.join(__dirname, '..', 'build', 'icon.svg');
const out = path.join(__dirname, '..', 'build', 'icon.png');

sharp(src, { density: 300 })
  .resize(512, 512)
  .png()
  .toFile(out)
  .then(() => console.log('Ícone gerado em', out))
  .catch((err) => { console.error(err); process.exit(1); });
