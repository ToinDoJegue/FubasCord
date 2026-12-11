// Seletor de tela do FubasCord para Windows
(async () => {
  const grid = document.getElementById('grid');
  const shareBtn = document.getElementById('share');
  const audioWrap = document.getElementById('audio-wrap');
  const audioBox = document.getElementById('audio');
  const tabs = { screen: document.getElementById('tab-screen'), window: document.getElementById('tab-window') };

  const data = await window.picker.get();
  if (!data) { window.picker.done(null); return; }

  let kind = 'screen';
  let selected = null;
  audioWrap.hidden = !data.audioAvailable;

  function render() {
    const list = data.sources.filter(s => (kind === 'screen') === s.isScreen);
    grid.replaceChildren();
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = kind === 'screen' ? 'Nenhuma tela encontrada.' : 'Nenhuma janela aberta para compartilhar.';
      grid.append(empty);
    }
    list.forEach((s, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'src';
      btn.setAttribute('aria-pressed', String(s.id === selected));
      const thumb = document.createElement('div');
      thumb.className = 'thumb';
      if (s.thumbnail) thumb.style.backgroundImage = `url("${s.thumbnail}")`;
      const name = document.createElement('div');
      name.className = 'name';
      if (s.icon) { const img = document.createElement('img'); img.src = s.icon; img.alt = ''; name.append(img); }
      const label = document.createElement('span');
      label.textContent = s.isScreen ? (list.length > 1 ? `Tela ${i + 1}` : 'Tela inteira') : s.name;
      label.title = s.name;
      name.append(label);
      btn.append(thumb, name);
      btn.addEventListener('click', () => { selected = s.id; render(); });
      btn.addEventListener('dblclick', () => { selected = s.id; finish(); });
      grid.append(btn);
    });
    shareBtn.disabled = !selected;
  }

  function setKind(next) {
    kind = next;
    tabs.screen.setAttribute('aria-selected', String(next === 'screen'));
    tabs.window.setAttribute('aria-selected', String(next === 'window'));
    render();
  }

  function finish() {
    if (!selected) return;
    window.picker.done({ id: selected, audio: audioBox.checked });
  }

  tabs.screen.addEventListener('click', () => setKind('screen'));
  tabs.window.addEventListener('click', () => setKind('window'));
  shareBtn.addEventListener('click', finish);
  document.getElementById('cancel').addEventListener('click', () => window.picker.done(null));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.picker.done(null);
    if (e.key === 'Enter' && selected) finish();
  });

  const screens = data.sources.filter(s => s.isScreen);
  if (screens.length === 1) selected = screens[0].id;
  render();
})();
