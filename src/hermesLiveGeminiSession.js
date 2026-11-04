/**
 * Hermes Live Broadcast — Gemini Multimodal Live session.
 * Screenshot Player JPEG + slide text → Live WS → 24 kHz PCM + output transcript.
 * API key stays server-side.
 * GEV_HERMES_LIVE_RECONNECT_V1 — auto-reconnect on WS close while active
 * GEV_HERMES_LIVE_SILENCE_WATCHDOG_V1 — force reconnect when PCM goes silent
 * GEV_HERMES_LIVE_SETUP_TIMEOUT_V1 — fail loud if setupComplete never arrives
 */
import WebSocket from 'ws';

export const GEMINI_LIVE_WS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

/** Prefer Live / native-audio models; fall back list tried on setup failure. */
export const GEMINI_LIVE_MODELS = [
  'models/gemini-2.5-flash-native-audio-latest',
  'models/gemini-2.5-flash-native-audio-preview-09-2025',
  'models/gemini-2.5-flash-native-audio-preview-12-2025',
  'models/gemini-3.1-flash-live-preview',
];

const SETUP_TIMEOUT_MS = 12000;

const HERMES_SYSTEM = `You are Hermes, on-air meteorologist for Cloud Computer AI.com.
Your ONLY job is to read weather scripts aloud for TV viewers.
When the user message contains a weather script, immediately speak those sentences out loud, word for word.
Always pronounce the brand as Cloud Computer AI.com — never CCAI, CCIA, or abbreviations.
NEVER speak planning, reasoning, titles, markdown, stage directions, or meta lines.
Forbidden phrases include: "I'm ready", "Delivering the Script", "Awaiting", "Stand by", "I will now", "As Hermes".
If there is no script yet, remain completely silent — do not announce that you are waiting.`;

/** Expand CCAI/CCIA abbreviations to full spoken brand before Live audio. */
export function expandOnAirBrand(s) {
  return String(s || '')
    .replace(/\bCCAI\b/gi, 'Cloud Computer AI.com')
    .replace(/\bCCIA\b/gi, 'Cloud Computer AI.com')
    .replace(/C\.C\.A\.I\.?/gi, 'Cloud Computer AI.com');
}

function isFatalBillingError(text) {
  const t = String(text || '').toLowerCase();
  return (
    t.includes('prepayment credits are depleted')
    || t.includes('credits are depleted')
    || t.includes('billing')
    || t.includes('insufficient')
    || t.includes('quota exceeded')
    || t.includes('resource_exhausted')
  );
}

/** Build the setup payload proven to be accepted by BidiGenerateContent (nested generationConfig). */
const HERMES_META_RE = /(Awaiting|Delivering the Script|Announcing|I'?m ready|standby mode|I will now|As Hermes|\*\*[^*]+\*\*)/i;

function looksLikeHermesMeta(chunk) {
  const s = String(chunk || '').trim();
  if (!s) return false;
  if (HERMES_META_RE.test(s)) return true;
  // Planning prose before the actual weather sentence.
  if (/^(I(?:'?m| am) |I(?:'?ve| have) |I'll |I will )/i.test(s) && !/Cloud Computer AI\.com|Tropical|forecast|storm|hurricane|depression|mph|miles/i.test(s)) {
    return true;
  }
  return false;
}

export function buildHermesLiveSetup(model, { systemInstruction = HERMES_SYSTEM } = {}) {
  return {
    setup: {
      model,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Orus' } },
        },
      },
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      outputAudioTranscription: {},
    },
  };
}

export function createHermesLiveGeminiSession({
  getApiKey,
  WebSocketImpl = WebSocket,
  models = GEMINI_LIVE_MODELS,
  setupTimeoutMs = SETUP_TIMEOUT_MS,
  onPcm,
  onTranscript,
  onStatus,
  onError,
} = {}) {
  let ws = null;
  let active = false;
  let modelIndex = 0;
  let setupDone = false;
  let lastError = '';
  let transcriptBuf = '';
  let reconnectTimer = null;
  let setupTimer = null;
  let reconnectAttempt = 0;
  let phase = 'idle';
  let lastPcmAt = 0;
  let fatalStop = false;
  const audioClients = new Set();
  let pendingSpeak = null;
  let connectGeneration = 0;

  function clearReconnect() {
    if (reconnectTimer) {
      try { clearTimeout(reconnectTimer); } catch { /* ignore */ }
      reconnectTimer = null;
    }
  }

  function clearSetupTimer() {
    if (setupTimer) {
      try { clearTimeout(setupTimer); } catch { /* ignore */ }
      setupTimer = null;
    }
  }

  function status(extra = {}) {
    const s = {
      active,
      setupDone,
      live: Boolean(active && ws && ws.readyState === 1 && setupDone),
      connecting: Boolean(active && ws && (ws.readyState === 0 || (ws.readyState === 1 && !setupDone))),
      phase,
      model: models[modelIndex] || '',
      lastError: lastError || '',
      transcript: transcriptBuf.slice(-500),
      reconnectAttempt,
      lastPcmAt,
      silenceMs: lastPcmAt ? Date.now() - lastPcmAt : null,
      fatalStop,
      ...extra,
    };
    if (extra.phase) phase = extra.phase;
    try { onStatus?.(s); } catch { /* ignore */ }
    return s;
  }

  function setError(msg, { notify = true } = {}) {
    const m = String(msg || '').trim();
    if (!m) return;
    lastError = m;
    if (notify) {
      try { onError?.(lastError); } catch { /* ignore */ }
    }
  }

  function broadcastPcm(buf) {
    if (buf && (buf.byteLength || buf.length)) lastPcmAt = Date.now();
    try { onPcm?.(buf); } catch { /* ignore */ }
    for (const client of audioClients) {
      try {
        if (client.readyState === 1) client.send(buf);
      } catch { /* ignore */ }
    }
  }

  function pushTranscript(text, finished = false) {
    const t = String(text || '').trim();
    if (!t) return;
    transcriptBuf = `${transcriptBuf} ${t}`.trim().slice(-2000);
    try { onTranscript?.(t, { finished, full: transcriptBuf }); } catch { /* ignore */ }
  }

  function closeWs() {
    clearSetupTimer();
    setupDone = false;
    try {
      if (ws) {
        ws.removeAllListeners?.();
        ws.close?.();
      }
    } catch { /* ignore */ }
    ws = null;
  }

  function scheduleReconnect(reason = 'close') {
    if (!active || fatalStop) return;
    clearReconnect();
    const attempt = reconnectAttempt;
    const delay = Math.min(30000, 1200 * Math.max(1, 2 ** Math.min(attempt, 4)));
    phase = 'reconnecting';
    status({ phase: 'reconnecting', reason, delayMs: delay });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!active || fatalStop) return;
      reconnectAttempt += 1;
      if (reconnectAttempt > 0 && reconnectAttempt % 3 === 0 && modelIndex < models.length - 1) {
        modelIndex += 1;
      } else if (reconnectAttempt > 0 && reconnectAttempt % 6 === 0) {
        modelIndex = 0;
      }
      console.info('[Hermes Live Gemini] reconnect', reason, 'attempt', reconnectAttempt, 'model', models[modelIndex]);
      connect({ fromReconnect: true });
    }, delay);
  }

  function handleServerMessage(raw) {
    let msg;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString()); } catch { return; }
    if (msg.error) {
      const errText = msg.error.message || JSON.stringify(msg.error);
      setError(errText);
      clearSetupTimer();
      status({ phase: 'error' });
      if (isFatalBillingError(errText)) {
        fatalStop = true;
        active = false;
        clearReconnect();
        closeWs();
        status({ phase: 'fatal-billing' });
      }
      return;
    }
    if (msg.setupComplete != null || msg.setupComplete === true || Object.prototype.hasOwnProperty.call(msg, 'setupComplete')) {
      setupDone = true;
      lastError = '';
      reconnectAttempt = 0;
      clearSetupTimer();
      status({ phase: 'ready' });
      // Do not auto-narrate or "stand by" on connect — that clientContent becomes
      // spoken meta ("Awaiting on-air…"). Stay silent until Weather Desk speakScript.
      if (pendingSpeak) {
        const queued = pendingSpeak;
        pendingSpeak = null;
        sendClientContent(queued, true);
      }
      return;
    }
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.outputTranscription?.text) {
      const chunk = sc.outputTranscription.text;
      if (!looksLikeHermesMeta(chunk)) {
        pushTranscript(chunk, Boolean(sc.outputTranscription.finished));
      }
    }
    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part?.inlineData?.data && (/audio\/pcm/i.test(part.inlineData.mimeType || 'audio/pcm') || !part.inlineData.mimeType || /audio/i.test(part.inlineData.mimeType))) {
          const buf = Buffer.from(part.inlineData.data, 'base64');
          broadcastPcm(buf);
        }
        // Ignore modelTurn text — Live often emits planning/thought text that is not on-air audio.
      }
    }
    if (sc.turnComplete) status({ phase: 'turn-complete' });
  }

  function armSetupTimeout(generation) {
    clearSetupTimer();
    setupTimer = setTimeout(() => {
      setupTimer = null;
      if (!active || setupDone || generation !== connectGeneration) return;
      const model = models[modelIndex] || models[0];
      const msg = `Live setup timed out after ${setupTimeoutMs}ms (no setupComplete) model=${model}`;
      setError(msg);
      status({ phase: 'setup-timeout' });
      try { ws?.close?.(4000, 'setup-timeout'); } catch { /* ignore */ }
      // close handler will rotate / reconnect
    }, setupTimeoutMs);
  }

  function connect({ fromReconnect = false } = {}) {
    const key = String(getApiKey?.() || '').trim();
    if (!key) {
      setError('Gemini API key missing');
      return status({ phase: 'missing-key' });
    }
    if (fatalStop) {
      return status({ phase: 'fatal-billing' });
    }
    const model = models[modelIndex] || models[0];
    const url = `${GEMINI_LIVE_WS}?key=${encodeURIComponent(key)}`;
    clearReconnect();
    closeWs();
    const generation = ++connectGeneration;
    status({ phase: 'connecting', model, fromReconnect });
    ws = new WebSocketImpl(url);
    armSetupTimeout(generation);
    ws.on('open', () => {
      if (generation !== connectGeneration) return;
      const payload = buildHermesLiveSetup(model);
      try {
        ws.send(JSON.stringify(payload));
      } catch (e) {
        setError(e?.message || String(e));
        clearSetupTimer();
      }
    });
    ws.on('message', handleServerMessage);
    ws.on('error', (err) => {
      setError(err?.message || String(err));
      status({ phase: 'ws-error' });
    });
    ws.on('close', (code, reason) => {
      if (generation !== connectGeneration && ws !== null) {
        // superseded connection
      }
      const r = reason?.toString?.() || '';
      const hadSetup = setupDone;
      clearSetupTimer();
      setupDone = false;
      ws = null;
      const closeMsg = `WebSocket closed (${code})${r ? ` ${r}` : ''}`.trim();

      // Always surface close reason when setup never completed — credits/errors arrive on close, not as JSON msgs.
      if (!hadSetup && r) {
        setError(closeMsg);
      } else if (!hadSetup && !lastError) {
        setError(closeMsg);
      } else if (r && isFatalBillingError(r)) {
        setError(closeMsg);
      }

      if (isFatalBillingError(r) || isFatalBillingError(lastError)) {
        fatalStop = true;
        active = false;
        clearReconnect();
        status({ phase: 'fatal-billing', code, reason: r });
        return;
      }

      // First connection: try next model if setup never completed.
      if (active && !hadSetup && !fromReconnect && modelIndex < models.length - 1 && reconnectAttempt === 0) {
        modelIndex += 1;
        status({ phase: 'retry-model', code, reason: r });
        connect();
        return;
      }
      if (active) {
        if (!lastError) setError(closeMsg);
        status({ phase: 'closed', code, reason: r });
        scheduleReconnect(`close-${code}`);
        return;
      }
      status({ phase: 'closed', code, reason: r });
    });
    return status({ phase: 'connecting' });
  }

  function sendJson(obj) {
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  function sendClientContent(text, turnComplete = true) {
    return sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: String(text || '') }] }],
        turnComplete: Boolean(turnComplete),
      },
    });
  }

  function sendJpegFrame(base64Jpeg, mimeType = 'image/jpeg') {
    const data = String(base64Jpeg || '').replace(/^data:image\/\w+;base64,/, '');
    if (!data) return false;
    return sendJson({
      realtimeInput: {
        video: { data, mimeType: mimeType || 'image/jpeg' },
      },
    });
  }

  function sendSlideNarration({ headline = '', body = '', place = '', script = '' } = {}) {
    if (script) {
      return speakScript(script, { headline, place });
    }
    const bits = [
      'Screenshot Player slide update for live narration. Brand as Cloud Computer AI.com — never CCAI or CCIA.',
      place && `Place: ${expandOnAirBrand(place)}`,
      headline && `Headline: ${expandOnAirBrand(headline)}`,
      body && `Copy: ${expandOnAirBrand(body)}`,
      'Speak this as Hermes for the on-air ticker audience. Say Cloud Computer AI.com in full.',
    ].filter(Boolean);
    return sendClientContent(expandOnAirBrand(bits.join('\n')), true);
  }

  /**
   * Speak a desk/hermes script on-air. If WS not ready, queue until setupComplete.
   * @returns {'sent'|'queued'|false}
   */
  function speakScript(script, { headline = '', place = '', label = 'Cloud Computer AI.com Weather Desk' } = {}) {
    const t = expandOnAirBrand(String(script || '').trim());
    if (!t) return false;
    const safeLabel = expandOnAirBrand(label) || 'Cloud Computer AI.com Weather Desk';
    // Send the script alone — instructional wrappers make Live narrate meta ("Delivering the Script").
    // Brand/persona rules live in HERMES_SYSTEM only.
    const msg = expandOnAirBrand(t);
    // Seed ticker/transcript with the real weather script (not model meta).
    try {
      transcriptBuf = msg;
      onTranscript?.({ text: msg, full: msg, finished: true, source: 'speakScript' });
    } catch { /* ignore */ }
    if (setupDone && ws && ws.readyState === 1) {
      return sendClientContent(msg, true) ? 'sent' : false;
    }
    pendingSpeak = msg;
    return 'queued';
  }

  function start() {
    try {
      if (typeof fetch === 'function') {
        /* sync gate via window flag; server also gates */
      }
      if (globalThis.__GEV_GOOGLE_SPEND_KILL__ === true) {
        return status({ phase: 'fatal-billing', reason: 'GOOGLE_SPEND_KILL active' });
      }
    } catch {}

    active = true;
    fatalStop = false;
    modelIndex = 0;
    reconnectAttempt = 0;
    transcriptBuf = '';
    lastError = '';
    lastPcmAt = 0;
    clearReconnect();
    return connect();
  }

  function stop() {
    active = false;
    fatalStop = false;
    pendingSpeak = null;
    clearReconnect();
    clearSetupTimer();
    closeWs();
    return status({ phase: 'stopped' });
  }

  function ensureLive(reason = 'ensure', { force = false } = {}) {
    if (fatalStop && !force) {
      return status({ phase: 'fatal-billing', already: true, reason });
    }
    if (!active) {
      return start();
    }
    if (!force && ws && ws.readyState === 1 && setupDone) {
      return status({ phase: phase || 'ready', already: true, reason });
    }
    if (!force && ws && ws.readyState === 0) {
      return status({ phase: 'connecting', already: true, reason });
    }
    if (!force && ws && ws.readyState === 1 && !setupDone) {
      // Setup in flight — do not clear lastError / tear down.
      return status({ phase: 'connecting', already: true, reason, setupPending: true });
    }
    // Dead / half-open / forced silence recovery while still marked active.
    clearReconnect();
    reconnectAttempt = 0;
    // Preserve billing / setup errors — do not blank lastError on reconnect.
    if (force) {
      fatalStop = false;
      lastError = '';
      lastPcmAt = 0;
    }
    console.info('[Hermes Live Gemini] ensureLive reconnect', reason, force ? '(force)' : '');
    return connect({ fromReconnect: true });
  }

  function msSincePcm() {
    return lastPcmAt ? Date.now() - lastPcmAt : null;
  }

  function addAudioClient(client) {
    audioClients.add(client);
    client.on?.('close', () => audioClients.delete(client));
  }

  function removeAudioClient(client) {
    audioClients.delete(client);
  }

  return {
    start,
    stop,
    ensureLive,
    msSincePcm,
    sendJpegFrame,
    sendSlideNarration,
    speakScript,
    expandOnAirBrand,
    sendClientContent,
    addAudioClient,
    removeAudioClient,
    getStatus: () => status(),
    /** Wanted-on flag (may be true while WS is down). */
    isActive: () => active,
    /** Actually ready to emit PCM. */
    isLive: () => Boolean(active && ws && ws.readyState === 1 && setupDone),
  };
}
