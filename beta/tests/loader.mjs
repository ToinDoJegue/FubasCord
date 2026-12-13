// Redireciona os imports do Firebase (CDN) para stubs locais, para testar os módulos em Node
const STUB = new URL('./firebase-stub.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('https://www.gstatic.com/firebasejs/')) return { url: STUB, shortCircuit: true };
  return next(specifier, context);
}
