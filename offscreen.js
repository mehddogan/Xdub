// Xdub – ses motoru (offscreen belge)
// Sekme sesini yakalar, Gemini Live Translate'e gönderir, gelen Türkçe sesi çalar,
// konuşma sırasında orijinal sesi kısar ve altyazı metnini iletir.
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

const MODEL = 'gemini-3.5-live-translate-preview';
const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

let ctx = null;
let stream = null;
let source = null;
let worklet = null;
let origGain = null;
let dubGain = null;
let ws = null;
let settings = null;
let running = false;
let nextPlayTime = 0;
let restoreTimer = null;
let reconnectTries = 0;
let subtitleLine = '';
let subtitleTimer = null;

function toBackground(msg) {
  chrome.runtime.sendMessage({ target: 'background', ...msg }).catch(() => {});
}

function status(text, error) {
  toBackground({ type: 'status', status: text, error });
}

// ---------- yardımcılar ----------
function bufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base64ToInt16(b64) {
  const bin = atob(b64);
  const len = bin.length >> 1;
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    let v = (hi << 8) | lo;
    if (v >= 0x8000) v -= 0x10000;
    out[i] = v;
  }
  return out;
}

// ---------- orijinal sesin kısılması ----------
function duck() {
  if (!origGain) return;
  const t = ctx.currentTime;
  origGain.gain.cancelScheduledValues(t);
  origGain.gain.setTargetAtTime(settings.duckVolume / 100, t, 0.08);
  clearTimeout(restoreTimer);
  const msLeft = Math.max(0, (nextPlayTime - t) * 1000) + 500;
  restoreTimer = setTimeout(restore, msLeft);
}

function restore() {
  if (!origGain || !ctx) return;
  if (nextPlayTime > ctx.currentTime + 0.05) {
    restoreTimer = setTimeout(restore, (nextPlayTime - ctx.currentTime) * 1000 + 300);
    return;
  }
  const t = ctx.currentTime;
  origGain.gain.cancelScheduledValues(t);
  origGain.gain.setTargetAtTime(settings.originalVolume / 100, t, 0.25);
}

// ---------- dublaj sesini çalma ----------
function playChunk(b64) {
  const pcm = base64ToInt16(b64);
  if (!pcm.length) return;
  const buffer = ctx.createBuffer(1, pcm.length, 24000);
  const ch = buffer.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.connect(dubGain);
  const now = ctx.currentTime;
  if (nextPlayTime < now + 0.03) nextPlayTime = now + 0.03;
  node.start(nextPlayTime);
  nextPlayTime += buffer.duration;
  diag.got += buffer.duration;
  duck();
}

// ---------- altyazı ----------
function pushSubtitle(text) {
  if (!settings.subtitles || !text) return;
  subtitleLine += text;
  // çok uzayan satırı kelime sınırından böl
  if (subtitleLine.length > 110) {
    const cut = subtitleLine.lastIndexOf(' ', 90);
    subtitleLine = cut > 0 ? subtitleLine.slice(cut + 1) : subtitleLine.slice(-60);
  }
  toBackground({ type: 'subtitle', text: subtitleLine.trim(), final: false });
  clearTimeout(subtitleTimer);
  subtitleTimer = setTimeout(endSubtitle, 2200);
}

function endSubtitle() {
  clearTimeout(subtitleTimer);
  if (subtitleLine) toBackground({ type: 'subtitle', text: subtitleLine.trim(), final: true });
  subtitleLine = '';
}

// ---------- Gemini bağlantısı ----------
function connect() {
  if (!running) return;
  status('Gemini\'ye bağlanıyor…');
  ws = new WebSocket(`${WS_BASE}?key=${encodeURIComponent(settings.apiKey)}`);

  ready = false;
  ws.onopen = () => {
    ws.send(JSON.stringify({
      setup: {
        model: `models/${MODEL}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          translationConfig: {
            targetLanguageCode: settings.targetLanguage,
            echoTargetLanguage: !!settings.echo
          }
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {}
      }
    }));
    reconnectTries = 0;
    status('Gemini yanıtı bekleniyor…');
  };

  ws.onmessage = async (event) => {
    let data = event.data;
    if (data instanceof Blob) data = await data.text();
    else if (data instanceof ArrayBuffer) data = new TextDecoder().decode(data);
    let msg;
    try { msg = JSON.parse(data); } catch (_) { return; }
    if (msg.setupComplete) { ready = true; return; }
    if (msg.error) { diag.lastError = msg.error.message || JSON.stringify(msg.error); return; }
    if (msg.goAway) return;
    const sc = msg.serverContent;
    if (!sc) return;
    ready = true;
    if (sc.inputTranscription && sc.inputTranscription.text) {
      diag.heard = (diag.heard + sc.inputTranscription.text).slice(-40);
    }
    if (sc.modelTurn && sc.modelTurn.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData && part.inlineData.data) playChunk(part.inlineData.data);
      }
    }
    if (sc.outputTranscription && sc.outputTranscription.text) {
      pushSubtitle(sc.outputTranscription.text);
    }
    if (sc.turnComplete) endSubtitle();
  };

  ws.onerror = () => {};

  ws.onclose = (ev) => {
    ws = null;
    if (!running) return;
    const reason = ev.reason || '';
    if (/api key|api_key|permission|unauthori/i.test(reason)) {
      fail('API anahtarı geçersiz görünüyor. Ayarlardan anahtarı kontrol et.');
      return;
    }
    if (/quota|exhaust|rate/i.test(reason)) {
      fail('Gemini ücretsiz kotası doldu. Kota sıfırlanınca yeniden dene.');
      return;
    }
    reconnectTries++;
    if (reconnectTries > 5) {
      fail('Gemini bağlantısı kurulamadı' + (reason ? `: ${reason}` : '.'));
      return;
    }
    // Live oturumları belli aralıklarla kapanır; sessizce yeniden bağlan
    status('Yeniden bağlanıyor…', reason ? `Gemini bağlantıyı kapattı: ${reason}` : undefined);
    setTimeout(connect, Math.min(4000, 400 * reconnectTries));
  };
}

// ---------- tanılama: durum satırında ses akışını göster ----------
let ready = false;
let diag = { sent: 0, got: 0, heard: '', lastError: '', level: 0 };
let diagTimer = null;

function reportDiag() {
  if (!running) return;
  let text;
  if (ctx && ctx.state !== 'running') {
    ctx.resume().catch(() => {});
    text = 'Ses motoru beklemede, başlatılıyor…';
  } else if (!ws || ws.readyState !== WebSocket.OPEN) {
    return;
  } else {
    const sent = Math.round(diag.sent / 10);
    const got = Math.round(diag.got);
    if (!ready) {
      status('Gemini kurulumu bekleniyor…', diag.lastError ? `Gemini: ${diag.lastError}` : undefined);
      return;
    }
    text = `Dublaj açık · giden ses ${sent} sn (düzey %${Math.round(diag.level)}) · gelen dublaj ${got} sn`;
    if (sent > 5 && diag.level < 1) text += ' · videodan ses alınamıyor';
    if (diag.heard) text += ` · duyulan: "${diag.heard.trim()}"`;
    if (sent > 15 && got === 0 && !diag.heard) text += ' · Gemini sesi duymuyor';
  }
  status(text, diag.lastError ? `Gemini: ${diag.lastError}` : undefined);
}

function sendAudio(buf) {
  // Gemini "kurulum tamamlandı" demeden ses gönderme
  if (!ws || ws.readyState !== WebSocket.OPEN || !ready) return;
  diag.sent++;
  // gönderilen sesin düzeyi (sessizlik mi gidiyor, anlamak için)
  const s = new Int16Array(buf);
  let peak = 0;
  for (let i = 0; i < s.length; i += 8) { const v = Math.abs(s[i]); if (v > peak) peak = v; }
  diag.level = Math.max(diag.level * 0.9, peak / 327.67);
  ws.send(JSON.stringify({
    realtimeInput: { audio: { data: bufToBase64(buf), mimeType: 'audio/pcm;rate=16000' } }
  }));
}

// ---------- başlat / durdur ----------
async function start(streamId, s) {
  settings = s;
  running = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: false
    });
  } catch (e) {
    fail('Sekme sesi yakalanamadı: ' + e.message);
    return;
  }

  ctx = new AudioContext();
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  try {
    await ctx.audioWorklet.addModule('pcm-worklet.js');
  } catch (e) {
    fail('Ses işleme modülü yüklenemedi: ' + e.message);
    return;
  }
  diag = { sent: 0, got: 0, heard: '', lastError: '', level: 0 };
  clearInterval(diagTimer);
  diagTimer = setInterval(reportDiag, 2000);
  source = ctx.createMediaStreamSource(stream);

  // Sekme sesi yakalanınca sessize alınır; orijinali biz geri çalıyoruz.
  origGain = ctx.createGain();
  origGain.gain.value = settings.originalVolume / 100;
  source.connect(origGain).connect(ctx.destination);

  dubGain = ctx.createGain();
  dubGain.gain.value = settings.dubVolume / 100;
  dubGain.connect(ctx.destination);

  worklet = new AudioWorkletNode(ctx, 'pcm-capture');
  worklet.port.onmessage = (e) => sendAudio(e.data);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(worklet).connect(mute).connect(ctx.destination);

  stream.getAudioTracks().forEach((t) => {
    t.onended = () => { if (running) fail(null); };
  });

  nextPlayTime = ctx.currentTime;
  connect();
}

function cleanup() {
  running = false;
  clearInterval(diagTimer);
  clearTimeout(restoreTimer);
  clearTimeout(subtitleTimer);
  if (ws) { try { ws.close(); } catch (_) {} ws = null; }
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (ctx) ctx.close().catch(() => {});
  ctx = stream = source = worklet = origGain = dubGain = null;
}

function fail(error) {
  cleanup();
  toBackground({ type: 'ended', error });
}

function updateSettings(s) {
  settings = { ...settings, ...s };
  if (dubGain) dubGain.gain.value = settings.dubVolume / 100;
  if (origGain && ctx && !(nextPlayTime > ctx.currentTime)) origGain.gain.value = settings.originalVolume / 100;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'start') start(msg.streamId, msg.settings);
  else if (msg.type === 'stop') { cleanup(); sendResponse({ ok: true }); }
  else if (msg.type === 'settings') updateSettings(msg.settings);
});
