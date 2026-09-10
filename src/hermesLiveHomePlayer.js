/**
 * Hermes Live player: PCM from /api/admin/hermes-live-broadcast/audio (SSE)
 * + Screenshot Player JPEG ~1 FPS + ticker transcript sync.
 * Works in ADMIN (Hermes Live pane) and on the home page.
 * GEV_HERMES_LIVE_HOME_V2
 * GEV_HERMES_LIVE_HOME_DEFAULT_V1 — homepage auto-start safe / re-entrant
 * GEV_HERMES_LIVE_HOME_AUDIO_UNLOCK_V2 — queue PCM until gesture; tap chip unlocks
 * GEV_HERMES_LIVE_SILENCE_WATCHDOG_V1 — SSE reconnect + AudioContext resume on silence/visibility
 * GEV_HERMES_LIVE_UNMUTE_DEFAULT_V1 — unmuted is product default; early chip; first gesture anywhere; gain=1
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
  let pcmBytes = 0;
  let playlistCache = [];
  let playlistIndex = 0;
  let audioUnlocked = false;
  let masterGain = null; // unmuted default (gain=1); Stop Cloudy stops the player instead
  let pendingPcm = [];
  const PENDING_PCM_MAX = 24; // ~0.5–1s of Live chunks
  let unlockUiEl = null;
  let unlockWired = false;
  let lastClientPcmAt = 0;
  let sseReconnectTimer = null;
  let silenceWatchTimer = null;
  let visibilityWired = false;

  function tickerNodes() {
    const d = documentRef;
    if (!d) return [];
    const ids = [
      'gev-screenshot-player-ticker',
      'live-news-ticker-content',
      'screenshot-player-status-ticker',
      'screenshot-player-ticker',
      'weather-desk-ticker',
      'weather-desk-status-ticker',
      'admin-hermes-live-broadcast-status',
    ];
    const nodes = [];
    for (const id of ids) {
      const el = d.getElementById(id);
      if (el) nodes.push(el);
    }
    for (const sel of [
      '.live-news-ticker-content',
      '.screenshot-player-status-ticker',
      '.weather-desk-ticker',
      '[data-role="screenshot-status-ticker"]',
      '.admin-hermes-live-broadcast-message',
    ]) {
      d.querySelectorAll?.(sel)?.forEach?.((el) => nodes.push(el));
    }
    return [...new Set(nodes)];
  }


  const TICKER_UNSAFE_RE = /credits?\s*deplet|ai\s*studio|prepayment|\bbilli|\bquota\b|\bbilling\b|resource[_\s-]?exhausted|\b429\b|insufficient.{0,24}(fund|credit)|payment.?required|exceeded.{0,24}limit|PERMISSION_DENIED|UNAUTHENTICATED|RESOURCE_EXHAUSTED|Gemini HTTP\s*4\d\d/i;

  function isTickerUnsafeText(text) {
    const t = String(text || '');
    if (!t.trim()) return false;
    if (/^\s*ERROR\s*·/i.test(t)) return true;
    if (TICKER_UNSAFE_RE.test(t)) return true;
    // raw exception / stack dumps
    if (/\bError:\s/.test(t) && /\bat\s+\S+/.test(t)) return true;
    return false;
  }

  const NEUTRAL_TICKER = 'CLOUD COMPUTER AI.COM · STAND BY';

  /** Admin / console only — never scroll billing or API failures on-air. */
  function paintAdminError(msg) {
    const raw = String(msg || '').trim();
    if (!raw) return;
    try { console.warn?.('[hermes-live] ticker-suppressed:', raw.slice(0, 240)); } catch { /* ignore */ }
    const line = raw.startsWith('ERROR') ? `HERMES LIVE · ${raw}` : `HERMES LIVE · ERROR · ${raw}`;
    for (const el of tickerNodes()) {
      try {
        if (el.id === 'gev-screenshot-player-ticker') continue;
        if (el.id === 'live-news-ticker-content') continue;
        if (el.id === 'screenshot-player-status-ticker' || el.id === 'screenshot-player-ticker') continue;
        if (el.id === 'weather-desk-ticker' || el.id === 'weather-desk-status-ticker') continue;
        if (el.id === 'admin-hermes-live-broadcast-status') {
          /* status chip stays LIVE; message node carries detail */
          continue;
        }
        el.textContent = line;
        el.hidden = false;
        el.setAttribute?.('data-hermes-live-error', '1');
      } catch { /* ignore */ }
    }
  }

  function paintTranscript(text) {
    const t = String(text || '').trim();
    if (!t) return;
    // Never feed billing / API / raw exception noise into on-air ticker.
    if (isTickerUnsafeText(t)) {
      paintAdminError(t);
      return;
    }
    lastTranscript = t;
    const line = `HERMES LIVE · ${t}`;
    // Prefer soft marquee API — append/replace text without resetting transform mid-scroll.
    let softHandled = false;
    try {
      if (typeof windowRef?.__gevScreenshotPlayer?.setTickerText === 'function') {
        windowRef.__gevScreenshotPlayer.setTickerText(line, { hermes: true });
        softHandled = true;
      }
    } catch { /* ignore */ }
    if (!softHandled) {
      try {
        windowRef?.dispatchEvent?.(new CustomEvent('gev:screenshot-ticker-text', {
          detail: { text: line, hermes: true },
        }));
      } catch { /* ignore */ }
    }
    if (!softHandled) {
      documentRef?.querySelectorAll?.('.gev-screenshot-player-ticker-text')?.forEach?.((el) => {
        try { el.textContent = line; } catch { /* ignore */ }
      });
    }
    for (const el of tickerNodes()) {
      try {
        if (el.id === 'gev-screenshot-player-ticker') {
          el.setAttribute?.('data-hermes-live-transcript', '1');
          if (!softHandled) {
            el.querySelectorAll?.('.gev-screenshot-player-ticker-text')?.forEach?.((span) => { span.textContent = line; });
          }
        } else if (el.id === 'admin-hermes-live-broadcast-status') {
          /* keep LIVE status line; transcript goes to message */
        } else {
          el.textContent = line;
          el.hidden = false;
        }
        el.setAttribute?.('data-hermes-live-transcript', '1');
      } catch { /* ignore */ }
    }
    try {
      windowRef?.dispatchEvent?.(new CustomEvent('gev:hermes-live-transcript', { detail: { text: t, pcmBytes } }));
    } catch { /* ignore */ }
  }

  function ensureAudio() {
    if (audioCtx) {
      try {
        if (masterGain && typeof masterGain.gain?.value === 'number' && masterGain.gain.value < 1) {
          masterGain.gain.value = 1; // unmute default
        }
      } catch { /* ignore */ }
      return audioCtx;
    }
    const AC = windowRef?.AudioContext || windowRef?.webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = new AC({ sampleRate: 24000 });
    } catch {
      try { audioCtx = new AC(); } catch { audioCtx = null; }
    }
    nextTime = 0;
    if (audioCtx) {
      try {
        masterGain = audioCtx.createGain();
        masterGain.gain.value = 1; // product default: unmuted / full volume
        masterGain.connect(audioCtx.destination);
      } catch {
        masterGain = null;
      }
    }
    return audioCtx;
  }

  function audioOut() {
    return masterGain || audioCtx?.destination || null;
  }

  function showUnlockUi(needed) {
    const d = documentRef;
    if (!d) return;
    if (!needed) {
      try { unlockUiEl?.remove?.(); } catch { /* ignore */ }
      unlockUiEl = null;
      return;
    }
    if (unlockUiEl && d.body?.contains?.(unlockUiEl)) return;
    const btn = d.createElement('button');
    btn.type = 'button';
    btn.id = 'gev-hermes-live-unmute';
    btn.className = 'gev-hermes-live-unmute';
    btn.textContent = 'Tap anywhere for sound';
    btn.setAttribute('aria-label', 'Enable Hermes Live audio — tap anywhere');
    btn.style.cssText = [
      'position:fixed', 'left:50%', 'bottom:88px', 'transform:translateX(-50%)',
      'z-index:2147483000', 'padding:10px 16px', 'border-radius:999px',
      'border:1px solid rgba(120,220,255,.55)', 'background:rgba(6,18,32,.92)',
      'color:#d7f6ff', 'font:600 13px/1.2 Inter,system-ui,sans-serif',
      'cursor:pointer', 'box-shadow:0 8px 28px rgba(0,0,0,.45)',
      'backdrop-filter:blur(8px)',
    ].join(';');
    btn.addEventListener('click', (ev) => {
      try { ev.preventDefault(); ev.stopPropagation(); } catch { /* ignore */ }
      void unlockAudioNow(true);
    }, true);
    try { d.body?.appendChild?.(btn); } catch { /* ignore */ }
    unlockUiEl = btn;
  }

  function markAudioUnlocked() {
    if (!audioUnlocked) return;
    showUnlockUi(false);
  }

  function enqueuePcm(arrayBuffer) {
    if (!arrayBuffer || !arrayBuffer.byteLength) return;
    pendingPcm.push(arrayBuffer.slice(0));
    while (pendingPcm.length > PENDING_PCM_MAX) pendingPcm.shift();
  }

  function schedulePcm16(arrayBuffer) {
    const ctx = ensureAudio();
    if (!ctx || !arrayBuffer) return false;
    if (ctx.state === 'suspended') return false;
    const view = new DataView(arrayBuffer);
    const samples = Math.floor(view.byteLength / 2);
    if (samples < 1) return false;
    pcmBytes += samples * 2;
    // Always decode as 24 kHz Live PCM; browser may resample the buffer.
    const buffer = ctx.createBuffer(1, samples, 24000);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < samples; i++) {
      ch[i] = view.getInt16(i * 2, true) / 32768;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const out = audioOut() || ctx.destination;
    src.connect(out);
    const now = ctx.currentTime;
    if (nextTime < now + 0.04) nextTime = now + 0.04;
    src.start(nextTime);
    nextTime += buffer.duration;
    return true;
  }

  function flushPendingPcm() {
    if (!pendingPcm.length) return;
    const queued = pendingPcm.splice(0, pendingPcm.length);
    for (const buf of queued) {
      if (!schedulePcm16(buf)) {
        // Still locked — put remainder back.
        pendingPcm = queued.slice(queued.indexOf(buf)).concat(pendingPcm);
        break;
      }
    }
  }

  function playPcm16(arrayBuffer) {
    if (!arrayBuffer) return;
    lastClientPcmAt = Date.now();
    // Count arrival even before unlock so UI can prompt.
    if (!audioUnlocked) {
      enqueuePcm(arrayBuffer);
      showUnlockUi(true);
      return;
    }
    if (!schedulePcm16(arrayBuffer)) {
      enqueuePcm(arrayBuffer);
      showUnlockUi(true);
      audioUnlocked = false;
    } else {
      markAudioUnlocked();
    }
  }

  async function unlockAudioNow(fromGesture = false) {
    try {
      const ctx = ensureAudio();
      if (!ctx) return false;
      try {
        if (masterGain) masterGain.gain.value = 1; // unmuted default
      } catch { /* ignore */ }
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch { /* ignore */ }
      }
      // Always nudge autoplay with a tiny silent buffer (more aggressive on load;
      // gesture path is what browsers actually unlock).
      try {
        const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 24000);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        const out = audioOut() || ctx.destination;
        src.connect(out);
        src.start(0);
      } catch { /* ignore */ }
      if (ctx.state === 'running') {
        audioUnlocked = true;
        nextTime = ctx.currentTime + 0.05;
        flushPendingPcm();
        markAudioUnlocked();
        try {
          windowRef?.dispatchEvent?.(new CustomEvent('gev:hermes-live-audio-unlocked', {
            detail: { pcmBytes, fromGesture: !!fromGesture },
          }));
        } catch { /* ignore */ }
        return true;
      }
      // Gesture still required by browser — keep chip early/visible.
      showUnlockUi(true);
      return false;
    } catch {
      return false;
    }
  }

  function captureScreenshotJpeg() {
    const d = documentRef;
    if (!d) return null;
    const candidates = [
      '#gev-screenshot-player img',
      '#gev-screenshot-player canvas',
      '#gev-screenshot-player-mount img',
      '#gev-screenshot-player-mount canvas',
      '#screenshot-player img',
      '#screenshot-player canvas',
      '.screenshot-player img',
      '.screenshot-player canvas',
      '[data-screenshot-player] img',
      '[data-screenshot-player] canvas',
      '#admin-screenshot-player img',
      '.admin-screenshot-player-thumb',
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
    const fromApi = windowRef?.__gevScreenshotPlayer?.getCurrent?.();
    if (fromApi) {
      return {
        headline: fromApi.headline || fromApi.title || '',
        body: fromApi.title || '',
        place: fromApi.place || '',
        url: fromApi.url || '',
      };
    }
    if (!d) return {};
    const headline =
      d.querySelector('#screenshot-player-headline, .screenshot-player-headline, [data-screenshot-headline]')?.textContent ||
      d.querySelector('#weather-desk-headline, .weather-desk-headline')?.textContent ||
      '';
    const body =
      d.querySelector('#screenshot-player-body, .screenshot-player-body, [data-screenshot-body]')?.textContent ||
      d.querySelector('#weather-desk-ticker, .weather-desk-ticker, .screenshot-player-status-ticker')?.textContent ||
      '';
    return { headline: headline.trim(), body: body.trim(), place: '', url: '' };
  }

  async function refreshPlaylist() {
    if (!fetchImpl) return;
    try {
      const r = await fetchImpl('/api/screenshot-player', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-GEV-Admin': '1' },
      });
      const j = await r.json().catch(() => ({}));
      const list = j?.playlist || j?.items || [];
      if (Array.isArray(list) && list.length) playlistCache = list;
    } catch { /* ignore */ }
  }

  async function jpegFromUrl(url) {
    if (!fetchImpl || !url || !documentRef) return null;
    try {
      const r = await fetchImpl(url, { credentials: 'same-origin' });
      if (!r.ok) return null;
      const blob = await r.blob();
      const bmp = await createImageBitmap(blob);
      const c = documentRef.createElement('canvas');
      const w = Math.min(bmp.width, 1280);
      const h = Math.round((bmp.height / bmp.width) * w);
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      bmp.close?.();
      return c.toDataURL('image/jpeg', 0.72);
    } catch {
      return null;
    }
  }

  async function postFrame() {
    if (!fetchImpl || !active) return;
    let dataUrl = captureScreenshotJpeg();
    let slide = slideText();
    if (!dataUrl) {
      if (!playlistCache.length) await refreshPlaylist();
      if (playlistCache.length) {
        const item = playlistCache[playlistIndex % playlistCache.length];
        playlistIndex += 1;
        slide = {
          headline: item.title || '',
          body: item.title || '',
          place: '',
          url: item.url || '',
        };
        dataUrl = await jpegFromUrl(item.url);
      } else if (slide.url) {
        dataUrl = await jpegFromUrl(slide.url);
      }
    }
    try {
      await fetchImpl('/api/admin/hermes-live-broadcast/frame', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-GEV-Admin': '1', Accept: 'application/json' },
        body: JSON.stringify({
          jpeg: dataUrl || '',
          headline: slide.headline || '',
          body: slide.body || '',
          place: slide.place || '',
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
      if (j?.transcript) {
        if (isTickerUnsafeText(j.transcript)) paintAdminError(j.transcript);
        else paintTranscript(j.transcript);
      }
      if (j?.lastError) paintAdminError(j.lastError);
    } catch { /* ignore */ }
  }

  function scheduleSseReconnect(delayMs = 1500) {
    if (!active) return;
    if (sseReconnectTimer) return;
    sseReconnectTimer = windowRef?.setTimeout?.(() => {
      sseReconnectTimer = null;
      if (!active) return;
      connectSse();
    }, delayMs) || null;
  }

  function connectSse() {
    if (!windowRef?.EventSource) return;
    try {
      try { ws?.close?.(); } catch { /* ignore */ }
      const es = new windowRef.EventSource('/api/admin/hermes-live-broadcast/audio');
      ws = es;
      es.addEventListener('pcm', (ev) => {
        try {
          const bin = Uint8Array.from(atob(ev.data), (c) => c.charCodeAt(0));
          playPcm16(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
        } catch { /* ignore */ }
      });
      es.addEventListener('transcript', (ev) => {
        try {
          const j = JSON.parse(ev.data);
          if (j.text) {
            if (isTickerUnsafeText(j.text)) paintAdminError(j.text);
            else paintTranscript(j.text);
          }
          if (j.error) paintAdminError(j.error);
        } catch {
          if (ev.data) {
            if (isTickerUnsafeText(ev.data)) paintAdminError(ev.data);
            else paintTranscript(ev.data);
          }
        }
      });
      es.addEventListener('status', (ev) => {
        try {
          const j = JSON.parse(ev.data);
          if (j.lastError) paintAdminError(j.lastError);
        } catch { /* ignore */ }
      });
      es.onerror = () => {
        // Native EventSource auto-retries some failures; force a clean reopen if dead.
        try {
          if (es.readyState === 2 /* CLOSED */) {
            try { es.close?.(); } catch { /* ignore */ }
            if (ws === es) ws = null;
            scheduleSseReconnect(1200);
          }
        } catch { /* ignore */ }
      };
    } catch { /* ignore */ }
  }

  function wireVisibilityResume() {
    if (visibilityWired || !windowRef?.document) return;
    visibilityWired = true;
    const onVis = () => {
      if (!active) return;
      if (windowRef.document.visibilityState !== 'visible') return;
      void unlockAudioNow(false);
      if (!ws || ws.readyState === 2) scheduleSseReconnect(400);
    };
    try { windowRef.document.addEventListener('visibilitychange', onVis); } catch { /* ignore */ }
    try {
      windowRef.addEventListener?.('focus', () => {
        if (!active) return;
        void unlockAudioNow(false);
      });
    } catch { /* ignore */ }
  }

  function tickClientSilenceWatch() {
    if (!active) return;
    const gap = lastClientPcmAt ? Date.now() - lastClientPcmAt : null;
    // Waiting for first PCM after connect: allow longer; then 18s silence → reopen SSE + unlock chip.
    if (gap == null) return;
    if (gap < 18000) return;
    try { paintTranscript('HERMES LIVE · reconnecting audio…'); } catch { /* ignore */ }
    showUnlockUi(true);
    audioUnlocked = false;
    scheduleSseReconnect(200);
    void unlockAudioNow(false);
    lastClientPcmAt = Date.now(); // avoid reconnect spam until next window
  }

  function connectAudioWs() {
    connectSse();
  }

  function unlockAudioOnce() {
    // Unmute default: create AudioContext + try resume/silent unlock immediately.
    // Browsers may still require a gesture — any first click/key/touch unlocks.
    try { ensureAudio(); } catch { /* ignore */ }
    showUnlockUi(true); // early chip; removed once running
    void unlockAudioNow(false);
    if (unlockWired) return;
    unlockWired = true;
    const events = ['pointerdown', 'keydown', 'touchstart', 'click'];
    const onGesture = () => {
      void unlockAudioNow(true);
    };
    for (const ev of events) {
      try { windowRef?.addEventListener?.(ev, onGesture, { capture: true, passive: true }); } catch { /* ignore */ }
    }
    // Keep listeners: browsers can re-suspend; chip also unlocks on click.
  }

  function start() {
    if (active) {
      // Re-entrant: keep timers, refresh SSE + audio unlock.
      unlockAudioOnce();
      wireVisibilityResume();
      connectAudioWs();
      void pollStatus();
      return { ok: true, already: true };
    }
    active = true;
    pcmBytes = 0;
    playlistIndex = 0;
    lastClientPcmAt = 0;
    ensureAudio();
    unlockAudioOnce();
    wireVisibilityResume();
    connectAudioWs();
    void refreshPlaylist().then(() => postFrame());
    void pollStatus();
    frameTimer = windowRef?.setInterval?.(() => { void postFrame(); }, 8000) || null;
    pollTimer = windowRef?.setInterval?.(() => { void pollStatus(); }, 1500) || null;
    if (!silenceWatchTimer) {
      silenceWatchTimer = windowRef?.setInterval?.(() => { try { tickClientSilenceWatch(); } catch { /* ignore */ } }, 4000) || null;
    }
    paintTranscript('HERMES LIVE · connecting…');
    if (!audioUnlocked) showUnlockUi(true);
    return { ok: true };
  }

  function stop() {
    active = false;
    audioUnlocked = false;
    pendingPcm = [];
    showUnlockUi(false);
    try { windowRef?.clearInterval?.(frameTimer); } catch { /* ignore */ }
    try { windowRef?.clearInterval?.(pollTimer); } catch { /* ignore */ }
    try { windowRef?.clearInterval?.(silenceWatchTimer); } catch { /* ignore */ }
    try { windowRef?.clearTimeout?.(sseReconnectTimer); } catch { /* ignore */ }
    frameTimer = null;
    pollTimer = null;
    silenceWatchTimer = null;
    sseReconnectTimer = null;
    try { ws?.close?.(); } catch { /* ignore */ }
    ws = null;
    try { audioCtx?.close?.(); } catch { /* ignore */ }
    audioCtx = null;
    masterGain = null;
    nextTime = 0;
    return { ok: true, stopped: true, pcmBytes };
  }

  return {
    start,
    stop,
    unlockAudio: () => unlockAudioNow(true),
    paintTranscript,
    getLastTranscript: () => lastTranscript,
    getPcmBytes: () => pcmBytes,
    isAudioUnlocked: () => audioUnlocked,
  };
}

export default createHermesLiveHomePlayer;
