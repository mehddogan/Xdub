// Xdub – açılır pencere
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

const $ = (id) => document.getElementById(id);
const fields = Object.keys(XDUB_DEFAULTS);
let settings = { ...XDUB_DEFAULTS };
let lang = 'tr';
const T = (k, ...a) => xdubT(k, lang, ...a);

function fillSelect(el, items, selected) {
  el.innerHTML = '';
  for (const [value, label] of items) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    el.appendChild(o);
  }
  el.value = selected;
}

function translateUi() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = T(el.dataset.i18n); });
  fillSelect($('targetLanguage'),
    Object.entries(XDUB_LANGS).map(([code, n]) => [code, n[lang]]), settings.targetLanguage);
  fillSelect($('maleVoice'), XDUB_VOICES.male.map((v) => [v, v]), settings.maleVoice);
  fillSelect($('femaleVoice'), XDUB_VOICES.female.map((v) => [v, v]), settings.femaleVoice);
}

function render() {
  for (const k of fields) {
    const el = $(k);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!settings[k];
    else el.value = settings[k];
  }
  $('duckVolumeVal').textContent = `%${settings.duckVolume}`;
  $('dubVolumeVal').textContent = `%${settings.dubVolume}`;
  $('subtitleSizeVal').textContent = `${settings.subtitleSize} px`;
  const auto = settings.voiceMode === 'auto';
  $('maleVoice').disabled = !(auto || settings.voiceMode === 'male');
  $('femaleVoice').disabled = !(auto || settings.voiceMode === 'female');
}

// Chrome senkron depolamasının yazma sınırına takılmamak için kısa gecikmeyle kaydet
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.sync.set({ settings }).catch(() => {}), 350);
}

function readField(k) {
  const el = $(k);
  if (el.type === 'checkbox') return el.checked;
  if (el.type === 'range') return Number(el.value);
  return el.value.trim();
}

for (const k of fields) {
  const el = $(k);
  if (!el) continue;
  el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
    settings[k] = readField(k);
    if (k === 'uiLang') {
      lang = xdubUiLang(settings);
      translateUi();
      refreshState();
    }
    render();
    save();
  });
}

$('reset').addEventListener('click', () => {
  settings = { ...XDUB_DEFAULTS, apiKey: settings.apiKey, uiLang: settings.uiLang };
  translateUi();
  render();
  save();
});

$('guideLink').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL(`guide.html?lang=${lang}`) });
});

function showState(state) {
  const running = !!state.running;
  const st = $('status');
  st.textContent = state.status || (running ? '…' : T('ready'));
  st.classList.toggle('on', running);
  const btn = $('toggle');
  btn.textContent = running ? T('stop') : T('start');
  btn.classList.toggle('stop', running);
  btn.disabled = false;
  const err = $('error');
  err.hidden = !state.error;
  err.textContent = state.error || '';
}

async function refreshState() {
  const { state = {} } = await chrome.storage.session.get('state');
  showState(state);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.state) showState(changes.state.newValue || {});
});

$('toggle').addEventListener('click', async () => {
  const { state = {} } = await chrome.storage.session.get('state');
  const btn = $('toggle');
  btn.disabled = true;

  if (state.running) {
    await chrome.runtime.sendMessage({ target: 'background', type: 'stop' });
    return;
  }
  if (!settings.apiKey) {
    showState({ error: T('errNoKey') });
    $('apiKey').focus();
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/(www|m)\.youtube\.com\/(watch|shorts|live)/.test(tab.url || '')) {
    showState({ error: T('errNotYoutube') });
    return;
  }
  await chrome.runtime.sendMessage({ target: 'background', type: 'start', tabId: tab.id });
});

(async () => {
  const stored = await chrome.storage.sync.get('settings');
  settings = { ...XDUB_DEFAULTS, ...(stored.settings || {}) };
  // eski sürümden kalan anahtarı taşı
  if (!settings.apiKey) {
    const old = await chrome.storage.local.get('settings');
    if (old.settings && old.settings.apiKey) { settings.apiKey = old.settings.apiKey; save(); }
  }
  lang = xdubUiLang(settings);
  translateUi();
  render();
  refreshState();
})();
