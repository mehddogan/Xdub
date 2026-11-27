// Xdub – arka plan (service worker)
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

const OFFSCREEN_URL = 'offscreen.html';

async function setState(patch) {
  const { state = {} } = await chrome.storage.session.get('state');
  const next = { ...state, ...patch };
  await chrome.storage.session.set({ state: next });
  return next;
}

async function getState() {
  const { state = {} } = await chrome.storage.session.get('state');
  return state;
}

async function hasOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
  });
  return contexts.length > 0;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Sekme sesini yakalayıp çeviriye göndermek ve Türkçe dublajı çalmak için.'
  });
}

async function closeOffscreen() {
  if (await hasOffscreen()) {
    try { await chrome.offscreen.closeDocument(); } catch (_) {}
  }
}

async function sendToTab(tabId, msg) {
  if (tabId == null) return;
  try { await chrome.tabs.sendMessage(tabId, msg); } catch (_) {}
}

async function start({ tabId, streamId, settings }) {
  await stop(false);
  await ensureOffscreen();
  await setState({ running: true, tabId, status: 'Bağlanıyor…', error: null });
  chrome.action.setBadgeBackgroundColor({ color: '#2fbb4f' });
  chrome.action.setBadgeText({ text: 'ON', tabId });
  await sendToTab(tabId, { type: 'xdub-style', settings });
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', streamId, settings });
}

async function stop(clearState = true) {
  const state = await getState();
  if (await hasOffscreen()) {
    try { await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop' }); } catch (_) {}
    await closeOffscreen();
  }
  if (state.tabId != null) {
    chrome.action.setBadgeText({ text: '', tabId: state.tabId });
    await sendToTab(state.tabId, { type: 'xdub-clear' });
  }
  if (clearState) await setState({ running: false, status: 'Durdu', tabId: null });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'background') return;
  (async () => {
    switch (msg.type) {
      case 'start':
        await start(msg);
        sendResponse({ ok: true });
        break;
      case 'stop':
        await stop();
        sendResponse({ ok: true });
        break;
      case 'status': {
        const patch = { status: msg.status };
        if (msg.error !== undefined) patch.error = msg.error;
        await setState(patch);
        break;
      }
      case 'subtitle': {
        const state = await getState();
        await sendToTab(state.tabId, { type: 'xdub-subtitle', text: msg.text, final: msg.final });
        break;
      }
      case 'ended':
        await stop();
        if (msg.error) await setState({ error: msg.error, status: 'Durdu' });
        break;
      case 'style': {
        const state = await getState();
        await sendToTab(state.tabId, { type: 'xdub-style', settings: msg.settings });
        break;
      }
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const state = await getState();
  if (state.running && state.tabId === tabId) await stop();
});
