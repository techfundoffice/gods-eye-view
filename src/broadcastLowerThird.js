/** Broadcast lower-third for the globe's Fox Weather-style south-band desk. */
const CODE_LABELS = { 0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog', 51: 'Drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 61: 'Rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy showers', 95: 'Thunderstorms', 96: 'Thunderstorms', 99: 'Severe storms' };

function text(value, fallback = '') { return String(value ?? fallback).replace(/\s+/g, ' ').trim(); }
function finite(value) { const n = Number(value); return Number.isFinite(n); }

export function initBroadcastLowerThird({ documentRef = globalThis.document, fetchImpl = globalThis.fetch, getAutoPilot = () => globalThis.__gevAutoPilot, intervalMs = 15_000 } = {}) {
  const root = documentRef?.getElementById?.('broadcast-lower-third');
  if (!root) return { refresh: async () => {}, stop: () => {}, applyPlace: async () => {}, isBannerEnabled: () => false, setBannerEnabled: () => {} };
  const cityEl = root.querySelector('[data-broadcast-city]');
  const headlineEl = root.querySelector('[data-broadcast-headline]');
  const tempEl = root.querySelector('[data-broadcast-temp]');
  const labelEl = root.querySelector('[data-broadcast-label]');
  const windEl = root.querySelector('[data-broadcast-wind]');
  const tickerEl = root.querySelector('[data-broadcast-ticker]');
  const stateEl = root.querySelector('[data-broadcast-state]');
  const brandImg = root.querySelector('.broadcast-brand-crop img, #broadcast-brand-thumb');
  let stopped = false;
  let timer = null;
  let flagTimer = null;
  let lastKey = '';
  /** Banner visibility from server desk state (default OFF). */
  let bannerEnabled = false;
  /** @type {{ city: string, headline?: string, imageUrl?: string } | null} */
  let screenshotOverride = null;
  const coordsCache = new Map();
  const weatherCache = new Map();

  function applyBannerVisibility(enabled) {
    bannerEnabled = enabled === true;
    root.classList.toggle('is-lower-third-off', !bannerEnabled);
    if (bannerEnabled) {
      root.removeAttribute('hidden');
    } else {
      root.setAttribute('hidden', '');
      try {
        documentRef.documentElement?.style?.setProperty('--broadcast-lower-third-height', '0px');
      } catch { /* ignore */ }
    }
    try { globalThis.__gevLowerThirdBannerEnabled = bannerEnabled; } catch { /* ignore */ }
  }

  // Default OFF immediately (hide without deleting HTML/JS).
  applyBannerVisibility(false);

  async function syncBannerFlag() {
    if (stopped || !fetchImpl) return;
    try {
      const response = await fetchImpl('/api/admin/ccai-watcher', {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      applyBannerVisibility(data?.lowerThirdBannerEnabled === true);
    } catch { /* keep current */ }
    if (!stopped) flagTimer = setTimeout(() => void syncBannerFlag(), 8_000);
  }

  function currentStop() {
    if (screenshotOverride?.city) {
      return {
        state: { running: true },
        city: text(screenshotOverride.city, 'Weather desk'),
        cityId: text(screenshotOverride.city),
        headline: text(screenshotOverride.headline),
        imageUrl: text(screenshotOverride.imageUrl),
        fromScreenshot: true,
      };
    }
    const state = getAutoPilot?.()?.getState?.() || {};
    const log = Array.isArray(state.visitLog) ? state.visitLog : [];
    const row = state.currentStop || log.at(-1) || {};
    return { state, city: text(row.label || row.city, 'World weather desk'), cityId: text(row.id || row.cityId), fromScreenshot: false };
  }

  function render(stop, weather = null) {
    const city = stop.city || 'World weather desk';
    if (cityEl) cityEl.textContent = city.toUpperCase();
    if (stateEl) stateEl.textContent = (stop.state?.running || stop.fromScreenshot) ? 'LIVE' : 'STANDBY';
    if (brandImg && stop.imageUrl) {
      brandImg.src = stop.imageUrl;
      brandImg.alt = stop.headline || city || 'Weather screenshot';
    }
    if (headlineEl) {
      headlineEl.textContent = stop.headline
        || weather?.line
        || `Live weather desk · ${city}`;
    }
    if (tempEl) tempEl.textContent = weather && finite(weather.temperature) ? `${Math.round(weather.temperature)}°` : '--°';
    if (labelEl) labelEl.textContent = weather?.label || 'Awaiting forecast';
    if (windEl) windEl.textContent = weather && finite(weather.wind) ? `${Math.round(weather.wind)} km/h` : '-- km/h';
    if (tickerEl) {
      const slots = (weather?.forecast || []).map((item) => `${item.day} ${item.high}° ${item.label}`).join('  ·  ');
      tickerEl.textContent = `${new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).format(new Date())} PT  ·  ${city}  ·  ${slots || stop.headline || 'Forecast updating'}`;
    }
  }

  async function weatherFor(stop) {
    if (!fetchImpl || !stop.city || stop.city === 'World weather desk') return null;
    let coords = coordsCache.get(stop.city);
    if (!coords) {
      const geo = await fetchImpl(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(stop.city)}&count=1&language=en&format=json`, { headers: { Accept: 'application/json' } });
      const row = (await geo.json().catch(() => ({})))?.results?.[0];
      if (!row || !finite(row.latitude) || !finite(row.longitude)) return null;
      coords = { latitude: Number(row.latitude), longitude: Number(row.longitude) };
      coordsCache.set(stop.city, coords);
    }
    const key = `${coords.latitude},${coords.longitude}`;
    const cached = weatherCache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.latitude}&longitude=${coords.longitude}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,weather_code&forecast_days=3&timezone=auto`;
    const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    const data = await response.json().catch(() => ({}));
    const current = data.current || {};
    const label = CODE_LABELS[Number(current.weather_code)] || 'Mixed conditions';
    const value = {
      temperature: Number(current.temperature_2m),
      wind: Number(current.wind_speed_10m),
      label,
      line: `${stop.city} · ${label.toLowerCase()} · ${finite(current.temperature_2m) ? `${Math.round(current.temperature_2m)}°C` : 'temperature updating'}`,
      forecast: (data.daily?.time || []).slice(0, 3).map((day, i) => ({ day: new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'short' }), high: Math.round(Number(data.daily?.temperature_2m_max?.[i])), label: CODE_LABELS[Number(data.daily?.weather_code?.[i])] || 'Mixed' })),
    };
    weatherCache.set(key, { at: Date.now(), value });
    return value;
  }

  async function refresh() {
    if (stopped) return;
    const stop = currentStop();
    const key = `${stop.city}:${stop.state?.running ? 'live' : 'standby'}:${stop.imageUrl || ''}:${stop.headline || ''}`;
    if (key !== lastKey) { lastKey = key; render(stop); }
    try { render(stop, await weatherFor(stop)); } catch { render(stop); }
    if (!stopped) timer = setTimeout(() => void refresh(), intervalMs);
  }

  async function applyPlace({ city, headline, imageUrl } = {}) {
    const nextCity = text(city);
    if (!nextCity) return;
    screenshotOverride = {
      city: nextCity,
      headline: text(headline) || undefined,
      imageUrl: text(imageUrl) || undefined,
    };
    lastKey = '';
    const stop = currentStop();
    render(stop);
    try { render(stop, await weatherFor(stop)); } catch { /* ignore */ }
  }

  function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    if (flagTimer) clearTimeout(flagTimer);
    flagTimer = null;
  }
  const api = {
    refresh,
    stop,
    applyPlace,
    isBannerEnabled: () => bannerEnabled,
    setBannerEnabled: applyBannerVisibility,
  };
  try { globalThis.__gevBroadcastLowerThird = api; } catch { /* ignore */ }
  void refresh();
  void syncBannerFlag();
  return api;
}
