/**
 * Home-page Hermes Live player: PCM from /api/admin/hermes-live-broadcast/audio
 * + Screenshot Player JPEG ~1 FPS + ticker transcript sync.
 * GEV_HERMES_LIVE_HOME_V1
 */
export function createHermesLiveHomePlayer({
  windowRef = typeof window !== 'undefined' ? window : null,
  documentRef = typeof document !== 'undefined' ? document : null,
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  WebSocketImpl = typeof WebSocket !== 'undefined' ? WebSocket : null,
} = {}) {
  let ws = null;
  let audioCtx = null;
  let nextTime = 0;
  let frameTimer = null;
  let pollTimer = null;
  let lastTranscript = '';
  let active = false;

  function tickerNodes() {
    const d = documentRef;
    if (!d) return [];
    const ids = [
      'live-news-ticker-content',
      'screenshot-player-status-ticker',
      'screenshot-player-ticker',
      'weather-desk-ticker',
      'weather-desk-status-ticker',
    ];
    const nodes = [];
    for (const id of ids) {
      const el = d.getElementById(id);
      if (el) nodes.push(el);
    }
    // class-based fallbacks
    for (const sel of [
      '.live-news-ticker-content',
      '.screenshot-player-status-ticker',
      '.weather-desk-ticker',
      '[data-role="screenshot-status-ticker"]',
    ]) {
      d.querySelectorAll?.(sel)?.forEach?.((el) => nodes.push(el));
    }
    return [...new Set(nodes)];
  }

  function paintTranscript(text) {
    const t = String(text || '').trim();
    if (!t) return;
    lastTranscript = t;
    const line = `HERMES LIVE · ${t}`;
    for (const el of tickerNodes()) {
      try {
        el.textContent = line;
        el.setAttribute?.('data-hermes-live-transcript', '1');
      } catch { /* ignore */ }
    }
    try {
      windowRef?.dispatchEvent?.(new CustomEvent('gev:hermes-live-transcript', { detail: { text: t } }));
    } catch { /* ignore */ }
  }

  function ensureAudio() {
    if (audioCtx) return audioCtx;
    const AC = windowRef?.AudioContext || windowRef?.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC({ sampleRate: 24000 });
    nextTime = 0;
    return audioCtx;
  }

  function playPcm16(arrayBuffer) {
    const ctx = ensureAudio();
    if (!ctx || !arrayBuffer) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const view = new DataView(arrayBuffer);
    const samples = view.byteLength / 2;
    if (samples < 1) return;
    const buffer = ctx.createBuffer(1, samples, 24000);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < samples; i++) {
      ch[i] = view.getInt16(i * 2, true) / 32768;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    if (nextTime < now + 0.05) nextTime = now + 0.05;
    src.start(nextTime);
    nextTime += buffer.duration;
  }

  function captureScreenshotJpeg() {
    const d = documentRef;
    if (!d) return null;
    const candidates = [
      '#screenshot-player img',
      '#screenshot-player canvas',
      '.screenshot-player img',
      '.screenshot-player canvas',
      '[data-screenshot-player] img',
      '[data-screenshot-player] canvas',
      '#admin-screenshot-player img',
      'img.screenshot-player-frame',
    ];
    let el = null;
    for (const sel of candidates) {
      el = d.querySelector(sel);
      if (el) break;
    }
    if (!el) return null;
    try {
      if (el.tagName === 'CANVAS') {
        return el.toDataURL('image/jpeg', 0.7);
      }
      if (el.tagName === 'IMG' && el.naturalWidth) {
        const c = d.createElement('canvas');
        const w = Math.min(el.naturalWidth, 1280);
        const h = Math.round((el.naturalHeight / el.naturalWidth) * w);
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(el, 0, 0, w, h);
        return c.toDataURL('image/jpeg', 0.7);
      }
    } catch { /* ignore */ }
    return null;
  }

  function slideText() {
    const d = documentRef;
    if (!d) return {};
    const headline =
      d.querySelector('#screenshot-player-headline, .screenshot-player-headline, [data-screenshot-headline]')?.textContent ||
      d.querySelector('#weather-desk-headline, .weather-desk-headline')?.textContent ||
      '';
    const body =
      d.querySelector('#screenshot-player-body, .screenshot-player-body, [data-screenshot-body]')?.textContent ||
      d.querySelector('#weather-desk-ticker, .weather-desk-ticker, .screenshot-player-status-ticker')?.textContent ||
      '';
    return { headline: headline.trim(), body: body.trim() };
  }

  async function postFrame() {
    if (!fetchImpl || !active) return;
    const dataUrl = captureScreenshotJpeg();
    const slide = slideText();
    try {
      await fetchImpl('/api/admin/hermes-live-broadcast/frame', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-GEV-Admin': '1', Accept: 'application/json' },
        body: JSON.stringify({
          jpeg: dataUrl || '',
          headline: slide.headline,
          body: slide.body,
        }),
      });
    } catch { /* ignore */ }
  }

  async function pollStatus() {
    if (!fetchImpl || !active) return;
    try {
      const r = await fetchImpl('/api/admin/hermes-live-broadcast', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-GEV-Admin': '1' },
      });
      const j = await r.json().catch(() => ({}));
      if (j?.transcript) paintTranscript(j.transcript);
      if (j?.lastError) paintTranscript(`ERROR · ${j.lastError}`);
    } catch { /* ignore */ }
  }

  function connectSse() {
    if (!windowRef?.EventSource) return;
    try {
      const es = new windowRef.EventSource('/api/admin/hermes-live-broadcast/audio');
      ws = es; // reuse slot for close
      es.addEventListener('pcm', (ev) => {
        try {
          const bin = Uint8Array.from(atob(ev.data), (c) => c.charCodeAt(0));
          playPcm16(bin.buffer);
        } catch { /* ignore */ }
      });
      es.addEventListener('transcript', (ev) => {
        try {
          const j = JSON.parse(ev.data);
          if (j.text) paintTranscript(j.text);
          if (j.error) paintTranscript('ERROR · ' + j.error);
        } catch {
          if (ev.data) paintTranscript(ev.data);
        }
      });
      es.addEventListener('status', (ev) => {
        try {
          const j = JSON.parse(ev.data);
          if (j.lastError) paintTranscript('ERROR · ' + j.lastError);
        } catch { /* ignore */ }
      });
      es.onerror = () => { /* keep alive */ };
    } catch { /* ignore */ }
  }

  function connectAudioWs() {
    // Prefer SSE (works through most proxies); WS path optional later
    connectSse();
    return;

    if (!WebSocketImpl || !windowRef?.location) return;
    const proto = windowRef.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${windowRef.location.host}/api/admin/hermes-live-broadcast/audio`;
    try { ws?.close?.(); } catch { /* ignore */ }
    ws = new WebSocketImpl(url);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.transcript) paintTranscript(msg.transcript);
          if (msg.error) paintTranscript(`ERROR · ${msg.error}`);
        } catch { /* ignore */ }
        return;
      }
      playPcm16(ev.data);
    };
    ws.onerror = () => paintTranscript('ERROR · audio socket');
  }

  function start() {
    active = true;
    ensureAudio();
    connectAudioWs();
    void postFrame();
    void pollStatus();
    frameTimer = windowRef?.setInterval?.(() => { void postFrame(); }, 1000) || null;
    pollTimer = windowRef?.setInterval?.(() => { void pollStatus(); }, 1500) || null;
    paintTranscript('HERMES LIVE · connecting…');
    return { ok: true };
  }

  function stop() {
    active = false;
    try { windowRef?.clearInterval?.(frameTimer); } catch { /* ignore */ }
    try { windowRef?.clearInterval?.(pollTimer); } catch { /* ignore */ }
    frameTimer = null;
    pollTimer = null;
    try { ws?.close?.(); } catch { /* ignore */ }
    ws = null;
    try { audioCtx?.close?.(); } catch { /* ignore */ }
    audioCtx = null;
    return { ok: true, stopped: true };
  }

  return { start, stop, paintTranscript, getLastTranscript: () => lastTranscript };
}

export default createHermesLiveHomePlayer;
