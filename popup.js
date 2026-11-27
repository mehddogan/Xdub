// Xdub – açılır pencere
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

const DEFAULTS = {
  apiKey: '',
  targetLanguage: 'tr',
  duckVolume: 15,
  originalVolume: 100,
  dubVolume: 100,
  subtitles: true,
  subtitleColor: '#FFD400',
  subtitleSize: 28,
  echo: false
};

const $ = (id) => document.getElementById(id);
const fields = Object.keys(DEFAULTS);
let settings = { ...DEFAULTS };

function render() {
  for (const k of fields) {
    const el = $(k);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!settings[k];
    else el.value = settings[k];
  }
  $('duckVolumeVal').textContent = `%${settings.duckVolume}`;
  $('originalVolumeVal').textContent = `%${settings.originalVolume}`;
  $('dubVolumeVal').textContent = `%${settings.dubVolume}`;
  $('subtitleSizeVal').textContent = `${settings.subtitleSize} px`;
}

async function save() {
  await chrome.storage.local.set({ settings });
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'settings', settings }).catch(() => {});
  chrome.runtime.sendMessage({ target: 'background', type: 'style', settings }).catch(() => {});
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
  el.addEventListener('input', () => {
    settings[k] = readField(k);
    render();
    save();
  });
}

$('reset').addEventListener('click', () => {
  settings = { ...DEFAULTS, apiKey: settings.apiKey };
  render();
  save();
});

function showState(state) {
  const running = !!state.running;
  const st = $('status');
  st.textContent = state.status || (running ? 'Dublaj açık' : 'Hazır');
  st.classList.toggle('on', running);
  const btn = $('toggle');
  btn.textContent = running ? 'Dublajı durdur' : 'Dublajı başlat';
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
    showState({ error: 'Önce Gemini API anahtarını gir.' });
    $('apiKey').focus();
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || /^(chrome|edge|about|chrome-extension):/.test(tab.url || '')) {
    showState({ error: 'Bu sayfada dublaj yapılamaz. Video oynayan bir sekmede dene.' });
    return;
  }

  // YouTube dışındaki sitelerde altyazı katmanını yükle
  try {
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content.css'] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  } catch (_) { /* altyazısız devam */ }

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (e) {
    showState({ error: 'Sekme sesi alınamadı: ' + e.message });
    return;
  }

  await chrome.runtime.sendMessage({ target: 'background', type: 'start', tabId: tab.id, streamId, settings });
});

(async () => {
  const stored = await chrome.storage.local.get('settings');
  settings = { ...DEFAULTS, ...(stored.settings || {}) };
  render();
  refreshState();
})();
