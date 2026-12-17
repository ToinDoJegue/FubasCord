// =========================================================================
// ARQUIVOS MP3 DA FILA
// Um documento do Firestore aceita até 1 MB, então cada MP3 vai em pedaços
// musicFiles/{fileId}_{i}. Os pedaços são apagados quando a música sai da fila.
// =========================================================================
import { state } from './state.js';
import { docPath, getDoc, setDoc, deleteDoc, Bytes } from './firebase.js';

export const MAX_MP3_BYTES = 10 * 1024 * 1024;
const CHUNK_BYTES = 900 * 1024;
const MAX_CHUNKS = Math.ceil(MAX_MP3_BYTES / CHUNK_BYTES);
const FILE_ID_RE = /^f-[a-z0-9-]{4,40}$/;

const cache = new Map();       // fileId -> Promise<url do blob>
const uploading = new Set();   // enviados agora, ainda fora da fila

const chunkRef = (fileId, i) => docPath('musicFiles', `${fileId}_${i}`);
export const isValidFile = (it) => FILE_ID_RE.test(it?.fileId || '') && Number.isInteger(it.chunks) && it.chunks > 0 && it.chunks <= MAX_CHUNKS;
export const isMp3 = (file) => /\.mp3$/i.test(file.name) || file.type === 'audio/mpeg';
export const titleFromFile = (file) => (file.name.replace(/\.mp3$/i, '').replace(/_/g, ' ').trim() || 'Música sem nome').slice(0, 140);

function readDuration(url) {
  return new Promise((resolve, reject) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => (Number.isFinite(a.duration) && a.duration > 0 ? resolve(a.duration) : reject(new Error('duração inválida')));
    a.onerror = () => reject(new Error('MP3 inválido'));
    a.src = url;
  });
}

export async function uploadMp3(file, onProgress = () => {}) {
  const url = URL.createObjectURL(file);
  let duration;
  try { duration = await readDuration(url); } catch (e) { URL.revokeObjectURL(url); throw e; }

  const fileId = `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const chunks = Math.ceil(file.size / CHUNK_BYTES);
  const item = { fileId, chunks, duration };
  uploading.add(fileId);
  cache.set(fileId, Promise.resolve(url));
  try {
    if (state.isCloudReady) {
      for (let i = 0; i < chunks; i++) {
        const part = new Uint8Array(await file.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES).arrayBuffer());
        await setDoc(chunkRef(fileId, i), { data: Bytes.fromUint8Array(part) });
        onProgress((i + 1) / chunks);
      }
    }
    return item;
  } catch (e) {
    deleteMp3(item);
    throw e;
  }
}

export const finishUpload = (fileId) => uploading.delete(fileId);

// Baixa uma vez e reaproveita. Erro com code 'missing' = o arquivo não existe mais.
export function loadMp3(item) {
  if (cache.has(item.fileId)) return cache.get(item.fileId);
  const job = (async () => {
    if (!isValidFile(item)) throw Object.assign(new Error('arquivo inválido'), { code: 'missing' });
    const snaps = await Promise.all(Array.from({ length: item.chunks }, (_, i) => getDoc(chunkRef(item.fileId, i))));
    if (snaps.some(s => !s.exists())) throw Object.assign(new Error('arquivo apagado'), { code: 'missing' });
    return URL.createObjectURL(new Blob(snaps.map(s => s.data().data.toUint8Array()), { type: 'audio/mpeg' }));
  })();
  cache.set(item.fileId, job);
  job.catch(() => cache.delete(item.fileId));
  return job;
}

export function deleteMp3(item) {
  if (!isValidFile(item)) return;
  uploading.delete(item.fileId);
  if (!state.isCloudReady) return;
  for (let i = 0; i < item.chunks; i++) deleteDoc(chunkRef(item.fileId, i)).catch(() => {});
}

// Libera da memória o que já saiu da fila
export function pruneMp3Cache(items) {
  const keep = new Set(items.filter(Boolean).map(it => it.fileId));
  for (const [id, job] of cache) {
    if (keep.has(id) || uploading.has(id)) continue;
    cache.delete(id);
    job.then(url => URL.revokeObjectURL(url)).catch(() => {});
  }
}
