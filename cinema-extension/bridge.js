// Ponte entre a página do FubasCord e a extensão (roda dentro do site do FubasCord)
(() => {
  if (window.__fubasCinemaBridge) return;
  window.__fubasCinemaBridge = true;
  let port = null;
  let dead = false;

  function connect() {
    if (dead || port) return;
    try {
      port = chrome.runtime.connect({ name: 'page' });
    } catch (e) {
      dead = true; // extensão foi atualizada ou removida: recarregue a página
      return;
    }
    port.onMessage.addListener((m) => window.postMessage({ ...m, source: 'fubascord-ext' }, '*'));
    port.onDisconnect.addListener(() => {
      port = null;
      setTimeout(connect, 1000);
    });
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'fubascord-page') return;
    const { source, ...msg } = e.data;
    if (!port) connect();
    try { port?.postMessage(msg); } catch (err) { port = null; }
  });

  connect();
})();
