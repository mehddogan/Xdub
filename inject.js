// Xdub – YouTube sayfasının kendi dünyasında çalışan küçük köprü.
// Oynatıcının altyazı isteklerini yakalar ve altyazı izini açar.
// Geliştiren: Mehti Doğan · https://github.com/mehddogan/Xdub

(() => {
  if (window.__xdubInject) return;
  window.__xdubInject = true;

  const post = (data) => window.postMessage({ __xdub: 'from-page', ...data }, '*');
  const isTimedtext = (u) => typeof u === 'string' && u.indexOf('/api/timedtext') !== -1;

  // fetch ile gelen altyazılar
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (isTimedtext(url)) {
        p.then((res) => res.clone().text())
          .then((body) => post({ type: 'timedtext', url, body }))
          .catch(() => {});
      }
    } catch (_) {}
    return p;
  };

  // XMLHttpRequest ile gelen altyazılar
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__xdubUrl = String(url);
    return origOpen.apply(this, arguments);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (isTimedtext(this.__xdubUrl)) {
      this.addEventListener('load', () => {
        try { post({ type: 'timedtext', url: this.__xdubUrl, body: this.responseText }); } catch (_) {}
      });
    }
    return origSend.apply(this, arguments);
  };

  const player = () => document.getElementById('movie_player');

  function trackName(t) {
    if (!t.name) return t.languageCode;
    if (t.name.simpleText) return t.name.simpleText;
    if (t.name.runs) return t.name.runs.map((r) => r.text).join('');
    return t.languageCode;
  }

  function getTracks() {
    const p = player();
    if (!p || !p.getPlayerResponse) return [];
    const r = p.getPlayerResponse() || {};
    const tl = (r.captions || {}).playerCaptionsTracklistRenderer || {};
    const list = tl.captionTracks || [];
    // YouTube'un videonun ses diline göre varsaydığı altyazı
    let defIdx = -1;
    try {
      const at = (tl.audioTracks || [])[tl.defaultAudioTrackIndex || 0];
      if (at && typeof at.defaultCaptionTrackIndex === 'number') defIdx = at.defaultCaptionTrackIndex;
    } catch (_) {}
    // YouTube artık her dile otomatik dublaj + otomatik altyazı ekliyor;
    // konuşulan dil, "orijinal" ses kanalıdır (kimliği .4 ile biter)
    let spoken = '';
    try {
      const f = ((r.streamingData || {}).adaptiveFormats || []).find((x) => x.audioTrack && /\.4$/.test(x.audioTrack.id));
      if (f) spoken = f.audioTrack.id.split(/[.-]/)[0];
    } catch (_) {}
    return list.map((t, i) => ({
      spoken: !!spoken && t.languageCode.split('-')[0] === spoken,
      languageCode: t.languageCode,
      kind: t.kind || '',
      name: trackName(t),
      baseUrl: t.baseUrl,
      isDefault: i === defIdx
    }));
  }

  function enableTrack(track) {
    const p = player();
    if (!p || !p.setOption) return false;
    try { p.loadModule && p.loadModule('captions'); } catch (_) {}
    let target = { languageCode: track.languageCode };
    try {
      const list = p.getOption('captions', 'tracklist') || [];
      const found = list.find((t) => t.languageCode === track.languageCode &&
        ((t.kind || '') === (track.kind || '')));
      if (found) target = found;
      else if (track.kind) target.kind = track.kind;
    } catch (_) {}
    try {
      p.setOption('captions', 'track', target);
      return true;
    } catch (_) {
      return false;
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__xdub !== 'to-page') return;
    const d = e.data;
    if (d.type === 'getTracks') {
      const p = player();
      let videoId = '';
      try { videoId = (p && p.getVideoData && p.getVideoData().video_id) || ''; } catch (_) {}
      post({ type: 'tracks', id: d.id, tracks: getTracks(), videoId });
    } else if (d.type === 'enableTrack') {
      post({ type: 'enabled', id: d.id, ok: enableTrack(d.track) });
    }
  });
})();
