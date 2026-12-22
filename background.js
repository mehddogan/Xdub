// Xdub – arka plan: Gemini ile çeviri ve sabit seslerle seslendirme
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

importScripts('common.js');

const API = 'https://generativelanguage.googleapis.com/v1beta';
const WS_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchTimeout(url, opts, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}

// uzun işlerde Chrome arka plan çalışanını uyutmasın
let busyJobs = 0;
let keepAliveTimer = null;
function jobStart() {
  busyJobs++;
  if (!keepAliveTimer) keepAliveTimer = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
}
function jobEnd() {
  busyJobs = Math.max(0, busyJobs - 1);
  if (!busyJobs && keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
}

async function getSettings() {
  const { settings = {} } = await chrome.storage.sync.get('settings');
  return { ...XDUB_DEFAULTS, ...settings };
}

async function setState(patch) {
  const { state = {} } = await chrome.storage.session.get('state');
  await chrome.storage.session.set({ state: { ...state, ...patch } });
}

async function getState() {
  const { state = {} } = await chrome.storage.session.get('state');
  return state;
}

class XdubError extends Error {
  constructor(code, detail) { super(detail || code); this.code = code; }
}

function classify(status, message) {
  const m = String(message || '');
  if (/api key not valid|API_KEY_INVALID|api key expired|permission denied|unauthenticated/i.test(m)) return 'errKey';
  if (status === 429 || /quota|exhausted|rate limit/i.test(m)) return 'errQuota';
  return null;
}

// ---------- uygun modelleri bul ----------
let models = null;

function modelVersion(id) {
  const m = id.match(/gemini-(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

async function getModels(key) {
  if (models && models.key === key) return models;
  const res = await fetch(`${API}/models?pageSize=1000&key=${encodeURIComponent(key)}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (body.error && body.error.message) || res.status;
    throw new XdubError(classify(res.status, msg) || 'errGeneric', String(msg));
  }
  const list = (body.models || []).map((m) => ({
    id: m.name.replace(/^models\//, ''),
    methods: m.supportedGenerationMethods || []
  }));
  const isText = (m) => m.methods.includes('generateContent') &&
    /^(gemini|gemma)/.test(m.id) &&
    !/(tts|image|live|audio|embed|robotics|computer|vision|learnlm|aqa|nano|e2b|e4b|-1b|-2b)/.test(m.id);
  const rank = (id) => {
    const preview = /(preview|exp)/.test(id) ? 1 : 0;
    if (/^gemini/.test(id) && /flash/.test(id) && !/lite/.test(id)) return 0 + preview * 2;
    if (/^gemini/.test(id) && /flash-lite/.test(id)) return 1 + preview * 2;
    if (/^gemma/.test(id)) return 5;
    if (/^gemini/.test(id) && /pro/.test(id)) return 6 + preview;
    return 8;
  };
  const gemmaSize = (id) => { const m = id.match(/(\d+)b/); return m ? parseInt(m[1], 10) : 0; };
  const text = list
    .filter(isText)
    .sort((a, b) => (rank(a.id) - rank(b.id)) ||
      (modelVersion(b.id) - modelVersion(a.id)) ||
      (gemmaSize(b.id) - gemmaSize(a.id)))
    .map((m) => m.id);
  const live = list
    .filter((m) => m.methods.includes('bidiGenerateContent') && !/(translate|transcribe)/.test(m.id))
    .sort((a, b) =>
      (/native-audio/.test(a.id) - /native-audio/.test(b.id)) ||   // sabit sesli modeller önce
      (/thinking/.test(a.id) - /thinking/.test(b.id)) ||
      (modelVersion(b.id) - modelVersion(a.id)))
    .map((m) => m.id);
  models = { key, text, live, textIdx: 0, liveIdx: 0 };
  return models;
}

// ---------- çeviri ----------
function retryDelaySeconds(body) {
  try {
    const d = (body.error.details || []).find((x) => x.retryDelay);
    if (d) return parseFloat(d.retryDelay) || 0;
  } catch (_) {}
  return 0;
}

let lastTrNote = '';   // tanılama: son çeviride Claude neden kullanılamadı
async function translate(lines, context, target) {
  lastTrNote = '';
  const s = await getSettings();
  if (!s.apiKey && !s.claudeKey) throw new XdubError('errNoKey');
  const langName = (XDUB_LANGS[target || s.targetLanguage] || XDUB_LANGS.tr).en;
  const system =
    `You translate YouTube video subtitles into ${langName} for a voice dub. ` +
    `Input is JSON {"context": [previous source lines], "lines": [{"text", "seconds"}]}. ` +
    `Return a JSON array of strings with exactly one ${langName} translation per input line, in the same order. ` +
    `Write natural, fluent, spoken ${langName}, the way a professional dubbing studio would. ` +
    `Auto-generated captions may lack punctuation and contain recognition errors: infer what the speaker meant. ` +
    `Keep each line short enough to be spoken at a calm, unhurried pace within the given number of seconds; shorten wording if needed but keep the meaning. ` +
    `Keep names and terminology consistent. Never merge, split, skip or explain lines. ` +
    `Spelling must be flawless: use the correct letters of ${langName} (for Turkish: ç, ğ, ı, İ, ö, ş, ü), correct grammar, ` +
    `correct suffixes and apostrophes for proper names (e.g. Gorthak'a), and proper punctuation. Re-read each line before answering.`;
  const payload = JSON.stringify({ context, lines });

  // Claude anahtarı varsa çeviriyi Claude yapar; hata olursa Gemini'ye düşer
  let claudeErr = '', claudeCode = 'errGeneric';
  if (s.claudeKey) {
    try {
      const out = await claudeTranslate(s.claudeKey, system, payload, lines);
      setState({ error: null });
      return out;
    } catch (e) {
      claudeErr = `Claude: ${String(e.message || e).slice(0, 120)}`;
      claudeCode = e.code || 'errGeneric';
      await setState({ error: `${claudeErr} (Gemini ile devam)` });
    }
  } else {
    claudeErr = 'Claude anahtarı kayıtlı değil';
  }
  lastTrNote = claudeErr;
  if (!s.apiKey) throw new XdubError(claudeCode, claudeErr);   // Gemini yedeği yok
  const m = await getModels(s.apiKey);

  // sıralama: en son çalışan model başta, son bir saatte hata verenler sonda
  const { goodText, badText = {} } = await chrome.storage.local.get(['goodText', 'badText']);
  const nowT = Date.now();
  const isBad = (id) => (badText[id] || 0) > nowT;
  let order = [...m.text.filter((x) => !isBad(x)), ...m.text.filter(isBad)];
  if (goodText && order.includes(goodText) && !isBad(goodText)) {
    order = [goodText, ...order.filter((x) => x !== goodText)];
  }
  if (!order.length) throw new XdubError('errNoModel');

  const markBad = async (model) => {
    const { badText: b = {} } = await chrome.storage.local.get('badText');
    b[model] = Date.now() + 3600 * 1000;
    await chrome.storage.local.set({ badText: b });
  };

  // tek bir modele istek: {ok, arr} ya da {ok:false, status, msg}
  const attempt = async (model, signal) => {
    for (let pass = 0; pass < 2; pass++) {
      const gemma = /^gemma/.test(model);
      const generationConfig = { temperature: 0.3 };
      if (!gemma) {
        generationConfig.responseMimeType = 'application/json';
        generationConfig.responseSchema = { type: 'ARRAY', items: { type: 'STRING' } };
      }
      const useThinkingOff = !gemma && !(m.noThinking && m.noThinking[model]);
      if (useThinkingOff) {
        generationConfig.thinkingConfig = /gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: 'low' };
      }
      const reqBody = gemma
        ? { contents: [{ role: 'user', parts: [{ text: `${system}\n\nOutput ONLY the JSON array, nothing else.\n\nINPUT:\n${payload}` }] }], generationConfig }
        : { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: payload }] }], generationConfig };
      let res, body;
      try {
        res = await fetchTimeout(`${API}/models/${model}:generateContent?key=${encodeURIComponent(s.apiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
          signal
        }, lines.length <= 8 ? 15000 : 40000);
        body = await res.json().catch(() => ({}));
      } catch (e) {
        return { ok: false, status: signal && signal.aborted ? 0 : 504, msg: 'timeout' };
      }
      if (res.ok) {
        const text = (((body.candidates || [])[0] || {}).content || {}).parts
          ?.map((p) => p.text || '').join('') || '[]';
        let arr = null;
        try { arr = JSON.parse(text); } catch (_) {
          const a = text.indexOf('['), b = text.lastIndexOf(']');
          if (a >= 0 && b > a) { try { arr = JSON.parse(text.slice(a, b + 1)); } catch (_) {} }
        }
        if (!Array.isArray(arr) || !arr.length) return { ok: false, status: 422, msg: 'bad JSON' };
        return { ok: true, model, arr };
      }
      const msg = (body.error && body.error.message) || String(res.status);
      if (res.status === 400 && /think/i.test(msg) && useThinkingOff) {
        m.noThinking = { ...(m.noThinking || {}), [model]: true };
        continue;
      }
      return { ok: false, status: res.status, msg };
    }
    return { ok: false, status: 400, msg: 'thinking config' };
  };

  const lang = xdubUiLang(s);
  const done = (r) => {
    chrome.storage.local.set({ goodText: r.model });
    setState({ error: null });
    return lines.map((_, i) => String(r.arr[i] || '').trim());
  };
  let lastFail = null;

  // modelleri ikişer ikişer dene: ilki 5 sn içinde cevap vermezse ikincisi de devreye girer
  for (let k = 0; k < order.length; k += 2) {
    const pair = order.slice(k, k + 2);
    const ctrls = pair.map(() => new AbortController());
    const results = [];
    const p0 = attempt(pair[0], ctrls[0].signal).then((r) => { results[0] = r; return r; });
    const runs = [p0];
    if (pair[1]) {
      runs.push(new Promise((resolve) => {
        let started = false;
        const go = () => {
          if (started) return;
          started = true;
          attempt(pair[1], ctrls[1].signal).then((r) => { results[1] = r; resolve(r); });
        };
        const t = setTimeout(go, 5000);
        p0.then((r) => {
          clearTimeout(t);
          if (r.ok && !started) resolve({ ok: false, skipped: true });
          else go();
        });
      }));
    }
    const winner = await new Promise((resolve) => {
      let left = runs.length;
      runs.forEach((p) => p.then((r) => {
        if (r.ok) resolve(r);
        else if (--left === 0) resolve(null);
      }));
    });
    if (winner) {
      ctrls.forEach((c) => c.abort());
      return done(winner);
    }
    for (let j = 0; j < pair.length; j++) {
      const r = results[j];
      if (!r) continue;
      if (classify(r.status, r.msg) === 'errKey') throw new XdubError('errKey', r.msg);
      lastFail = { model: pair[j], ...r };
      await markBad(pair[j]);
    }
    if (lastFail) await setState({ error: `${claudeErr ? claudeErr + ' · ' : ''}Gemini ${lastFail.model}: ${lastFail.status} ${String(lastFail.msg).slice(0, 100)}` });
  }
  if (lastFail && lastFail.status === 429) throw new XdubError('errQuota', lastFail.msg);
  throw new XdubError('errGeneric', lastFail ? `${lastFail.model}: ${lastFail.msg}` : 'no model');
}

// ---------- Claude ile çeviri ----------
const CLAUDE_API = 'https://api.anthropic.com/v1';
const CLAUDE_MODEL = 'claude-haiku-5-5';

function claudeHeaders(key) {
  return {
    'x-api-key': key,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
    'content-type': 'application/json'
  };
}

async function claudeTranslate(key, system, payload, lines) {
  const res = await fetchTimeout(`${CLAUDE_API}/messages`, {
    method: 'POST',
    headers: claudeHeaders(key),
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 4096,
      system: system + ' Output ONLY the JSON array, with no other text.',
      messages: [{ role: 'user', content: payload }]
    })
  }, lines.length <= 8 ? 20000 : 45000);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (body.error && body.error.message) || `HTTP ${res.status}`;
    const code = res.status === 401 || res.status === 403 ? 'errClaudeKey'
      : /credit balance|billing/i.test(message) ? 'errClaudeCredit' : 'errGeneric';
    throw new XdubError(code, message);
  }
  const text = (body.content || []).map((c) => c.text || '').join('');
  let arr = null;
  try { arr = JSON.parse(text); } catch (_) {
    const a = text.indexOf('['), b = text.lastIndexOf(']');
    if (a >= 0 && b > a) { try { arr = JSON.parse(text.slice(a, b + 1)); } catch (_) {} }
  }
  if (!Array.isArray(arr) || !arr.length) throw new Error('bad JSON');
  return lines.map((_, i) => String(arr[i] || '').trim());
}

// ---------- anlam eşleştirme (çift altyazıda üzerine gelince karşılığı parlasın) ----------
async function alignWords(items) {
  const s = await getSettings();
  const system =
    'You are a professional translator and linguist. Each input item has line "a" and its translation "b". ' +
    'Align them by TRANSLATION EQUIVALENCE: produce pairs [span of a, span of b] where both spans express the same meaning. ' +
    'The size of a span is decided by meaning, never by length: ' +
    '(1) where words correspond one to one, pair single words ("dramatik" = "dramatic"); ' +
    '(2) a Turkish word whose suffixes carry meanings that English expresses with separate words pairs with all of those English words ("evlerimizden" = "from our houses", "gerekmiyor" = "does not have to", "Osmanlı İmparatorluğu\'nun" = "of the Ottoman Empire"); ' +
    '(3) idioms, fixed expressions and phrasal verbs pair as wholes with their equivalent, even if the individual words differ ("göz kulak ol" = "keep an eye on", "vazgeçti" = "gave up"); ' +
    '(4) a meaning that the translator rendered freely pairs with whatever span renders it; ' +
    'never bundle independent meanings into one span, and never split an expression whose meaning is not the sum of its words. ' +
    'Word order differs between the languages (Turkish is verb-final), so pairs need not follow the same order. Words with no counterpart are left out. ' +
    'Copy every span EXACTLY as it appears in its line (contiguous, same spelling). ' +
    'Return ONLY a JSON array with one entry per item, in order; each entry is an array of pairs ["span of a", "span of b"]. ' +
    'Example for a="Ve bunun dramatik bir şey olması gerekmiyor." b="And this does not have to be anything dramatic.": ' +
    '[[["Ve","And"],["bunun","this"],["dramatik","dramatic"],["bir şey","anything"],["olması gerekmiyor","does not have to be"]]]';
  const payload = JSON.stringify(items);
  let text = '', errs = [];
  // önce Claude, olmazsa Gemini
  if (s.claudeKey) {
    try {
      const res = await fetchTimeout(`${CLAUDE_API}/messages`, {
        method: 'POST',
        headers: claudeHeaders(s.claudeKey),
        body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 8000, system, messages: [{ role: 'user', content: payload }] })
      }, 60000);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body.error && body.error.message) || `HTTP ${res.status}`);
      text = (body.content || []).map((c) => c.text || '').join('');
    } catch (e) { errs.push('Claude: ' + String(e.message || e).slice(0, 100)); }
  }
  if (!text && s.apiKey) {
    const m = await getModels(s.apiKey).catch(() => null);
    const { goodText } = await chrome.storage.local.get('goodText');
    let order = m ? m.text.filter((x) => !/^gemma/.test(x)) : [];
    if (goodText && order.includes(goodText)) order = [goodText, ...order.filter((x) => x !== goodText)];
    for (const model of order.slice(0, 3)) {
      try {
        const res = await fetchTimeout(`${API}/models/${model}:generateContent?key=${encodeURIComponent(s.apiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: payload }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json' } })
        }, 40000);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error((body.error && body.error.message) || `HTTP ${res.status}`);
        text = (((body.candidates || [])[0] || {}).content || {}).parts?.map((x) => x.text || '').join('') || '';
        if (text) break;
      } catch (e) { errs.push(`Gemini ${model}: ` + String(e.message || e).slice(0, 80)); }
    }
  }
  if (!text) throw new Error(errs.join(' · ') || 'anahtar yok');
  let arr = null;
  try { arr = JSON.parse(text); } catch (_) {
    const x = text.indexOf('['), y = text.lastIndexOf(']');
    if (x >= 0 && y > x) { try { arr = JSON.parse(text.slice(x, y + 1)); } catch (_) {} }
  }
  if (!Array.isArray(arr)) throw new Error('bad JSON: ' + text.slice(0, 80));
  return items.map((_, i) => (Array.isArray(arr[i]) ? arr[i] : [])
    .filter((p) => Array.isArray(p) && p.length >= 2)
    .map((p) => [String(p[0] || ''), String(p[1] || '')]));
}

// ---------- seslendirme: her ses için kalıcı bir Gemini Live oturumu ----------
function joinBase64(chunks) {
  let bin = '';
  for (const c of chunks) bin += atob(c);
  return btoa(bin);
}

class VoiceSession {
  constructor(voice, gender) {
    this.voice = voice;
    this.persona = gender === 'female'
      ? 'a clear, composed female university lecturer and documentary narrator'
      : 'a calm, warm and thoughtful male narrator who explains things in a relaxed, conversational way, like a reflective video essayist';
    this.ws = null;
    this.lines = 0;
    this.pending = null;
    this.queue = Promise.resolve();
  }

  close() {
    if (this.ws) { try { this.ws.close(); } catch (_) {} }
    this.ws = null;
  }

  connect(key, model, langName, langCode, compress) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_URL}?key=${encodeURIComponent(key)}`);
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; try { ws.close(); } catch (_) {} reject(new XdubError('errGeneric', 'setup timeout')); }
      }, 12000);
      ws.onopen = () => {
        ws.send(JSON.stringify({
          setup: {
            model: `models/${model}`,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: Object.assign(
                { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.voice } } },
                langCode ? { languageCode: langCode } : {}
              )
            },
            ...(compress ? { contextWindowCompression: { slidingWindow: {} } } : {}),
            systemInstruction: {
              parts: [{
                text:
                  `You are ${this.persona}, recording the ${langName} voice-over of documentaries, lectures and stories. ` +
                  `Every message you receive is the next line of the same script in ${langName}. ` +
                  `Read the line aloud exactly as written, word for word, in natural ${langName}. ` +
                  `Speak in an academic, articulate and measured tone: confident, calm, clearly enunciated, with natural intonation, like a respected professor explaining history. ` +
                  `You are always the SAME single person: keep the same voice, pitch, timbre, accent, pace and loudness on every line, as one continuous take. ` +
                  `Never imitate other characters or change into a different-sounding voice; no dramatic acting, no whispering or shouting. ` +
                  `Never answer it, translate it, comment on it, add words or skip words. Say only the line.`
              }]
            }
          }
        }));
      };
      ws.onmessage = async (ev) => {
        let data = ev.data;
        if (data instanceof Blob) data = await data.text();
        let msg;
        try { msg = JSON.parse(data); } catch (_) { return; }
        if (msg.setupComplete) {
          if (!settled) { settled = true; clearTimeout(timer); resolve(ws); }
          return;
        }
        const sc = msg.serverContent;
        if (!sc || !this.pending || this.pending.ws !== ws) return;
        if (sc.modelTurn && sc.modelTurn.parts) {
          for (const p of sc.modelTurn.parts) {
            if (p.inlineData && p.inlineData.data) this.pending.chunks.push(p.inlineData.data);
          }
        }
        if (sc.turnComplete) this.pending.finish();
      };
      ws.onclose = (ev) => {
        if (this.ws === ws) this.ws = null;
        const reason = ev.reason || `closed (${ev.code})`;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new XdubError(classify(0, reason) || 'errGeneric', reason));
        }
        if (this.pending && this.pending.ws === ws) this.pending.fail(new XdubError(classify(0, reason) || 'errGeneric', reason));
      };
    });
  }

  async ensure() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    this.close();
    const s = await getSettings();
    if (!s.apiKey) throw new XdubError('errNoKey');
    const m = await getModels(s.apiKey);
    const langName = (XDUB_LANGS[s.targetLanguage] || XDUB_LANGS.tr).en;
    let lastErr = null;
    while (m.liveIdx < m.live.length) {
      try {
        const model = m.live[m.liveIdx];
        const code = XDUB_BCP47[s.targetLanguage] || s.targetLanguage;
        // native-audio modelleri dil kodu kabul etmez; diğerlerinde dili sabitle.
        // Kayan bağlam penceresi oturumun kesilmeden sürmesini sağlar; desteklenmezse onsuz dene.
        const tries = [
          [/native-audio/.test(model) ? null : code, true],
          [null, true],
          [null, false]
        ];
        let ok = false, err = null;
        for (const [lc, comp] of tries) {
          try { this.ws = await this.connect(s.apiKey, model, langName, lc, comp); ok = true; break; }
          catch (e) { if (e.code === 'errKey') throw e; err = e; }
        }
        if (!ok) throw err;
        this.lines = 0;
        return;
      } catch (e) {
        lastErr = e;
        if (e.code === 'errKey') throw e;
        m.liveIdx++;
      }
    }
    m.liveIdx = 0; // bir dahaki sefere baştan dene
    throw lastErr || new XdubError('errNoModel');
  }

  speak(text, cancelled) {
    const job = this.queue.then(() => {
      if (cancelled && cancelled()) throw new XdubError('flushed');
      return this._speak(text);
    });
    this.queue = job.catch(() => {});
    return job;
  }

  async _speak(text) {
    await this.ensure();
    this.lines++;
    const ws = this.ws;
    return new Promise((resolve, reject) => {
      const chunks = [];
      const timer = setTimeout(() => {
        this.pending = null;
        this.close();
        reject(new XdubError('errGeneric', 'voice timeout'));
      }, 30000);
      this.pending = {
        ws,
        chunks,
        finish: () => { clearTimeout(timer); this.pending = null; resolve(joinBase64(chunks)); },
        fail: (e) => { clearTimeout(timer); this.pending = null; reject(e); }
      };
      ws.send(JSON.stringify({
        clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true }
      }));
    });
  }
}

const voices = new Map();   // gender -> [VoiceSession, VoiceSession]
let flushEpoch = 0;

function pool(gender) {
  let p = voices.get(gender);
  if (!p) { p = []; voices.set(gender, p); }
  return p;
}

let maleVoiceName = XDUB_VOICES.male;
function newSession(gender) {
  const name = gender === 'female' ? XDUB_VOICES.female : maleVoiceName;
  const v = new VoiceSession(name, gender);
  v.waiting = 0;
  return v;
}

// Normal istekler hep ana hatta gider (ses tonu sabit kalır).
// Acil istekler (ses geride kaldıysa) boştaki hatta, gerekirse 3 hatta kadar açarak gider.
async function tts(text, gender, urgent) {
  const epoch = flushEpoch;
  const st = await getSettings();
  maleVoiceName = XDUB_MALE_VOICES.includes(st.maleVoice) ? st.maleVoice : XDUB_VOICES.male;
  const p = pool(gender);
  if (!p.length) p.push(newSession(gender));
  let v = p[0];
  if (urgent) {
    v = p.reduce((a, b) => (b.waiting < a.waiting ? b : a));
    if (v.waiting > 0 && p.length < 3) { v = newSession(gender); p.push(v); }
  }
  v.waiting++;
  try {
    return await v.speak(text, () => epoch !== flushEpoch);
  } finally {
    v.waiting--;
  }
}

function flushVoices() { flushEpoch++; }

function closeVoices() {
  for (const p of voices.values()) p.forEach((v) => v.close());
  voices.clear();
}

// ---------- sekmeye bağlanma ----------
async function ensureContent(tabId) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'xdub-ping' });
    if (r && r.ok) return true;
  } catch (_) {}
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['inject.js'], world: 'MAIN' });
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['common.js', 'content.js'] });
    return true;
  } catch (_) {
    return false;
  }
}

async function start(tabId) {
  const prev = await getState();
  if (prev.running && prev.tabId != null && prev.tabId !== tabId) await stop();
  const s = await getSettings();
  const lang = xdubUiLang(s);
  if (!(await ensureContent(tabId))) {
    await setState({ running: false, error: xdubT('errNoTab', lang) });
    return;
  }
  await setState({ running: true, tabId, status: xdubT('stLoadingCaptions', lang), error: null, phase: 'preparing', pct: 0 });
  chrome.action.setBadgeBackgroundColor({ color: '#2fbb4f' });
  chrome.action.setBadgeText({ text: 'ON', tabId });
  models = null; // anahtar değişmiş olabilir
  try { await chrome.tabs.sendMessage(tabId, { type: 'xdub-start' }); } catch (_) {
    await setState({ running: false, error: xdubT('errNoTab', lang) });
  }
}

async function stop() {
  const st = await getState();
  if (st.tabId != null) {
    try { await chrome.tabs.sendMessage(st.tabId, { type: 'xdub-stop' }); } catch (_) {}
    chrome.action.setBadgeText({ text: '', tabId: st.tabId });
  }
  closeVoices();
  const s = await getSettings();
  await setState({ running: false, tabId: null, status: xdubT('stStopped', xdubUiLang(s)), phase: null, pct: null });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'background') return;
  (async () => {
    try {
      switch (msg.type) {
        case 'start': await start(msg.tabId); sendResponse({ ok: true }); break;
        case 'reloadSelf':
          sendResponse({ ok: true });
          setTimeout(() => chrome.runtime.reload(), 200);
          break;
        case 'startSelf':
          if (sender.tab && sender.tab.id != null) await start(sender.tab.id);
          sendResponse({ ok: true });
          break;
        case 'stop': await stop(); sendResponse({ ok: true }); break;
        case 'status': {
          const patch = { status: msg.status, phase: msg.phase || null, pct: msg.pct == null ? null : msg.pct };
          if ('error' in msg) patch.error = msg.error;
          await setState(patch);
          sendResponse({ ok: true });
          break;
        }
        case 'stopped': {
          const st = await getState();
          if (st.tabId != null) chrome.action.setBadgeText({ text: '', tabId: st.tabId });
          closeVoices();
          await setState({ running: false, tabId: null, status: msg.status, error: msg.error || null, phase: null, pct: null });
          sendResponse({ ok: true });
          break;
        }
        case 'checkClaudeKey': {
          try {
            const res = await fetchTimeout(`${CLAUDE_API}/models`, { headers: claudeHeaders(msg.key) }, 15000);
            sendResponse({ ok: res.ok, status: res.status });
          } catch (e) {
            sendResponse({ ok: false, status: 0 });
          }
          break;
        }
        case 'checkKey': {
          try {
            const res = await fetchTimeout(`${API}/models?pageSize=5&key=${encodeURIComponent(msg.key)}`, {}, 15000);
            sendResponse({ ok: res.ok, status: res.status });
          } catch (e) {
            sendResponse({ ok: false, status: 0 });
          }
          break;
        }
        case 'translate':
          jobStart();
          try { sendResponse({ result: await translate(msg.lines, msg.context || [], msg.lang), note: lastTrNote }); } finally { jobEnd(); }
          break;
        case 'align':
          try { sendResponse({ result: await alignWords(msg.items) }); }
          catch (e) { sendResponse({ error: String(e.message || e) }); }
          break;
        case 'preview': {
          // pencerede seçilen sesi kısa bir cümleyle dinlet
          const v = new VoiceSession(msg.voice, 'male');
          try { sendResponse({ pcm: await v.speak(msg.text) }); } finally { v.close(); }
          break;
        }
        case 'ttsFlush': flushVoices(); sendResponse({ ok: true }); break;
        case 'tts':
          jobStart();
          try { sendResponse({ pcm: await tts(msg.text, msg.gender, !!msg.urgent) }); } finally { jobEnd(); }
          break;
        default: sendResponse({});
      }
    } catch (e) {
      sendResponse({ error: e.code || 'errGeneric', detail: String(e.message || e) });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const st = await getState();
  if (st.running && st.tabId === tabId) await stop();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.settings) {
    const o = changes.settings.oldValue || {}, n = changes.settings.newValue || {};
    if (o.apiKey !== n.apiKey) { models = null; closeVoices(); }
    if (o.targetLanguage !== n.targetLanguage || o.maleVoice !== n.maleVoice) closeVoices();
  }
});

// ---------- kendini güncelleme ----------
// Klasördeki dosyalar değişince (build.txt) eklenti kendini yeniler; açık YouTube sekmelerine yeniden yüklenir.
async function readBuild() {
  try { return (await (await fetch(chrome.runtime.getURL('build.txt'), { cache: 'no-store' })).text()).trim(); }
  catch (_) { return ''; }
}
async function markBuild() { await chrome.storage.local.set({ build: await readBuild() }); }
async function checkUpdate() {
  const { build } = await chrome.storage.local.get('build');
  const now = await readBuild();
  if (!now) return;
  if (!build) { await chrome.storage.local.set({ build: now }); return; }
  if (now === build) return;
  const st = await getState();
  await chrome.storage.local.set({ resumeTab: st.running ? st.tabId : null });
  chrome.runtime.reload();
}
chrome.alarms.create('xdub-update', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'xdub-update') checkUpdate(); });
chrome.runtime.onStartup.addListener(markBuild);

// Ayar sürümü: eski kurulumlarda varsayılanları yeni düzene geçir (çift altyazı açık, dublaj sesi kapalı)
chrome.runtime.onInstalled.addListener(async () => {
  await markBuild();
  const { settings = {} } = await chrome.storage.sync.get('settings');
  if ((settings.settingsVersion || 1) < XDUB_SETTINGS_VERSION) {
    settings.dubVoice = false;
    settings.dualSubs = true;
    settings.settingsVersion = XDUB_SETTINGS_VERSION;
    await chrome.storage.sync.set({ settings });
  }
  // güncellemeden sonra açık YouTube sekmelerine yeniden yüklen; çalışıyorduysa kaldığı yerden başlat
  const { resumeTab } = await chrome.storage.local.get('resumeTab');
  await chrome.storage.local.remove('resumeTab');
  const tabs = await chrome.tabs.query({ url: ['https://www.youtube.com/*', 'https://m.youtube.com/*'] }).catch(() => []);
  for (const t of tabs) {
    if (t.id === resumeTab) start(t.id).catch(() => {});
    else ensureContent(t.id).catch(() => {});
  }
});
