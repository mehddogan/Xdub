// Xdub – açılır pencere
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

const $ = (id) => document.getElementById(id);
// anahtar ayrı kaydedilir (Kaydet düğmesiyle); diğer ayarlar değiştikçe kaydedilir
const fields = Object.keys(XDUB_DEFAULTS).filter((k) => k !== 'apiKey' && k !== 'claudeKey');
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
  renderKey();
}

function renderKey(editing, editingClaude) {
  const has = !!settings.apiKey && !editing;
  $('keyEdit').hidden = has;
  $('keySaved').hidden = !has;
  const hasC = !!settings.claudeKey && !editingClaude;
  $('claudeEdit').hidden = hasC;
  $('claudeSaved').hidden = !hasC;
}

// Chrome senkron depolamasının yazma sınırına takılmamak için kısa gecikmeyle kaydet
let saveTimer = null;
function save(now) {
  clearTimeout(saveTimer);
  const write = () => chrome.storage.sync.set({ settings }).catch(() => {});
  if (now) return write();
  saveTimer = setTimeout(write, 350);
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

// ---------- API anahtarı ----------
async function saveKey() {
  const key = $('apiKey').value.trim();
  const msg = $('keyMsg');
  if (!key) { msg.hidden = false; msg.textContent = T('errNoKey'); return; }
  const btn = $('saveKey');
  btn.disabled = true;
  msg.hidden = false;
  msg.textContent = T('keyChecking');
  const r = await chrome.runtime.sendMessage({ target: 'background', type: 'checkKey', key }).catch(() => null);
  btn.disabled = false;
  if (!r || !r.ok) {
    msg.textContent = T('keyInvalid');
    return;
  }
  settings.apiKey = key;
  await save(true);
  $('apiKey').value = '';
  msg.hidden = true;
  renderKey();
}

async function saveClaude() {
  const key = $('claudeKey').value.trim();
  const msg = $('claudeMsg');
  msg.hidden = false;
  if (!key) {               // boş bırakıp kaydetmek Claude'u kapatır
    settings.claudeKey = '';
    await save(true);
    msg.hidden = true;
    renderKey();
    return;
  }
  const btn = $('saveClaude');
  btn.disabled = true;
  msg.textContent = T('keyChecking');
  const r = await chrome.runtime.sendMessage({ target: 'background', type: 'checkClaudeKey', key }).catch(() => null);
  btn.disabled = false;
  if (!r || !r.ok) { msg.textContent = T('keyInvalid'); return; }
  settings.claudeKey = key;
  await save(true);
  $('claudeKey').value = '';
  msg.hidden = true;
  renderKey();
}

$('saveClaude').addEventListener('click', saveClaude);
$('claudeKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveClaude(); });
$('changeClaude').addEventListener('click', () => { renderKey(false, true); $('claudeKey').focus(); });

$('saveKey').addEventListener('click', saveKey);
$('apiKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveKey(); });
$('changeKey').addEventListener('click', () => {
  renderKey(true);
  $('apiKey').focus();
});

// Fare tekerleği açılır listelerin üstünden geçince seçim yanlışlıkla değişmesin
document.querySelectorAll('select').forEach((sel) => {
  sel.addEventListener('wheel', (e) => { e.preventDefault(); sel.blur(); window.scrollBy(0, e.deltaY); }, { passive: false });
});

$('reset').addEventListener('click', () => {
  settings = { ...XDUB_DEFAULTS, apiKey: settings.apiKey, claudeKey: settings.claudeKey, uiLang: settings.uiLang, settingsVersion: XDUB_SETTINGS_VERSION };
  translateUi();
  render();
  save();
});

$('guideLink').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL(`guide.html?lang=${lang}`) });
});

// ---------- durum ----------
function showState(state) {
  const running = !!state.running;
  const st = $('status');
  st.textContent = state.status || (running ? '…' : T('ready'));
  st.classList.toggle('on', running && state.phase !== 'ready');
  st.classList.toggle('ready', running && state.phase === 'ready');

  const preparing = running && state.phase === 'preparing';
  $('progress').hidden = !preparing;
  $('progressFill').style.width = `${preparing ? (state.pct || 0) : 0}%`;
  $('hint').hidden = !preparing;
  $('hint').textContent = T('stPreparingHint');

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
  if (!settings.claudeKey && !settings.apiKey) {
    showState({ error: T('errNoKey') });
    renderKey(false, true);
    $('claudeKey').focus();
    return;
  }
  if (settings.dubVoice && !settings.apiKey) {
    showState({ error: T('errNoGeminiKey') });
    renderKey(true);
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
  lang = xdubUiLang(settings);
  translateUi();
  render();
  refreshState();
})();
