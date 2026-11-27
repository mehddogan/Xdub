// Xdub – rehber sayfası dil seçimi · Geliştiren: Mehti Doğan
(() => {
  const q = new URLSearchParams(location.search).get('lang');
  const lang = q === 'en' || q === 'tr' ? q : (navigator.language || '').toLowerCase().startsWith('tr') ? 'tr' : 'en';
  document.body.className = lang;
  document.documentElement.lang = lang;
  document.getElementById('sw-' + lang).classList.add('on');
})();
