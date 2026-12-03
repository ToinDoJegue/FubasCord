// Validação de tudo que chega do navegador. O servidor nunca confia no cliente.

export class UserError extends Error {
  constructor(message) {
    super(message);
    this.expose = true;
  }
}

export function fail(message) {
  throw new UserError(message);
}

export function normUser(value) {
  return String(value ?? '').trim().toLowerCase();
}

export const USERNAME_RE = /^[a-z0-9._-]{2,20}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/;
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
// Caracteres proibidos em emojis/ícones: impedem quebrar HTML ou atributos onclick no cliente.
const UNSAFE_SYMBOL_RE = /[<>"'`&\\\u0000-\u001f\u007f]/;
const DATA_IMAGE_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
export const MAX_IMAGE_CHARS = 2_500_000;

export function cleanText(value, { max, min = 0, field = 'Texto' }) {
  if (typeof value !== 'string') value = '';
  const text = value.trim();
  if (text.length < min) fail(`${field} é obrigatório.`);
  if (text.length > max) fail(`${field} pode ter no máximo ${max} caracteres.`);
  return text;
}

export function cleanUsername(value) {
  const username = normUser(value);
  if (!USERNAME_RE.test(username)) fail('O @usuário deve ter de 2 a 20 caracteres: letras minúsculas, números, ponto, _ ou -.');
  return username;
}

export function cleanColor(value, fallback = '#5865f2') {
  const color = String(value ?? '').trim().toLowerCase();
  return COLOR_RE.test(color) ? color : fallback;
}

export function cleanSymbol(value, fallback) {
  const symbol = String(value ?? '').trim();
  if (!symbol || symbol.length > 16 || UNSAFE_SYMBOL_RE.test(symbol)) return fallback;
  return symbol;
}

export function requireSymbol(value) {
  const symbol = cleanSymbol(value, null);
  if (!symbol) fail('Emoji inválido.');
  return symbol;
}

export function cleanId(value) {
  const id = String(value ?? '');
  if (!ID_RE.test(id)) fail('Identificador inválido.');
  return id;
}

export function cleanImage(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > MAX_IMAGE_CHARS || !DATA_IMAGE_RE.test(value)) {
    fail('Imagem inválida ou grande demais.');
  }
  return value;
}

export function cleanStatus(value) {
  return ['online', 'idle', 'dnd'].includes(value) ? value : 'online';
}

export function cleanUrl(value) {
  const url = String(value ?? '').trim();
  if (!url) return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail('URL inválida.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') fail('A URL precisa começar com http:// ou https://');
  return parsed.toString();
}

export function cleanInviteCode(value) {
  const code = String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (code.length < 3 || code.length > 24 || !/^[A-Z0-9_-]+$/.test(code)) {
    fail('O código de convite precisa ter de 3 a 24 letras/números.');
  }
  return code;
}
