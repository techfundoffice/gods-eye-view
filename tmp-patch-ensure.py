from pathlib import Path
p = Path("src/adminServer.js")
text = p.read_text()
start = text.find("  /** Homepage default: arm Live when a Gemini key is present (no ADMIN click). */")
if start < 0:
    raise SystemExit("ensure block comment not found")
end = text.find("  // Defer so secret file / playlist are ready after Vite middleware mounts.", start)
if end < 0:
    raise SystemExit("defer marker not found")
new_fn = r'''  /** Homepage default: arm Live when a Gemini key is present (no ADMIN click). */
  function ensureHermesLiveHomeDefault(reason = 'boot') {
    try {
      if (!hermesLiveSecret.publicStatus().present) return { ok: false, reason: 'missing-key' };
      // Honor explicit ADMIN/home STOP until START or process restart.
      if (hermesLiveSession.lastAction === 'stop' && reason !== 'boot') {
        return { ok: false, reason: 'operator-stopped' };
      }
      // Prefer ensureLive/isLive: isActive alone stays true after Gemini WS 1011/close,
      // which previously left homepage silent until ADMIN START.
      const st = hermesLiveGemini?.getStatus?.() || {};
      const alreadyLive = Boolean(
        hermesLiveGemini?.isLive?.()
        || (hermesLiveSession.active && st.setupDone && (st.phase === 'ready' || st.phase === 'turn-complete' || st.live))
      );
      if (alreadyLive) {
        return { ok: true, already: true, reason, live: true };
      }
      hermesLiveSession.active = true;
      hermesLiveSession.updatedAt = new Date().toISOString();
      hermesLiveSession.lastAction = `auto-${reason}`;
      hermesLiveLastError = '';
      const g = hermesLiveGemini.ensureLive
        ? hermesLiveGemini.ensureLive(reason)
        : hermesLiveGemini.start();
      try { startHermesLiveSlideshow(); } catch { /* ignore */ }
      console.info('[Hermes Live Broadcast] homepage default ensure', reason, g?.model || '', g?.phase || '');
      return { ok: true, reason, model: g?.model || '', phase: g?.phase || '', live: Boolean(g?.live) };
    } catch (error) {
      console.warn('[Hermes Live Broadcast] auto-start failed:', error?.message || error);
      return { ok: false, error: String(error?.message || error) };
    }
  }
'''
text2 = text[:start] + new_fn + "\n" + text[end:]
# enrich public GET status
needle = """            homeDefault: true,
          });
          return;
        }
        if (segments.length === 2 && second === 'audio') {
          try { ensureHermesLiveHomeDefault('audio-sse'); } catch { /* ignore */ }"""
repl = """            homeDefault: true,
            live: Boolean(g.live ?? (g.setupDone && g.active)),
            phase: g.phase || '',
          });
          return;
        }
        if (segments.length === 2 && second === 'audio') {
          try { ensureHermesLiveHomeDefault('audio-sse'); } catch { /* ignore */ }"""
if needle in text2:
    text2 = text2.replace(needle, repl, 1)
    print("PATCHED_STATUS_FIELDS")
else:
    print("STATUS_FIELDS_SKIP")
p.write_text(text2)
print("PATCHED_ENSURE")
# sanity
assert "ensureLive" in p.read_text()
assert "isLive" in p.read_text()
print("OK", p.stat().st_size)
