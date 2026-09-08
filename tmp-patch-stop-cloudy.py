from pathlib import Path
p = Path('src/hermesBoxChat.js')
text = p.read_text()
old = """  const stopCloudyAll = (reason = 'stop-button') => {
    try { hermesLiveHome?.stop?.(); } catch { /* ignore */ }
    try { void windowRef?.fetch?.('/api/admin/hermes-live-broadcast/stop', { method: 'POST', headers: { 'X-GEV-Admin': '1', 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}); } catch { /* ignore */ }

    try { void Promise.resolve(windowRef?.__gevHermesLiveBroadcast?.stop?.()).catch(() => {}); } catch { /* ignore */ }
    try { storage?.setItem?.('gev:cloudy-stopped', '1'); } catch { /* ignore */ }"""
new = """  const stopCloudyAll = (reason = 'stop-button') => {
    try { hermesLiveHome?.stop?.(); } catch { /* ignore */ }
    // Homepage default-on: Stop Cloudy mutes THIS browser only.
    // Do NOT POST /hermes-live-broadcast/stop — that set lastAction=stop and left
    // every visitor silent until ADMIN START / Vite restart (1011 dead-session class of bug).
    // ADMIN pane still has its own STOP for the shared Gemini session.

    try { void Promise.resolve(windowRef?.__gevHermesLiveBroadcast?.stop?.()).catch(() => {}); } catch { /* ignore */ }
    try { storage?.setItem?.('gev:cloudy-stopped', '1'); } catch { /* ignore */ }"""
if old not in text:
    raise SystemExit('stopCloudyAll block not found')
p.write_text(text.replace(old, new, 1))
print('PATCHED_STOP_CLOUDY')

# Also: on kick, if status shows !live, try harder — start() already opens SSE which calls ensure.
# Strengthen unlock: clear cloudy-stopped when Tap chip path fires via custom event.
# Make kick clear operator-looking inactive by always opening SSE (already does).

# Ensure boot path in hermesBoxChat clears stale cloudy-stopped after long silence? No - respect user mute.

print('OK')
