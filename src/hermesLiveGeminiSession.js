/**
 * Hermes Live Broadcast — Gemini Multimodal Live session.
 * Screenshot Player JPEG + slide text → Live WS → 24 kHz PCM + output transcript.
 * API key stays server-side.
 * GEV_HERMES_LIVE_RECONNECT_V1 — auto-reconnect on WS close while active
 * GEV_HERMES_LIVE_SILENCE_WATCHDOG_V1 — force reconnect when PCM goes silent
 */
import WebSocket from 'ws';

export const GEMINI_LIVE_WS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

/** Prefer Live / native-audio models; fall back list tried on setup failure. */
export const GEMINI_LIVE_MODELS = [
  'models/gemini-2.5-flash-native-audio-latest',
  'models/gemini-2.5-flash-native-audio-preview-12-2025',
  'models/gemini-3.1-flash-live-preview',
  'models/gemini-2.5-flash-native-audio-preview-09-2025',
];

const HERMES_SYSTEM = `You are Hermes, on-air meteorologist for CCAI Weather / Gods Eye View.
Narrate ONLY what you see in the Screenshot Player frames and any slide/weather text provided.
Speak clearly for a live broadcast. Keep lines short. Do not invent cities not shown.
CRITICAL: Speak ONLY the on-air sentences viewers should hear. Never speak planning, reasoning, stage directions, markdown, or meta commentary (no "I'm ready", "Announcing", "**Title**", etc.).`;

export function createHermesLiveGeminiSession({
  getApiKey,
  WebSocketImpl = WebSocket,
  models = GEMINI_LIVE_MODELS,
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
  let reconnectAttempt = 0;
  let phase = 'idle';
  let lastPcmAt = 0;
  const audioClients = new Set();
  let pendingSpeak = null;

  function clearReconnect() {
    if (reconnectTimer) {
      try { clearTimeout(reconnectTimer); } catch { /* ignore */ }
      reconnectTimer = null;
    }
  }

  function status(extra = {}) {
    const s = {
      active,
      setupDone,
      live: Boolean(active && ws && ws.readyState === 1 && setupDone),
      connecting: Boolean(active && ws && ws.readyState === 0),
      phase,
      model: models[modelIndex] || '',
      lastError: lastError || '',
      transcript: transcriptBuf.slice(-500),
      reconnectAttempt,
      lastPcmAt,
      silenceMs: lastPcmAt ? Date.now() - lastPcmAt : null,
      ...extra,
    };
    if (extra.phase) phase = extra.phase;
    try { onStatus?.(s); } catch { /* ignore */ }
    return s;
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
    if (!active) return;
    clearReconnect();
    const attempt = reconnectAttempt;
    // Cap backoff ~30s; keep trying while homepage default wants Live on.
    const delay = Math.min(30000, 1200 * Math.max(1, 2 ** Math.min(attempt, 4)));
    phase = 'reconnecting';
    status({ phase: 'reconnecting', reason, delayMs: delay });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!active) return;
      reconnectAttempt += 1;
      // After a few fails, rotate model; otherwise stick with current.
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
      lastError = msg.error.message || JSON.stringify(msg.error);
      onError?.(lastError);
      status({ phase: 'error' });
      return;
    }
    if (msg.setupComplete != null || msg.setupComplete === true || Object.prototype.hasOwnProperty.call(msg, 'setupComplete')) {
      setupDone = true;
      lastError = '';
      reconnectAttempt = 0;
      status({ phase: 'ready' });
      // Kick narration once setup completes
      sendClientContent(
        `${HERMES_SYSTEM}\n\nBegin now: describe the current Screenshot Player weather slide for viewers.`,
        true,
      );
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
      pushTranscript(sc.outputTranscription.text, Boolean(sc.outputTranscription.finished));
    }
    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part?.inlineData?.data && (/audio\/pcm/i.test(part.inlineData.mimeType || 'audio/pcm') || !part.inlineData.mimeType || /audio/i.test(part.inlineData.mimeType))) {
          const buf = Buffer.from(part.inlineData.data, 'base64');
          broadcastPcm(buf);
        }
        if (part?.text) pushTranscript(part.text, false);
      }
    }
    if (sc.turnComplete) status({ phase: 'turn-complete' });
  }

  function connect({ fromReconnect = false } = {}) {
    const key = String(getApiKey?.() || '').trim();
    if (!key) {
      lastError = 'Gemini API key missing';
      onError?.(lastError);
      return status({ phase: 'missing-key' });
    }
    const model = models[modelIndex] || models[0];
    const url = `${GEMINI_LIVE_WS}?key=${encodeURIComponent(key)}`;
    clearReconnect();
    closeWs();
    status({ phase: 'connecting', model, fromReconnect });
    ws = new WebSocketImpl(url);
    ws.on('open', () => {
      const setup = {
        setup: {
          model,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Orus' } },
            },
          },
          systemInstruction: {
            parts: [{ text: HERMES_SYSTEM }],
          },
          outputAudioTranscription: {},
        },
      };
      try {
        ws.send(JSON.stringify(setup));
      } catch (e) {
        lastError = e?.message || String(e);
        onError?.(lastError);
      }
    });
    ws.on('message', handleServerMessage);
    ws.on('error', (err) => {
      lastError = err?.message || String(err);
      onError?.(lastError);
      status({ phase: 'ws-error' });
    });
    ws.on('close', (code, reason) => {
      const r = reason?.toString?.() || '';
      const hadSetup = setupDone;
      setupDone = false;
      ws = null;
      // First connection: try next model if setup never completed.
      if (active && !hadSetup && !fromReconnect && modelIndex < models.length - 1 && reconnectAttempt === 0) {
        modelIndex += 1;
        status({ phase: 'retry-model', code, reason: r });
        connect();
        return;
      }
      if (active) {
        lastError = `WebSocket closed (${code}) ${r}`.trim();
        onError?.(lastError);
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
      'Screenshot Player slide update for live narration:',
      place && `Place: ${place}`,
      headline && `Headline: ${headline}`,
      body && `Copy: ${body}`,
      'Speak this as Hermes for the on-air ticker audience.',
    ].filter(Boolean);
    return sendClientContent(bits.join('\n'), true);
  }

  /**
   * Speak a desk/hermes script on-air. If WS not ready, queue until setupComplete.
   * @returns {'sent'|'queued'|false}
   */
  function speakScript(script, { headline = '', place = '', label = 'CCAI Weather Desk' } = {}) {
    const t = String(script || '').trim();
    if (!t) return false;
    const bits = [
      `${label} on-air script. Speak ONLY these sentences for viewers, verbatim. No preamble or meta.`,
      place && `Place: ${place}`,
      headline && `Headline: ${headline}`,
      t,
    ].filter(Boolean);
    const msg = bits.join('\n');
    if (setupDone && ws && ws.readyState === 1) {
      return sendClientContent(msg, true) ? 'sent' : false;
    }
    pendingSpeak = msg;
    return 'queued';
  }

  function start() {
    active = true;
    modelIndex = 0;
    reconnectAttempt = 0;
    transcriptBuf = '';
    lastError = '';
    clearReconnect();
    return connect();
  }

  function stop() {
    active = false;
    pendingSpeak = null;
    clearReconnect();
    closeWs();
    return status({ phase: 'stopped' });
  }

  function ensureLive(reason = 'ensure', { force = false } = {}) {
    if (!active) {
      return start();
    }
    if (!force && ws && ws.readyState === 1 && setupDone) {
      return status({ phase: phase || 'ready', already: true, reason });
    }
    if (!force && ws && ws.readyState === 0) {
      return status({ phase: 'connecting', already: true, reason });
    }
    // Dead / half-open / forced silence recovery while still marked active.
    clearReconnect();
    reconnectAttempt = 0;
    lastError = '';
    lastPcmAt = 0;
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
