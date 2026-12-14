// Netflix: mudar o tempo direto no <video> trava o player deles (erro M7375).
// Este pedaço roda no contexto da página e usa o player da própria Netflix.
(() => {
  if (window.__fubasNetflix) return;
  window.__fubasNetflix = true;

  function nfPlayer() {
    try {
      const vp = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
      const ids = vp?.getAllPlayerSessionIds?.() || [];
      const id = ids.find(i => String(i).startsWith('watch')) || ids[0];
      return id ? vp.getVideoPlayerBySessionId(id) : null;
    } catch (e) {
      return null;
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.source !== 'fubas-agent') return;
    const p = nfPlayer();
    const ok = Boolean(p);
    try {
      if (p && e.data.cmd === 'seek') p.seek(Math.max(0, Math.round(Number(e.data.ms) || 0)));
      else if (p && e.data.cmd === 'play') p.play();
      else if (p && e.data.cmd === 'pause') p.pause();
    } catch (err) { /* cai no plano B do agent */ }
    window.postMessage({ source: 'fubas-netflix', id: e.data.id, ok }, '*');
  });
})();
