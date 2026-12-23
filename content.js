// Xdub – YouTube sayfasındaki dublaj motoru
// Altyazıyı alır, Gemini'ye çevirtir, sabit seslerle seslendirtir,
// videoyla eş zamanlı çalar ve sarı altyazıyı gösterir.
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

(() => {
  // Eklenti yeniden yüklenince sayfada eski kopya kalabilir: en son yüklenen kopya geçerlidir,
  // eskisi kendini susturur (aynı cümle iki kez okunmasın).
  const instanceId = Math.random().toString(36).slice(2);
  window.__xdubContent = instanceId;
  document.documentElement.dataset.xdubInstance = instanceId;
  document.documentElement.dataset.xdubVersion = chrome.runtime.getManifest().version;
  function orphaned() {
    try { if (!chrome.runtime || !chrome.runtime.id) return true; } catch (_) { return true; }
    return document.documentElement.dataset.xdubInstance !== instanceId;
  }

  let settings = { ...XDUB_DEFAULTS };
  let lang = 'tr';
  const T = (k, ...a) => xdubT(k, lang, ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function loadSettings() {
    const { settings: s = {} } = await chrome.storage.sync.get('settings');
    settings = { ...XDUB_DEFAULTS, ...s };
    if (location.hash.includes('xdub-dual')) settings.dualSubs = true;   // test için
    if (location.hash.includes('xdub-subs')) settings.dubVoice = false;   // test için
    lang = xdubUiLang(settings);
    applyStyle();
  }

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'sync' || !ch.settings) return;
    const old = settings;
    settings = { ...XDUB_DEFAULTS, ...(ch.settings.newValue || {}) };
    lang = xdubUiLang(settings);
    applyStyle();
    if (current && current.el) current.el.volume = settings.dubVolume / 100;
    if (!settings.subtitles) hideSubtitle();
    if (!settings.dubVoice) {
      stopAudio();
      if (running && (phase === 'preparing' || phase === 'ready')) { phase = 'playing'; hideOverlay(); report(true); }
    }
    else if (!old.dubVoice && running) kickVoices();
    if (running && old.targetLanguage !== settings.targetLanguage) restart();
  });

  // ---------- sayfa köprüsü (inject.js) ----------
  const timedtextCache = [];
  const ttListeners = new Set();
  const waiters = new Map();
  let reqId = 0;

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__xdub !== 'from-page') return;
    const d = e.data;
    if (d.type === 'timedtext') {
      timedtextCache.push({ url: d.url, body: d.body });
      if (timedtextCache.length > 30) timedtextCache.shift();
      ttListeners.forEach((f) => f(d));
    } else if (d.id && waiters.has(d.id)) {
      waiters.get(d.id)(d);
      waiters.delete(d.id);
    }
  });

  function toPage(type, extra = {}) {
    return new Promise((resolve) => {
      const id = ++reqId;
      waiters.set(id, resolve);
      window.postMessage({ __xdub: 'to-page', type, id, ...extra }, '*');
      setTimeout(() => { if (waiters.has(id)) { waiters.delete(id); resolve(null); } }, 3000);
    });
  }

  function bg(msg) {
    return chrome.runtime.sendMessage({ target: 'background', ...msg })
      .catch((e) => ({ error: 'errGeneric', detail: String(e.message || e) }));
  }

  let phase = null;     // preparing | ready | playing
  let pct = 0;
  function setStatus(status, error) {
    // test için: durumu sayfaya da yaz (yalnızca okunur bilgi)
    try {
      document.documentElement.dataset.xdubStatus = status || '';
      document.documentElement.dataset.xdubError = error || '';
      document.documentElement.dataset.xdubPhase = phase || '';
    } catch (_) {}
    const m = { type: 'status', status, phase, pct };
    if (error !== undefined) m.error = error;
    bg(m);
  }

  // ---------- altyazıyı alma ----------
  function param(u, k) {
    try { return new URL(u, location.href).searchParams.get(k); } catch (_) { return null; }
  }

  function matches(entry, track, videoId) {
    return entry && entry.body &&
      param(entry.url, 'lang') === track.languageCode &&
      !param(entry.url, 'tlang') &&
      (param(entry.url, 'kind') || '') === (track.kind || '') &&
      (!videoId || !param(entry.url, 'v') || param(entry.url, 'v') === videoId);
  }

  // Videonun KONUŞULAN dilindeki altyazıyı seç (kanalın yüklediği başka dil çevirilerini değil)
  function chooseTrack(tracks) {
    const base = (t) => t.languageCode.split('-')[0];
    // orijinal ses dilindeki altyazı varsa kesin o (birden çok dilde otomatik altyazı olabiliyor)
    const orig = tracks.filter((t) => t.spoken);
    if (orig.length) return orig.find((t) => t.kind !== 'asr') || orig[0];
    const asrs = tracks.filter((t) => t.kind === 'asr');
    const asr = asrs.length > 1 ? asrs.find((t) => t.isDefault) || asrs.find((t) => base(t) === 'en') || asrs[0] : asrs[0];
    const def = tracks.find((t) => t.isDefault);                // YouTube'un ses diline göre varsayılanı
    const spoken = asr ? base(asr) : def ? base(def) : null;
    if (spoken) {
      const manual = tracks.find((t) => t.kind !== 'asr' && base(t) === spoken);
      return manual || asr || def;
    }
    return tracks.find((t) => base(t) === 'en' && t.kind !== 'asr') || tracks.find((t) => base(t) === 'en') || tracks[0];
  }

  async function fetchCaptionBody(track, videoId) {
    let hit = timedtextCache.slice().reverse().find((e) => matches(e, track, videoId));
    if (!hit) {
      const wait = new Promise((resolve) => {
        const f = (d) => { if (matches(d, track, videoId)) { ttListeners.delete(f); resolve(d); } };
        ttListeners.add(f);
        setTimeout(() => { ttListeners.delete(f); resolve(null); }, 8000);
      });
      await toPage('enableTrack', { track });
      hit = await wait;
    }
    if (hit) return hit.body;
    // son çare: altyazıyı doğrudan iste
    try {
      const u = new URL(track.baseUrl, location.href);
      u.searchParams.set('fmt', 'json3');
      const r = await fetch(u.toString(), { credentials: 'include' });
      const body = await r.text();
      if (body && body.length > 20) return body;
    } catch (_) {}
    return null;
  }

  // json3 ya da XML altyazıyı kelime listesine çevir
  function parseCaptions(body, isAsr) {
    const words = [];
    const trimmed = body.trim();
    if (trimmed.startsWith('{')) {
      let j;
      try { j = JSON.parse(trimmed); } catch (_) { return []; }
      let prevLines = [];
      for (const ev of j.events || []) {
        if (!ev.segs) continue;
        const st = ev.tStartMs || 0;
        const dur = ev.dDurationMs || 0;
        // tam satırlı (kayan) altyazıda önceki altyazıdan tekrar eden satırları at
        const full = ev.segs.map((s) => s.utf8 || '').join('');
        if (!isAsr) {
          const lines = full.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
          const fresh = lines.filter((l) => !prevLines.includes(l));
          if (lines.length) prevLines = lines;
          if (!fresh.length) continue;
          words.push({ t: st, e: st + dur, w: fresh.join(' ') });
          continue;
        }
        const segs = ev.segs.filter((s) => s.utf8 && s.utf8.trim());
        segs.forEach((s, i) => {
          const t = st + (s.tOffsetMs || 0);
          const next = segs[i + 1];
          const e = next ? st + (next.tOffsetMs || 0) : st + dur;
          words.push({ t, e: Math.max(e, t + 120), w: s.utf8.replace(/\s+/g, ' ').trim() });
        });
      }
    } else if (trimmed.startsWith('<')) {
      const doc = new DOMParser().parseFromString(trimmed, 'text/xml');
      const ps = doc.querySelectorAll('p');
      if (ps.length) {
        ps.forEach((p) => {
          const st = +p.getAttribute('t') || 0;
          const dur = +p.getAttribute('d') || 0;
          const ss = p.querySelectorAll('s');
          if (ss.length) {
            ss.forEach((s, i) => {
              const t = st + (+s.getAttribute('t') || 0);
              const nx = ss[i + 1];
              const e = nx ? st + (+nx.getAttribute('t') || 0) : st + dur;
              const w = (s.textContent || '').trim();
              if (w) words.push({ t, e: Math.max(e, t + 120), w });
            });
          } else {
            const w = (p.textContent || '').replace(/\s+/g, ' ').trim();
            if (w) words.push({ t: st, e: st + dur, w });
          }
        });
      } else {
        doc.querySelectorAll('text').forEach((n) => {
          const st = Math.round((+n.getAttribute('start') || 0) * 1000);
          const dur = Math.round((+n.getAttribute('dur') || 0) * 1000);
          const tmp = document.createElement('textarea');
          tmp.innerHTML = n.textContent || '';
          const w = tmp.value.replace(/\s+/g, ' ').trim();
          if (w) words.push({ t: st, e: st + dur, w });
        });
      }
    }
    words.sort((a, b) => a.t - b.t);
    for (let i = 0; i < words.length; i++) {
      const nx = words[i + 1];
      // tek kelimelik (otomatik) altyazıda kelime süresini sınırla; tam satırlı altyazıda dokunma
      const cue = /\s/.test(words[i].w);
      let e = cue ? words[i].e : Math.min(words[i].e, words[i].t + 800);
      if (nx && nx.t > words[i].t) e = Math.min(e, nx.t);
      words[i].e = Math.max(e, words[i].t + 80);
    }
    return words;
  }

  // kelimeleri konuşma cümlelerine böl
  function buildSegments(words) {
    const raw = [];
    let cur = null;
    for (const w of words) {
      if (cur) {
        const gap = w.t - cur.end;
        const len = cur.end - cur.start;
        const sentenceEnd = /[.!?…]["'”)\]]?$/.test(cur.text);
        if (gap > 650 || (len > 4500 && gap > 250) || (sentenceEnd && len > 1200) ||
            (len > 7000 && /[,;:]$/.test(cur.text)) || len > 10000) {
          raw.push(cur);
          cur = null;
        }
      }
      if (!cur) cur = { start: w.t, end: w.e, text: w.w };
      else { cur.text += ' ' + w.w; cur.end = Math.max(cur.end, w.e); }
    }
    if (cur) raw.push(cur);

    const out = [];
    for (const s of raw) {
      s.text = s.text.replace(/\s+/g, ' ').trim();
      if (!s.text || /^[\[(♪].*[\])♪]$/.test(s.text)) continue;
      const last = out[out.length - 1];
      if (last && s.text === last.text) { last.end = Math.max(last.end, s.end); continue; }
      if (last && s.start - last.end < 400 && (last.end - last.start < 1000 || s.end - s.start < 700) &&
          s.end - last.start < 11000) {
        last.text += ' ' + s.text;
        last.end = s.end;
      } else {
        out.push({ start: s.start, end: s.end, text: s.text });
      }
    }
    out.forEach((s, i) => { s.next = out[i + 1] ? out[i + 1].start : s.end + 2500; });
    return out;
  }

  // ---------- durum ----------
  let running = false;
  let session = 0;
  let video = null;
  let segs = [];
  let trans = [];
  let transEn = [];        // çift altyazı için İngilizce satır (kaynak İngilizce değilse)
  let align = [];          // kelime eşleştirmeleri: [[[üst idx],[alt idx]], ...]
  const aligning = new Set();
  let srcLang = 'en';
  let audio = [];
  let played = new Set();
  let current = null;
  let pendingStart = null;
  let tickTimer = null;
  let savedVolume = null;
  let restoreTimer = null;
  let lastGender = 'male';
  let lastStatusAt = 0;
  let fatal = null;
  const busy = { male: false, female: false, translate: false };
  let voiceEpoch = 0;

  function errorText(res) {
    if (res.error === 'errGeneric') return T('errGeneric', res.detail || '');
    return T(res.error);
  }

  function nowMs() { return video ? video.currentTime * 1000 : 0; }

  function indexAt(t) {
    // ilk bitmemiş bölüm
    let lo = 0, hi = segs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segs[mid].end <= t) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  // ---------- çeviri döngüsü ----------
  // Videonun tamamını değil, yalnızca önümüzdeki kısmı çevir (boşa kredi gitmesin)
  const AHEAD_MS = 120000;
  let trFails = 0;

  function linesFor(batch) {
    return batch.map((i) => ({
      text: segs[i].text,
      seconds: +((Math.max(segs[i].end, Math.min(segs[i].next, segs[i].end + 1000)) - segs[i].start) / 1000).toFixed(1)
    }));
  }
  const contextFor = (i) => segs.slice(Math.max(0, i - 6), i).map((s) => s.text);

  // önümüzdeki pencerede verilen koşula uyan ilk bölüm
  function firstAhead(missing) {
    const t = nowMs();
    for (let i = indexAt(t); i < segs.length && segs[i].start - t < AHEAD_MS; i++) if (missing(i)) return i;
    return -1;
  }

  async function translateLoop() {
    if (busy.translate) return;
    if (firstAhead((i) => trans[i] == null) < 0) return;
    busy.translate = true;
    const my = session;
    try {
      while (running && my === session) {
        const startIdx = firstAhead((i) => trans[i] == null);
        if (startIdx < 0) break;
        const batch = [];
        // oynatılan yere yakınsa (başlangıç, sarma) küçük parti: hemen görünsün
        const size = segs[startIdx].start - nowMs() < 10000 ? 6 : 30;
        for (let i = startIdx; i < segs.length && batch.length < size && trans[i] == null; i++) batch.push(i);
        const asked = Date.now();
        const res = await bg({ type: 'translate', lines: linesFor(batch), context: contextFor(startIdx) });
        document.documentElement.dataset.xdubTr = `${srcLang} ${batch.length} satır ${Date.now() - asked}ms ${res.note || res.detail || ''}`;
        if (!running || my !== session) return;
        if (res.error) {
          trFails++;
          if (['errKey', 'errNoModel', 'errQuota', 'errClaudeKey', 'errClaudeCredit'].includes(res.error) || trFails >= 6) {
            return fail(errorText(res));
          }
          setStatus(phase === 'preparing' ? T('stPreparing', pct) : T('stRetrying'), errorText(res));
          showOverlay(T('stRetrying'), 2500);
          await sleep(3000);
          continue;
        }
        trFails = 0;
        batch.forEach((i, k) => { trans[i] = res.result[k] || ''; });
        cacheDirty = true;
        report(true);
        kickVoices();
        if (settings.dualSubs && srcLang === 'en') requestAlign(batch);
      }
    } finally {
      if (my === session) busy.translate = false;
    }
  }

  // ---------- çift altyazı: kaynak İngilizce değilse İngilizce satır ----------
  let enBusy = false, enRetryAt = 0;
  function needsEnglish() {
    return settings.dualSubs && srcLang !== 'en' && settings.targetLanguage !== 'en';
  }
  async function englishLoop() {
    if (enBusy || !needsEnglish() || Date.now() < enRetryAt) return;
    const startIdx = firstAhead((i) => !transEn[i] && trans[i]);
    if (startIdx < 0) return;
    enBusy = true;
    const my = session;
    try {
      const batch = [];
      for (let i = startIdx; i < segs.length && batch.length < 30 && trans[i] != null && !transEn[i]; i++) batch.push(i);
      const r = await bg({ type: 'translate', lines: linesFor(batch), context: contextFor(startIdx), lang: 'en' });
      if (my !== session) return;
      if (!r || r.error || !r.result) { enRetryAt = Date.now() + 5000; return; }
      batch.forEach((i, k) => { transEn[i] = r.result[k] || segs[i].text; });
      cacheDirty = true;
      requestAlign(batch);
    } finally {
      if (my === session) enBusy = false;
    }
  }

  // ---------- çeviri hafızası: aynı video yeniden çevrilmesin ----------
  const CACHE_MAX = 20;
  let cacheKey = '', cacheSig = '', cacheDirty = false, cacheSavedAt = 0;
  const signature = () => `${segs.length}:${segs.reduce((a, s) => a + s.text.length, 0)}`;
  async function loadCache(key) {
    cacheKey = key; cacheSig = signature(); cacheDirty = false;
    try {
      const c = (await chrome.storage.local.get(key))[key];
      return c && c.sig === cacheSig ? c : null;
    } catch (_) { return null; }
  }
  async function saveCache() {
    if (!cacheKey || !cacheDirty) return;
    cacheDirty = false;
    cacheSavedAt = Date.now();
    const key = cacheKey;
    const entry = { sig: cacheSig, trans: trans.slice(), transEn: transEn.slice(), align: align.slice() };
    try {
      const { cacheIndex = [] } = await chrome.storage.local.get('cacheIndex');
      const index = [key, ...cacheIndex.filter((k) => k !== key)];
      const old = index.splice(CACHE_MAX);
      if (old.length) await chrome.storage.local.remove(old);
      await chrome.storage.local.set({ [key]: entry, cacheIndex: index });
    } catch (e) { console.warn('[Xdub] hafızaya yazılamadı:', e); }
  }

  // ---------- seslendirme döngüsü ----------
  function gendersNeeded() {
    if (!settings.dubVoice) return [];
    return settings.voiceMode === 'auto' ? ['male', 'female'] : [settings.voiceMode];
  }

  // Ses üretim işçileri: normalde her ses için tek hat (ton sabit kalsın diye);
  // konuşma hızlanıp ses geride kalınca 3 paralel hatta çıkar.
  const inFlight = new Set();
  let workers = { epoch: -1, male: 0, female: 0 };

  function lagging(g) {
    if (phase === 'preparing') return true;          // hazırlıkta hep 3 hat
    const i = nextNeeding(g);
    return i >= 0 && segs[i].start - nowMs() < 30000; // önümüzdeki 30 sn eksikse 3 hat
  }

  function kickVoices() {
    if (workers.epoch !== voiceEpoch) workers = { epoch: voiceEpoch, male: 0, female: 0 };
    for (const g of gendersNeeded()) {
      if (nextNeeding(g) < 0) continue;              // yapılacak iş yoksa hat açma
      const want = lagging(g) ? 3 : 1;
      // sabit sınırlı döngü: işçi hemen bitse bile sonsuza dönmez
      for (let k = workers[g]; k < want; k++) { workers[g]++; voiceWorker(g, k); }
    }
  }

  function nextNeeding(g) {
    const t = nowMs();
    for (let i = indexAt(t); i < segs.length; i++) {
      if (segs[i].start - t > 60000) return -1;     // en fazla 1 dakika önden hazırla
      if (trans[i] == null) return -1;               // çeviri bekleniyor
      if (!trans[i]) continue;
      if (audio[i] && audio[i][g]) continue;
      if (played.has(i)) continue;
      if (inFlight.has(i + ':' + g)) continue;
      return i;
    }
    return -1;
  }

  function pcmToWav(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const buf = new ArrayBuffer(44 + len);
    const v = new DataView(buf);
    const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    wr(0, 'RIFF'); v.setUint32(4, 36 + len, true); wr(8, 'WAVE'); wr(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 24000, true); v.setUint32(28, 48000, true); v.setUint16(32, 2, true);
    v.setUint16(34, 16, true); wr(36, 'data'); v.setUint32(40, len, true);
    const bytes = new Uint8Array(buf, 44);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    // her cümleyi aynı ses düzeyine getir (cümleler arası ses farkını azaltır)
    const pcm = new Int16Array(buf, 44, len >> 1);
    let sum = 0, peak = 1, n = 0;
    for (let i = 0; i < pcm.length; i++) {
      const a = Math.abs(pcm[i]);
      if (a > peak) peak = a;
      if (a > 300) { sum += pcm[i] * pcm[i]; n++; }
    }
    if (n > 100) {
      const rms = Math.sqrt(sum / n);
      let gain = 4100 / rms;                       // yaklaşık -18 dBFS
      gain = Math.min(gain, 32000 / peak, 4);      // kırpmadan
      gain = Math.max(gain, 0.25);
      if (Math.abs(gain - 1) > 0.05) for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(pcm[i] * gain);
    }
    return { url: URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })), dur: len / 48000 };
  }

  async function voiceWorker(g, idx) {
    const my = session;
    const myEpoch = voiceEpoch;
    let errors = 0;
    try {
      while (running && my === session && myEpoch === voiceEpoch) {
        if (idx > 0 && !lagging(g)) break;            // ek hatlar yalnızca geride kalınca çalışır
        const i = nextNeeding(g);
        if (i < 0) break;
        const key = i + ':' + g;
        inFlight.add(key);
        const urgent = idx > 0 || phase === 'preparing' || segs[i].start - nowMs() < 30000;
        let res;
        try { res = await bg({ type: 'tts', text: trans[i], gender: g, urgent }); }
        finally { inFlight.delete(key); }
        if (!running || my !== session) return;
        if (res.error === 'flushed') continue;
        if (res.error) {
          if (res.error === 'errKey' || res.error === 'errNoModel') return fail(errorText(res));
          errors++;
          setStatus(statusLine(), errorText(res));
          if (errors > 4) { await sleep(8000); errors = 0; } else await sleep(1500);
          continue;
        }
        errors = 0;
        if (!res.pcm) continue;
        audio[i] = audio[i] || {};
        if (audio[i][g]) URL.revokeObjectURL(audio[i][g].url);
        audio[i][g] = pcmToWav(res.pcm);
        report();
      }
    } finally {
      if (workers.epoch === myEpoch && workers[g] > 0) workers[g]--;
    }
  }

  function dropAudio(g) {
    audio.forEach((a) => { if (a && a[g]) { URL.revokeObjectURL(a[g].url); delete a[g]; } });
  }

  // ---------- konuşanın cinsiyeti: ses perdesinden ----------
  let actx = null, analyser = null, pitchTimer = null, pitchBuf = null;
  const pitches = [];

  function setupPitch() {
    if (actx || settings.voiceMode !== 'auto') return;
    try {
      if (!video.captureStream) return;
      const stream = video.captureStream();
      if (!stream.getAudioTracks().length) return;
      actx = new AudioContext();
      const src = actx.createMediaStreamSource(stream);
      analyser = actx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      const mute = actx.createGain();
      mute.gain.value = 0;
      analyser.connect(mute).connect(actx.destination);
      pitchBuf = new Float32Array(analyser.fftSize);
      pitchTimer = setInterval(samplePitch, 60);
    } catch (_) {
      teardownPitch();
    }
  }

  function teardownPitch() {
    clearInterval(pitchTimer);
    pitchTimer = null;
    if (actx) actx.close().catch(() => {});
    actx = analyser = null;
    pitches.length = 0;
  }

  function samplePitch() {
    if (!analyser || !video || video.paused) return;
    if (actx.state !== 'running') actx.resume().catch(() => {});
    analyser.getFloatTimeDomainData(pitchBuf);
    const sr = actx.sampleRate / 2;            // yarı örnekleme ile hız kazan
    const n = pitchBuf.length >> 1;
    const x = new Float32Array(n);
    let rms = 0;
    for (let i = 0; i < n; i++) { x[i] = pitchBuf[i * 2]; rms += x[i] * x[i]; }
    rms = Math.sqrt(rms / n);
    if (rms < 0.012) return;
    const minLag = Math.floor(sr / 320), maxLag = Math.floor(sr / 70);
    let best = 0, bestLag = 0, e0 = 0;
    for (let i = 0; i < n; i++) e0 += x[i] * x[i];
    for (let lag = minLag; lag <= maxLag; lag++) {
      let s = 0;
      for (let i = 0; i < n - lag; i++) s += x[i] * x[i + lag];
      if (s > best) { best = s; bestLag = lag; }
    }
    if (!bestLag || best / e0 < 0.45) return;
    pitches.push({ t: nowMs(), f: sr / bestLag });
    if (pitches.length > 200) pitches.splice(0, pitches.length - 200);
  }

  function genderFor(seg) {
    if (settings.voiceMode !== 'auto') return settings.voiceMode;
    const t = nowMs();
    const fs = pitches.filter((p) => p.t >= seg.start - 150 && p.t <= t).map((p) => p.f).sort((a, b) => a - b);
    if (fs.length >= 3) lastGender = fs[fs.length >> 1] > 165 ? 'female' : 'male';
    return lastGender;
  }

  // ---------- çalma ----------
  // Dublaj sürdüğü sürece video sesi sabit kısık kalır (cümle aralarında yükselmesin)
  let duckSet = null;   // en son bizim verdiğimiz değer
  function duck() {
    clearTimeout(restoreTimer);
    if (savedVolume == null) savedVolume = video.volume;
    const ratio = settings.duckVolume / 100;
    // kullanıcı YouTube sesini kendisi değiştirdiyse onun seçtiği düzeyi koru
    if (duckSet != null && ratio > 0 && Math.abs(video.volume - duckSet) > 0.005) savedVolume = Math.min(1, video.volume / ratio);
    duckSet = Math.max(0, Math.min(1, savedVolume * ratio));
    if (Math.abs(video.volume - duckSet) > 0.005) video.volume = duckSet;
    duckSet = video.volume;
  }

  function restoreVolume() {
    clearTimeout(restoreTimer);
    if (savedVolume != null && video) video.volume = savedVolume;
    savedVolume = null;
    duckSet = null;
  }

  // yalnızca dublaj kapatıldıysa eski sese dön
  function scheduleRestore() {
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => { if (!settings.dubVoice) restoreVolume(); }, 700);
  }

  function stopAudio() {
    if (current && current.el) { try { current.el.pause(); } catch (_) {} }
    current = null;
    pendingStart = null;
    scheduleRestore();
  }

  function play(i, g) {
    const pick = (audio[i] && (audio[i][g] || audio[i].male || audio[i].female));
    if (!pick) return false;
    stopAudio();
    const el = new Audio(pick.url);
    el.volume = settings.dubVolume / 100;
    el.preservesPitch = true;
    const lateBy = Math.max(0, nowMs() - segs[i].start);
    const avail = Math.max(800, segs[i].next - nowMs() - 120);
    // geride kaldıysak biraz daha hızlı oku (en fazla %25), yoksa en fazla %15
    const cap = lateBy > 1500 ? 1.25 : 1.2;
    // model bazen ağır konuşur: harf sayısına göre beklenen süreyi aşıyorsa hızlandır
    const chars = (trans[i] || '').length;
    const expected = Math.max(0.8, chars / 15);           // ~15 harf/sn doğal konuşma
    const slowFix = pick.dur > expected * 1.15 ? pick.dur / (expected * 1.05) : 1;
    const fit = (pick.dur * 1000) / avail;
    const rate = Math.min(cap, Math.max(lateBy > 1500 ? 1.1 : 1, slowFix, fit));
    el.playbackRate = rate * (video.playbackRate || 1);
    el.onended = () => { if (current && current.el === el) { current = null; scheduleRestore(); } };
    current = { i, el };
    try { document.documentElement.dataset.xdubPlayed = `${i}|${trans[i]}`; } catch (_) {}
    el.play().catch(() => {});
    duck();
    return true;
  }

  function isSpeaking() {
    return !!(current && current.el && !current.el.ended && !current.el.paused);
  }
  function lateLimit(seg, speaking) {
    return Math.max(seg.start + 2500, seg.end - 400, speaking ? seg.end + 6000 : 0);
  }

  function currentVideo() {
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  // YouTube oynatıcıdaki video öğesini sonradan yenileyebilir: yenisine geç
  function followVideo() {
    const v = currentVideo();
    if (v && v !== video) {
      detach();
      teardownPitch();
      video = v;
      attach();
      setupPitch();
    }
  }

  function tick() {
    if (!running) return;
    if (orphaned()) { teardown(); return; }
    // eski bir kopyanın kapanışı bu işareti silebiliyor: YouTube altyazısı gizli kalsın
    if (!document.documentElement.hasAttribute('data-xdub-on')) document.documentElement.setAttribute('data-xdub-on', '');
    followVideo();
    if (!video) return;
    const t = nowMs();
    // tanılama (yalnızca okunur): çeviri/ses/işçi durumu
    if (!window.__xdubDbgAt || Date.now() - window.__xdubDbgAt > 1000) {
      window.__xdubDbgAt = Date.now();
      try {
        document.documentElement.dataset.xdubDebug = JSON.stringify({
          t: Math.round(t / 1000), segs: segs.length,
          trans: trans.filter((x) => x != null).length,
          male: audio.filter((a) => a && a.male).length, female: audio.filter((a) => a && a.female).length,
          inFlight: inFlight.size, workers: { m: workers.male, f: workers.female, e: workers.epoch, ve: voiceEpoch },
          busyT: busy.translate, next: { m: nextNeeding('male'), f: nextNeeding('female') }, genders: gendersNeeded(), phase
        });
      } catch (_) {}
    }
    if (phase === 'preparing') { report(); if (phase === 'preparing') showOverlay(T('ovPreparing', pct)); }
    checkBuffer();
    kickVoices();
    if (!busy.translate) translateLoop();
    englishLoop();
    if (cacheDirty && Date.now() - cacheSavedAt > 5000) saveCache();

    // altyazı
    let subIdx = current ? current.i : -1;
    if (subIdx < 0) {
      const k = indexAt(t);
      if (segs[k] && segs[k].start <= t) subIdx = k;
    }
    if (settings.subtitles && subIdx >= 0 && trans[subIdx]) {
      // uzun cümleyi kısa parçalara böl, konuşmanın ilerleyişine göre sırayla göster
      let frac;
      if (current && current.i === subIdx && current.el && current.el.duration) {
        frac = current.el.currentTime / current.el.duration;
      } else {
        const sg = segs[subIdx];
        frac = (t - sg.start) / Math.max(1, sg.end - sg.start);
      }
      frac = Math.min(0.999, Math.max(0, frac));
      if (hoverPaused) { /* kullanıcı kelimelere bakıyor: altyazıyı sabit tut */ }
      else if (settings.dualSubs) {
        if (!align[subIdx] && !aligning.has(subIdx) && Date.now() > alignRetryAt) { alignRetryAt = Date.now() + 4000; requestAlign([subIdx]); }
        const top = pickChunkAt(trans[subIdx], frac);
        showSubtitle(top, syncedBottom(subIdx, top, frac), subIdx);
      } else showSubtitle(pickChunk(trans[subIdx], frac), '');
    }
    else if (!hoverPaused) hideSubtitle();

    if (video.paused || !settings.dubVoice) return;
    if (phase === 'playing') duck();

    // bekleyen başlangıç (cinsiyeti anlamak için kısa gecikme)
    if (pendingStart != null) {
      const seg = segs[pendingStart];
      if (!seg || t < seg.start || t > lateLimit(seg, isSpeaking())) { pendingStart = null; }
      else if (t - seg.start >= 320 || settings.voiceMode !== 'auto') {
        const i = pendingStart;
        pendingStart = null;
        played.add(i);
        play(i, genderFor(seg));
      }
      return;
    }

    const k = indexAt(t);
    const speaking = isSpeaking();
    for (let i = Math.max(0, k - 1); i <= k + 1 && i < segs.length; i++) {
      const seg = segs[i];
      if (played.has(i) || t < seg.start) continue;
      if (t > lateLimit(seg, speaking)) { played.add(i); continue; }
      if (audio[i] && (audio[i].male || audio[i].female)) {
        // önceki cümle hâlâ okunuyorsa asla kesme, bitmesini bekle
        if (speaking && current.i !== i) break;
        pendingStart = i;
        break;
      }
    }
  }

  // ---------- videonun üstündeki bilgi kutusu ----------
  let ov = null;
  let ovHideTimer = null;
  function showOverlay(text, autoHideMs) {
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'xdub-overlay';
    }
    const parent = document.fullscreenElement || document.body;
    if (ov.parentNode !== parent) parent.appendChild(ov);
    if (video) {
      const r = video.getBoundingClientRect();
      if (r.width > 0) {
        ov.style.left = `${r.left + r.width / 2}px`;
        ov.style.top = `${Math.max(0, r.top) + r.height * 0.08}px`;
      }
    }
    if (ov.textContent !== text) ov.textContent = text;
    ov.classList.add('xdub-visible');
    clearTimeout(ovHideTimer);
    if (autoHideMs) ovHideTimer = setTimeout(hideOverlay, autoHideMs);
  }
  function hideOverlay() {
    clearTimeout(ovHideTimer);
    if (ov) ov.classList.remove('xdub-visible');
  }

  // ---------- sarınca bekleme (YouTube'un "yükleniyor"u gibi) ----------
  let buffering = false;
  let selfAction = false;          // duraklat/oynat bizden mi geldi
  let bufferSuppressUntil = 0;     // kullanıcı beklemeden oynattıysa bir süre zorlama

  function selfPause() { selfAction = true; video.pause(); setTimeout(() => { selfAction = false; }, 300); }
  function selfPlay() { selfAction = true; video.play().catch(() => {}); setTimeout(() => { selfAction = false; }, 300); }

  function windowReadiness(t, spanMs) {
    let need = 0, have = 0;
    for (let i = indexAt(t); i < segs.length && segs[i].start < t + spanMs; i++) {
      if (trans[i] == null) { need++; continue; }
      if (!trans[i]) continue;
      need++;
      if (audio[i] && (audio[i].male || audio[i].female)) have++;
    }
    return need ? have / need : 1;
  }

  function checkBuffer() {
    if (!settings.dubVoice || phase !== 'playing') { if (buffering) endBuffering(false); return; }
    const t = nowMs();
    if (buffering) {
      const r = windowReadiness(t, 25000);             // devam etmeden önce 25 sn hazır olsun
      const p = Math.round(r * 100);
      showOverlay(T('ovBuffering', p));
      if (Date.now() - (lastStatusAt || 0) > 800) { lastStatusAt = Date.now(); setStatus(T('stBuffering', p), null); }
      if (r >= 1) endBuffering(true);
      return;
    }
    if (video.paused || t < bufferSuppressUntil) return;
    // yakındaki konuşma için ses hazır değilse kısa bir bekleme yap
    const k = indexAt(t);
    const seg = segs[k];
    if (!seg || seg.start - t > 1500 || !trans[k]) return;
    if (audio[k] && (audio[k].male || audio[k].female)) return;
    buffering = true;
    selfPause();
    showOverlay(T('ovBuffering', Math.round(windowReadiness(t, 25000) * 100)));
  }

  function endBuffering(resume) {
    buffering = false;
    hideOverlay();
    report(true);
    if (resume && !hoverPaused) selfPlay();
  }

  // ---------- altyazı kutusu ----------
  let box = null;

  function applyStyle() {
    if (!box) return;
    if (boxTr) boxTr.style.color = settings.subtitleColor;
    box.style.fontSize = `${settings.subtitleSize}px`;
  }

  // ---------- kelime eşleştirme ----------
  const words = (t) => (t || '').split(/\s+/).filter(Boolean);
  function bottomText(i) { return srcLang === 'en' ? segs[i].text : (transEn[i] || ''); }
  // eşleştirilen ifadeyi satırdaki kelime sıralarına çevir
  const clean = (w) => w.toLocaleLowerCase('tr').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  function spanOf(tokens, phrase, used) {
    const p = words(phrase).map(clean).filter(Boolean);
    if (!p.length) return [];
    // önce bitişik olarak ara
    for (let i = 0; i + p.length <= tokens.length; i++) {
      let ok = true;
      for (let k = 0; k < p.length && ok; k++) ok = tokens[i + k] === p[k];
      if (ok) { const r = p.map((_, k) => i + k); if (!r.some((x) => used.has(x))) return r; }
    }
    // olmazsa kelime kelime (ek farkları için baş kısmıyla) eşle
    const r = [];
    for (const w of p) {
      const j = tokens.findIndex((t, x) => !used.has(x) && !r.includes(x) &&
        (t === w || (w.length >= 4 && t.length >= 4 && t.slice(0, 4) === w.slice(0, 4))));
      if (j >= 0) r.push(j);
    }
    return r;
  }
  function toGroups(i, pairs) {
    const ta = words(trans[i]).map(clean), tb = words(bottomText(i)).map(clean);
    const ua = new Set(), ub = new Set(), out = [];
    for (const [pa, pb] of pairs) {
      const ga = spanOf(ta, pa, ua), gb = spanOf(tb, pb, ub);
      if (!ga.length || !gb.length) continue;
      ga.forEach((x) => ua.add(x)); gb.forEach((x) => ub.add(x));
      out.push([ga, gb]);
    }
    return out;
  }
  let alignOk = 0, alignErr = '', alignRetryAt = 0;
  // alt satırı, üstte görünen Türkçe parçanın karşılıklarına göre böl (iki satır hep aynı kısmı göstersin)
  function syncedBottom(i, top, frac) {
    const bt = bottomText(i);
    const groups = align[i];
    const tc = chunks(trans[i] || '');
    if (!groups || !groups.length || tc.length <= 1) return tc.length <= 1 ? { text: bt, offset: 0 } : pickChunkAt(bt, frac);
    const bw = words(bt), n = bw.length;
    // her Türkçe parça için karşılık gelen İngilizce kelimelerin aralığı
    let off = 0, k0 = -1;
    const ranges = tc.map((c, k) => {
      const len = words(c).length, lo = off, hi = off + len;
      if (top.offset === off) k0 = k;
      off = hi;
      const b = [];
      for (const g of groups) if (g[0].some((x) => x >= lo && x < hi)) b.push(...g[1]);
      return b.length ? [Math.min(...b), Math.max(...b)] : null;
    });
    if (k0 < 0 || !ranges.some(Boolean)) return pickChunkAt(bt, frac);
    // aralıkları boşluksuz ve sıralı bir bölüşüme çevir
    let start = 0;
    for (let k = 0; k < tc.length; k++) {
      const r = ranges[k];
      let end = k === tc.length - 1 ? n - 1 : Math.max(r ? r[1] : start - 1, start - 1);
      // sonraki parçaların karşılıklarına taşma
      for (let j = k + 1; j < tc.length; j++) if (ranges[j] && ranges[j][0] <= end) end = Math.max(start - 1, ranges[j][0] - 1);
      if (k === k0) return { text: bw.slice(start, end + 1).join(' '), offset: start };
      start = Math.max(start, end + 1);
    }
    return pickChunkAt(bt, frac);
  }
  function requestAlign(idxs) {
    const my = session;
    const list = idxs.filter((i) => !align[i] && !aligning.has(i) && trans[i] && bottomText(i));
    if (!list.length) return;
    list.forEach((i) => aligning.add(i));
    bg({ type: 'align', items: list.map((i) => ({ a: trans[i], b: bottomText(i) })) }).then((r) => {
      list.forEach((i) => aligning.delete(i));
      if (my !== session) return;
      if (!r || r.error || !r.result) {
        alignErr = String((r && (r.error + ' ' + (r.detail || ''))) || 'yanıt yok').slice(0, 160);
        console.warn('[Xdub] eşleştirme hatası:', alignErr);
      } else {
        list.forEach((i, k) => { align[i] = toGroups(i, r.result[k] || []); });
        cacheDirty = true;
        alignOk += list.length;
      }
      try { document.documentElement.dataset.xdubAlign = `ok:${alignOk} err:${alignErr}`; } catch (_) {}
    });
  }

  // metni en fazla ~70 harflik parçalara böl (önce noktalama, sonra boşluk)
  const chunkCache = new Map();
  function chunks(text, max = 70) {
    if (chunkCache.has(text)) return chunkCache.get(text);
    const out = [];
    let rest = text.trim();
    while (rest.length > max) {
      let cut = -1;
      const win = rest.slice(0, max + 1);
      for (const re of [/[.!?…;:]\s/g, /,\s/g]) {
        let m; while ((m = re.exec(win))) if (m.index > max * 0.4) cut = m.index + 1;
        if (cut > 0) break;
      }
      if (cut < 0) cut = win.lastIndexOf(' ');
      if (cut <= 0) cut = max;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) {
      // çok kısa son parçayı öncekine ekle
      if (out.length && rest.length < 25 && out[out.length - 1].length + rest.length < max + 25) out[out.length - 1] += ' ' + rest;
      else out.push(rest);
    }
    if (chunkCache.size > 500) chunkCache.clear();
    chunkCache.set(text, out);
    return out;
  }
  function pickChunk(text, frac) { return pickChunkAt(text, frac).text; }
  // seçilen parçayı ve parçanın ilk kelimesinin cümledeki sırasını döndürür
  function pickChunkAt(text, frac) {
    const c = chunks(text || '');
    if (c.length <= 1) return { text: c[0] || '', offset: 0 };
    // her parçaya harf sayısı oranında süre ver
    const total = c.reduce((a, x) => a + x.length, 0);
    let acc = 0, off = 0;
    for (let k = 0; k < c.length; k++) {
      acc += c[k].length;
      if (frac < acc / total || k === c.length - 1) return { text: c[k], offset: off };
      off += words(c[k]).length;
    }
  }

  let boxTr = null, boxOrig = null;
  let lastRender = '';
  let diag = null;
  let hoverPaused = false;         // fare altyazıdayken videoyu biz durdurduk mu
  let shownIdx = -1;
  function makeBox() {
    box = document.createElement('div');
    box.id = 'xdub-subtitle';
    boxTr = document.createElement('div');
    boxTr.className = 'xdub-tr';
    boxOrig = document.createElement('div');
    boxOrig.className = 'xdub-orig';
    diag = document.createElement('div');
    diag.className = 'xdub-diag';
    diag.hidden = true;
    box.append(boxTr, boxOrig, diag);
    // fare altyazıya gelince video dursun, çekilince devam etsin
    box.addEventListener('mouseenter', () => {
      if (!settings.dualSubs || !video || video.paused) return;
      hoverPaused = true;
      selfPause();
    });
    box.addEventListener('mouseleave', () => {
      clearGlow();
      if (hoverPaused) {
        hoverPaused = false;
        if (video && video.paused) selfPlay();
      }
    });
    box.addEventListener('mouseover', (e) => {
      const w = e.target.closest && e.target.closest('.xdub-w');
      if (w) glow(w.dataset.side, +w.dataset.i); else clearGlow();
    });
  }
  function clearGlow() {
    if (diag) diag.hidden = true;
    if (box) box.querySelectorAll('.xdub-glow').forEach((el) => el.classList.remove('xdub-glow'));
  }
  // üzerine gelinen kelimenin grubunu ve diğer dildeki karşılığını parlat
  function glow(side, i) {
    clearGlow();
    const groups = align[shownIdx] || [];
    const a = new Set(), b = new Set();
    for (const g of groups) {
      if ((side === 'a' ? g[0] : g[1]).includes(i)) { g[0].forEach((x) => a.add(x)); g[1].forEach((x) => b.add(x)); }
    }
    if (side === 'a') a.add(i); else b.add(i);
    // eşleştirme yoksa nedenini altyazının içinde göster
    if (!a.size || !b.size || !(align[shownIdx] && align[shownIdx].length)) {
      diag.textContent = align[shownIdx] ? 'Xdub: bu satırda eşleşme bulunamadı'
        : aligning.has(shownIdx) ? 'Xdub: eşleştirme hazırlanıyor…'
        : `Xdub: eşleştirme yok${alignErr ? ' — ' + alignErr : ''}`;
      diag.hidden = false;
    }
    boxTr.querySelectorAll('.xdub-w').forEach((el) => { if (a.has(+el.dataset.i)) el.classList.add('xdub-glow'); });
    boxOrig.querySelectorAll('.xdub-w').forEach((el) => { if (b.has(+el.dataset.i)) el.classList.add('xdub-glow'); });
  }
  function fillWords(el, part, side) {
    el.textContent = '';
    words(part.text).forEach((w, k) => {
      if (k) el.append(' ');
      const sp = document.createElement('span');
      sp.className = 'xdub-w';
      sp.dataset.side = side;
      sp.dataset.i = String(part.offset + k);
      sp.textContent = w;
      el.append(sp);
    });
  }
  function showSubtitle(top, bottom, idx) {
    if (!box) makeBox();
    const parent = document.fullscreenElement || document.body;
    if (box.parentNode !== parent) parent.appendChild(box);
    applyStyle();
    // altyazıyı ekranın değil videonun alt kısmına yerleştir
    if (video) {
      const r = video.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        box.style.left = `${r.left + r.width / 2}px`;
        box.style.bottom = `${Math.max(0, window.innerHeight - r.bottom) + r.height * 0.1}px`;
        box.style.maxWidth = `${r.width * 0.9}px`;
      }
    }
    const dual = typeof top === 'object';
    box.classList.toggle('xdub-hover', dual);
    if (dual) {
      // çift altyazı: kelimeler ayrı ayrı, üzerine gelince karşılığı parlar
      const key = `${idx}|${top.offset}|${top.text}|${bottom.offset}|${bottom.text}|${align[idx] ? 1 : 0}`;
      if (key !== lastRender) {
        lastRender = key;
        shownIdx = idx;
        fillWords(boxTr, top, 'a');
        fillWords(boxOrig, bottom, 'b');
      }
      boxOrig.hidden = !bottom.text;
    } else {
      lastRender = '';
      if (boxTr.textContent !== top) boxTr.textContent = top;
      boxOrig.textContent = '';
      boxOrig.hidden = true;
    }
    box.classList.add('xdub-visible');
  }

  function hideSubtitle() {
    if (box) box.classList.remove('xdub-visible');
  }

  // ---------- durum satırı ----------
  function statusLine() {
    const done = trans.filter((x) => x != null).length;
    const voiced = audio.filter((a) => a && (a.male || a.female)).length;
    return settings.dubVoice ? T('stRunning', done, segs.length, voiced) : T('stSubsRunning', done, segs.length);
  }

  let prepStart = 0;
  function prepProgress() {
    const end = prepStart + 60000;
    const genders = gendersNeeded();
    let need = 0, have = 0, untranslated = 0;
    for (let i = indexAt(prepStart); i < segs.length && segs[i].start < end; i++) {
      if (trans[i] == null) { untranslated++; need += genders.length; continue; }
      if (!trans[i]) continue;
      for (const g of genders) { need++; if (audio[i] && audio[i][g]) have++; }
    }
    if (!genders.length) {
      let total = 0, done = 0;
      for (let i = indexAt(prepStart); i < segs.length && segs[i].start < end; i++) {
        total++; if (trans[i] != null) done++;
      }
      return total ? Math.round((done / total) * 100) : 100;
    }
    if (need === 0) return untranslated ? 0 : 100;
    return Math.min(100, Math.round((have / need) * 100));
  }

  function report(force) {
    const n = Date.now();
    if (phase === 'preparing') {
      const p = prepProgress();
      if (p !== pct || force) {
        pct = p;
        if (pct >= 100) { phase = 'ready'; setStatus(T('stReady'), null); showOverlay(T('ovReady'), 6000); return; }
        setStatus(T('stPreparing', pct), null);
      }
      return;
    }
    if (phase === 'ready') return;
    if (!force && n - lastStatusAt < 1500) return;
    lastStatusAt = n;
    setStatus(statusLine(), null);
  }

  // ---------- olaylar ----------
  let seekTimer = null;
  function onSeek() {
    stopAudio();
    played = new Set();
    hideSubtitle();
    bufferSuppressUntil = 0;
    // eski konum için sırada bekleyen seslendirmeleri bırak, yeni konuma öncelik ver
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => {
      bg({ type: 'ttsFlush' });
      voiceEpoch++;
      kickVoices();
      if (!busy.translate) translateLoop();
    }, 250);
  }
  function onPause() { if (current && current.el) current.el.pause(); }
  function onPlay() {
    if (current && current.el && !current.el.ended) current.el.play().catch(() => {});
    setupPitch();
    if (!selfAction) hoverPaused = false;   // kullanıcı kendisi oynattı
    if (!selfAction && buffering) {
      // kullanıcı beklemeden oynattı: zorlamayalım
      buffering = false;
      bufferSuppressUntil = nowMs() + 15000;
      hideOverlay();
    }
    if (phase !== 'playing') { phase = 'playing'; pct = 100; hideOverlay(); report(true); }
  }

  function attach() {
    video.addEventListener('seeking', onSeek);
    video.addEventListener('pause', onPause);
    video.addEventListener('play', onPlay);
  }
  function detach() {
    if (!video) return;
    video.removeEventListener('seeking', onSeek);
    video.removeEventListener('pause', onPause);
    video.removeEventListener('play', onPlay);
  }

  // ---------- başlat / durdur ----------
  async function start() {
    await loadSettings();
    teardown();
    running = true;
    fatal = null;
    const my = ++session;
    video = currentVideo();
    if (!video) return fail(T('errNotYoutube'));

    setStatus(T('stLoadingCaptions'), null);
    const info = await toPage('getTracks');
    if (my !== session) return;
    const tracks = (info && info.tracks) || [];
    if (!tracks.length) return fail(T('errNoCaptions'));
    const track = chooseTrack(tracks);
    if (track.languageCode.split('-')[0] === settings.targetLanguage) return fail(T('errSameLang'));

    const body = await fetchCaptionBody(track, info.videoId);
    if (my !== session) return;
    if (!body) return fail(T('errCaptionFetch'));
    segs = buildSegments(parseCaptions(body, track.kind === 'asr'));
    if (!segs.length) return fail(T('errCaptionFetch'));
    trans = new Array(segs.length).fill(null);
    transEn = new Array(segs.length);
    align = []; aligning.clear(); lastRender = '';
    srcLang = track.languageCode.split('-')[0];
    const cached = await loadCache(`tr:${info.videoId}:${track.languageCode}:${track.kind}:${settings.targetLanguage}`);
    if (my !== session) return;
    if (cached) {
      cached.trans.forEach((v, i) => { if (v != null) trans[i] = v; });
      cached.transEn.forEach((v, i) => { if (v != null) transEn[i] = v; });
      cached.align.forEach((v, i) => { if (v) align[i] = v; });
    }
    audio = new Array(segs.length);
    played = new Set();

    document.documentElement.setAttribute('data-xdub-on', '');
    prepStart = nowMs();
    pct = 0;
    attach();
    if (settings.dubVoice) {
      // ilk dakika hazırlanırken videoyu duraklat
      if (!video.paused) video.pause();
      phase = 'preparing';
      setupPitch();
      setStatus(T('stStarting'), null);
    } else {
      // yalnızca altyazı: video akmaya devam etsin
      phase = 'playing';
      setupPitch();
      report(true);
      if (firstAhead((i) => trans[i] == null) === indexAt(nowMs())) showOverlay(T('ovSubsPreparing'), 4000);
    }
    tickTimer = setInterval(tick, 100);
    translateLoop();
  }

  function teardown() {
    saveCache();
    cacheKey = '';
    enBusy = false; enRetryAt = 0; trFails = 0;
    session++;
    running = false;
    clearInterval(tickTimer);
    tickTimer = null;
    stopAudio();
    restoreVolume();
    detach();
    teardownPitch();
    hideSubtitle();
    document.documentElement.removeAttribute('data-xdub-on');
    audio.forEach((a) => { if (a) { if (a.male) URL.revokeObjectURL(a.male.url); if (a.female) URL.revokeObjectURL(a.female.url); } });
    segs = []; trans = []; transEn = []; align = []; aligning.clear(); hoverPaused = false; audio = []; played = new Set();
    phase = null; pct = 0;
    buffering = false; bufferSuppressUntil = 0;
    hideOverlay();
    busy.translate = false;
    voiceEpoch++;
    inFlight.clear();
  }

  function fail(message) {
    fatal = message;
    teardown();
    showOverlay(message, 8000);
    bg({ type: 'stopped', status: T('stStopped'), error: message });
  }

  function stop() {
    teardown();
  }

  let restarting = false;
  async function restart() {
    if (restarting) return;
    restarting = true;
    try { await start(); } finally { restarting = false; }
  }

  // YouTube'da başka videoya geçince dublajı yeni videoda sürdür
  document.addEventListener('yt-navigate-finish', () => {
    if (running) setTimeout(() => { if (running) restart(); }, 1200);
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'xdub-ping') { sendResponse({ ok: true }); return; }
    if (msg.type === 'xdub-start') { start(); sendResponse({ ok: true }); return; }
    if (msg.type === 'xdub-stop') { stop(); sendResponse({ ok: true }); return; }
  });

  loadSettings();

  // Test tetikleyicisi: adres #xdub-test ile açılırsa dublajı kendiliğinden başlat
  if (location.hash.includes('xdub-reload')) {
    bg({ type: 'reloadSelf' });
  } else if (location.hash.includes('xdub-test')) {
    setTimeout(() => bg({ type: 'startSelf' }), 3000);
  }
})();
