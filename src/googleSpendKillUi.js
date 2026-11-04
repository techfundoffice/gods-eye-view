/** Left-column kill switch: stops Google charges, keeps API keys on server. */
export function createGoogleSpendKillUi({ windowRef = globalThis, documentRef = globalThis.document, fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  const state = { killed: true, at: '', busy: false };

  async function refresh() {
    try {
      const r = await fetchImpl('/api/google-spend-kill', { headers: { Accept: 'application/json' } });
      const j = await r.json();
      state.killed = Boolean(j.killed);
      state.at = j.at || '';
      applyClientGate();
      paint();
      return j;
    } catch (e) {
      paint();
      return { error: String(e?.message || e) };
    }
  }

  function applyClientGate() {
    try {
      windowRef.__GEV_GOOGLE_SPEND_KILL__ = state.killed;
      if (state.killed) {
        windowRef.__GOOGLE_MAPS_API_KEY__ = '';
        if (windowRef.__godsEyeView) windowRef.__godsEyeView.googleSpendKilled = true;
        // Stop Hermes Live / Gemini if running
        try { windowRef.__godsEyeView?.hermesLive?.stop?.(); } catch {}
        try { documentRef.getElementById('left-hermes-live-stop')?.click?.(); } catch {}
      } else if (windowRef.__godsEyeView) {
        windowRef.__godsEyeView.googleSpendKilled = false;
      }
      documentRef.dispatchEvent(new CustomEvent('gev-google-spend-kill', { detail: { ...state } }));
    } catch {}
  }

  async function setKilled(killed) {
    if (state.busy) return state;
    state.busy = true;
    paint();
    try {
      const r = await fetchImpl('/api/google-spend-kill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ killed: Boolean(killed) }),
      });
      const j = await r.json();
      state.killed = Boolean(j.killed);
      state.at = j.at || '';
      applyClientGate();
      return j;
    } finally {
      state.busy = false;
      paint();
    }
  }

  function paint() {
    const btn = documentRef.getElementById('gev-google-spend-kill-btn');
    const status = documentRef.getElementById('gev-google-spend-kill-status');
    if (!btn) return;
    btn.dataset.state = state.killed ? 'killed' : 'live';
    btn.setAttribute('aria-pressed', state.killed ? 'true' : 'false');
    btn.disabled = state.busy;
    btn.textContent = state.killed ? 'CHARGES KILLED · TAP TO RESUME' : 'KILL ALL GOOGLE CHARGES';
    if (status) {
      status.textContent = state.killed
        ? `OFF · Places/Geocode/Street View/Tiles/Gemini blocked${state.at ? ' · since ' + state.at : ''}`
        : 'ON · Google APIs can bill';
    }
  }

  function mount() {
    let host = documentRef.getElementById('gev-google-spend-kill');
    if (!host) {
      host = documentRef.createElement('section');
      host.id = 'gev-google-spend-kill';
      host.className = 'gev-google-spend-kill';
      host.setAttribute('aria-label', 'Google charge kill switch');
      host.innerHTML = `
        <div class="gev-google-spend-kill-heading">GOOGLE BILLING</div>
        <button id="gev-google-spend-kill-btn" class="gev-google-spend-kill-btn" type="button" aria-pressed="true">KILL ALL GOOGLE CHARGES</button>
        <div id="gev-google-spend-kill-status" class="gev-google-spend-kill-status">Loading…</div>
      `;
      const leftYt = documentRef.getElementById('left-yt-chrome');
      const leftNav = leftYt?.parentElement;
      if (leftYt && leftNav) leftNav.insertBefore(host, leftYt);
      else {
        const dataPanel = documentRef.getElementById('data-panel');
        if (dataPanel?.parentElement) dataPanel.parentElement.insertBefore(host, dataPanel);
        else documentRef.body.prepend(host);
      }
    }
    const btn = documentRef.getElementById('gev-google-spend-kill-btn');
    btn?.addEventListener('click', () => { void setKilled(!state.killed); });
    void refresh();
    return { refresh, setKilled, getState: () => ({ ...state }) };
  }

  return { mount, refresh, setKilled, getState: () => ({ ...state }) };
}
