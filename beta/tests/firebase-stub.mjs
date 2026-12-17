// Stub mínimo do SDK do Firebase: registra as escritas em globalThis.__writes
globalThis.__writes = [];
globalThis.__docs = {};
const rec = (op) => async (ref, data, opts) => { globalThis.__writes.push({ op, path: ref?.path, data, opts }); return { id: 'fake' }; };
export const initializeApp = () => ({});
export const getAuth = () => ({});
export const signInAnonymously = async () => {};
export const signInWithCustomToken = async () => {};
export const onAuthStateChanged = () => {};
export const getFirestore = () => ({});
export const collection = (_db, ...p) => ({ path: p.join('/') });
export const doc = (_db, ...p) => ({ path: p.join('/') });
export const setDoc = rec('setDoc');
export const updateDoc = rec('updateDoc');
export const deleteDoc = rec('deleteDoc');
export const addDoc = rec('addDoc');
export const getDoc = async (ref) => {
  const d = globalThis.__docs[ref.path];
  return { exists: () => Boolean(d), data: () => d };
};
globalThis.__snap = {};
export const onSnapshot = (ref, cb) => { if (ref?.path && typeof cb === 'function') globalThis.__snap[ref.path] = cb; return () => {}; };
export const query = (ref) => ref;
export const limit = () => null;
export const getDocs = async (ref) => {
  const docs = Object.keys(globalThis.__docs).filter(p => p.startsWith(ref.path + '/'));
  return { empty: docs.length === 0, size: docs.length };
};
export const arrayUnion = (...v) => ({ __op: 'arrayUnion', v });
export const arrayRemove = (...v) => ({ __op: 'arrayRemove', v });
export const Bytes = { fromUint8Array: (u) => ({ toUint8Array: () => u }) };
export class FieldPath { constructor(...p) { this.segments = p; } }
export const runTransaction = async (_db, fn) => fn({
  get: async (ref) => { const d = globalThis.__docs[ref.path]; return { exists: () => Boolean(d), data: () => d }; },
  set: (ref, data) => { globalThis.__writes.push({ op: 'tx.set', path: ref?.path, data }); },
  delete: (ref) => { globalThis.__writes.push({ op: 'tx.delete', path: ref?.path }); }
});
