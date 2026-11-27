// Xdub – videonun üstünde Türkçe altyazı
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

(() => {
  if (window.__xdubLoaded) return;
  window.__xdubLoaded = true;

  let box = null;
  let hideTimer = null;
  let style = { subtitleColor: '#FFD400', subtitleSize: 28 };

  function container() {
    return document.fullscreenElement || document.body;
  }

  function ensureBox() {
    if (!box) {
      box = document.createElement('div');
      box.id = 'xdub-subtitle';
      box.setAttribute('aria-live', 'polite');
    }
    const parent = container();
    if (box.parentNode !== parent) parent.appendChild(box);
    applyStyle();
    return box;
  }

  function applyStyle() {
    if (!box) return;
    box.style.color = style.subtitleColor;
    box.style.fontSize = `${style.subtitleSize}px`;
  }

  function show(text, final) {
    const el = ensureBox();
    el.textContent = text;
    el.classList.add('xdub-visible');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, final ? 2500 : 6000);
  }

  function hide() {
    if (box) box.classList.remove('xdub-visible');
  }

  document.addEventListener('fullscreenchange', () => { if (box) ensureBox(); });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'xdub-subtitle') show(msg.text, msg.final);
    else if (msg.type === 'xdub-clear') hide();
    else if (msg.type === 'xdub-style') {
      style = { ...style, ...msg.settings };
      applyStyle();
    }
  });
})();
