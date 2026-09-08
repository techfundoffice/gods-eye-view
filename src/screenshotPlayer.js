/**
 * Home-page still-image slideshow, styled like the existing video players.
 *
 * @module screenshotPlayer
 */

export const SCREENSHOT_PLAYER_ROOT_ID = 'gev-screenshot-player';
export const SCREENSHOT_PLAYER_API = '/api/screenshot-player';
export const SCREENSHOT_PLAYER_DEFAULT_SIZE = 'sm';
export const SCREENSHOT_PLAYER_STORAGE_KEY = 'gev:screenshot-player:v1';
export const SCREENSHOT_PLAYER_UPDATED_EVENT = 'gev:screenshot-player-updated';
export const SCREENSHOT_PLAYER_REFRESH_MS = 2_000;
export const SCREENSHOT_PLAYER_FLOAT_SIZES = Object.freeze(['sm', 'md', 'lg']);
export const SCREENSHOT_PLAYER_SIZES = Object.freeze([...SCREENSHOT_PLAYER_FLOAT_SIZES, 'fs']);

export function normalizeScreenshotSize(value) {
  const size = String(value ?? '').trim().toLowerCase();
  return SCREENSHOT_PLAYER_SIZES.includes(size) ? size : SCREENSHOT_PLAYER_DEFAULT_SIZE;
}

let mountedController = null;

export function readScreenshotSize(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(SCREENSHOT_PLAYER_STORAGE_KEY) || '{}');
    if (!raw?.size) return SCREENSHOT_PLAYER_DEFAULT_SIZE;
    const size = normalizeScreenshotSize(raw?.size);
    return SCREENSHOT_PLAYER_FLOAT_SIZES.includes(size) ? size : SCREENSHOT_PLAYER_DEFAULT_SIZE;
  } catch {
    return SCREENSHOT_PLAYER_DEFAULT_SIZE;
  }
}

export function readScreenshotMinimized(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(SCREENSHOT_PLAYER_STORAGE_KEY) || '{}');
    return raw?.minimized === true;
  } catch {
    return false;
  }
}

function readStoredPreferences(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(SCREENSHOT_PLAYER_STORAGE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function writeScreenshotSize(size, storage = globalThis.localStorage) {
  if (!SCREENSHOT_PLAYER_FLOAT_SIZES.includes(size)) return;
  try {
    storage?.setItem(SCREENSHOT_PLAYER_STORAGE_KEY, JSON.stringify({
      ...readStoredPreferences(storage),
      size,
    }));
  } catch {
    // Storage can be blocked; sizing still works for the current page.
  }
}

export function writeScreenshotMinimized(minimized, storage = globalThis.localStorage) {
  try {
    storage?.setItem(SCREENSHOT_PLAYER_STORAGE_KEY, JSON.stringify({
      ...readStoredPreferences(storage),
      minimized: minimized === true,
    }));
  } catch {
    // Storage can be blocked; minimizing still works for the current page.
  }
}


export function placeFromScreenshotTitle(title) {
  const raw = String(title || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const parts = raw.split(/\s*[·|]\s*/).map((p) => p.trim()).filter(Boolean);
  // Prefer trailing region/city ("… · Southeast", "… · Carolinas storm watch")
  let candidate = parts.length >= 2 ? parts[parts.length - 1] : raw;
  candidate = candidate
    .replace(/^CCAI\s+Weather\b/i, '')
    .replace(/\b(live radar|forecast highs|severe storm threat|hermes.*?|holiday sunday briefing|storm watch)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // "Carolinas storm watch" → Carolinas; keep Southeast as-is
  candidate = candidate.replace(/\bstorm watch\b/i, '').trim();
  if (/southeast/i.test(raw) && !candidate) candidate = 'Southeast United States';
  if (/^southeast$/i.test(candidate)) candidate = 'Southeast United States';
  if (/^carolinas$/i.test(candidate)) candidate = 'Carolinas';
  return candidate.slice(0, 80);
}

export function headlineFromScreenshotTitle(title) {
  const raw = String(title || '').replace(/\s+/g, ' ').trim();
  if (!raw) return 'Weather desk';
  return raw.replace(/^CCAI\s+Weather\s*[·|]\s*/i, '').trim() || raw;
}

export function orderedScreenshotQueue(playlist, currentIndex) {
  if (!Array.isArray(playlist) || playlist.length < 2 || currentIndex < 0) return [];
  const queue = [];
  for (let offset = 1; offset < playlist.length; offset += 1) {
    queue.push(playlist[(currentIndex + offset) % playlist.length]);
  }
  return queue;
}

export function initScreenshotPlayer(doc = globalThis.document) {
  const root = doc?.getElementById?.(SCREENSHOT_PLAYER_ROOT_ID);
  if (!root) return null;
  const mount = doc.getElementById(`${SCREENSHOT_PLAYER_ROOT_ID}-mount`);
  if (!mount) return null;

  mountedController?.stop();

  const statusEl = doc.getElementById(`${SCREENSHOT_PLAYER_ROOT_ID}-status`);
  const nowEl = doc.getElementById(`${SCREENSHOT_PLAYER_ROOT_ID}-now`);
  const queueEl = doc.getElementById(`${SCREENSHOT_PLAYER_ROOT_ID}-queue`);
  const tickerRoot = doc.getElementById(`${SCREENSHOT_PLAYER_ROOT_ID}-ticker`);
  const tickerTexts = tickerRoot
    ? [...tickerRoot.querySelectorAll('.gev-screenshot-player-ticker-text')]
    : [];

  const sizeButtons = [...root.querySelectorAll('[data-home-video-size]')];
  const minimizeButton = root.querySelector('[data-home-video-minimize]');
  const weatherDesk = doc.getElementById('broadcast-lower-third');
  const win = doc.defaultView || globalThis;
  let size = readScreenshotSize(win.localStorage);
  let previousFloatSize = size;
  let minimized = readScreenshotMinimized(win.localStorage);
  let playlist = [];
  let currentIndex = -1;
  let currentId = '';
  let secondsPerImage = 8;
  let slideTimer = 0;
  let refreshTimer = 0;
  let activeLayer = 0;
  let loadSequence = 0;
  let refreshing = false;
  let stopped = false;
  let weatherDeskObserver = null;

  const layers = [0, 1].map((index) => {
    const image = doc.createElement('img');
    image.className = `gev-screenshot-player-image${index === 0 ? ' is-active' : ''}`;
    image.alt = '';
    return image;
  });
  mount.replaceChildren(...layers);

  const playlistTickerLine = () => {
    if (!playlist.length) return '';
    const titles = playlist.map((item) => String(item?.title || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    return titles.join('   ·   ');
  };

  const syncTicker = () => {
    if (!tickerTexts.length) return;
    // Horizontal tape: current weather slide titles only (no resolution / looping chrome).
    const line = playlistTickerLine()
      || 'CLOUD COMPUTER AI · WEATHER DESK · Forecast updating';
    for (const node of tickerTexts) node.textContent = line;
  };

  const syncWeatherDeskFromSlide = () => {
    if (!weatherDesk) return;
    const item = playlist[currentIndex];
    const brandImg = weatherDesk.querySelector('.broadcast-brand-crop img, #broadcast-brand-thumb');
    const cityEl = weatherDesk.querySelector('[data-broadcast-city]');
    const headlineEl = weatherDesk.querySelector('[data-broadcast-headline]');
    const stateEl = weatherDesk.querySelector('[data-broadcast-state]');
    const tickerEl = weatherDesk.querySelector('[data-broadcast-ticker]');
    if (!item) {
      if (stateEl) stateEl.textContent = 'STANDBY';
      return;
    }
    const place = placeFromScreenshotTitle(item.title) || 'Weather desk';
    const headline = headlineFromScreenshotTitle(item.title);
    if (brandImg && item.url) {
      brandImg.src = item.url;
      brandImg.alt = item.title || 'Weather screenshot';
    }
    if (cityEl) cityEl.textContent = place.toUpperCase();
    if (headlineEl) headlineEl.textContent = headline;
    if (stateEl) stateEl.textContent = 'LIVE';
    if (tickerEl) {
      const clock = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).format(new Date());
      tickerEl.textContent = `${clock} PT · ${place} · ${headline}`;
    }
    // Ask the lower-third controller (if present) to refresh Open-Meteo for this place.
    try {
      win.__gevBroadcastLowerThird?.applyPlace?.({ city: place, headline, imageUrl: item.url });
    } catch { /* optional */ }
  };

  const setStatus = (text, tone = '') => {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.dataset.tone = tone;
    syncTicker();
  };

  const publishWeatherDeskHeight = () => {
    const height = Math.ceil(weatherDesk?.getBoundingClientRect?.().height || 0);
    if (height > 0) {
      doc.documentElement.style.setProperty('--broadcast-lower-third-height', `${height}px`);
    }
  };

  const renderSize = () => {
    root.dataset.size = size;
    if (root.parentElement?.id === `${SCREENSHOT_PLAYER_ROOT_ID}-anchor`) {
      root.parentElement.dataset.playerSize = size;
    }
    for (const button of sizeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.homeVideoSize === size));
    }
  };

  const renderMinimized = () => {
    root.dataset.minimized = String(minimized);
    if (!minimizeButton) return;
    minimizeButton.textContent = minimized ? '□' : '—';
    minimizeButton.setAttribute('aria-expanded', String(!minimized));
    minimizeButton.setAttribute('title', minimized ? 'Restore screenshot player' : 'Minimize screenshot player');
    minimizeButton.setAttribute('aria-label', minimized ? 'Restore screenshot player' : 'Minimize screenshot player');
  };

  const renderDetails = () => {
    const item = playlist[currentIndex];
    if (nowEl) {
      nowEl.textContent = item
        ? `NOW PLAYING · ${item.title} · ${currentIndex + 1}/${playlist.length}`
        : '';
    }
    // Playlist is a horizontal ticker, never a vertical scrolling list.
    if (queueEl) {
      queueEl.replaceChildren();
      queueEl.hidden = true;
    }
    if (!playlist.length) setStatus('');
    else setStatus('');
    syncTicker();
    syncWeatherDeskFromSlide();
  };

  const show = (index, { immediate = false } = {}) => {
    if (!playlist.length) {
      currentIndex = -1;
      currentId = '';
      loadSequence += 1;
      for (const layer of layers) {
        layer.onload = null;
        layer.removeAttribute('src');
        layer.classList.remove('is-active');
      }
      renderDetails();
      return;
    }

    currentIndex = ((index % playlist.length) + playlist.length) % playlist.length;
    const item = playlist[currentIndex];
    currentId = item.id;
    const nextLayer = immediate ? activeLayer : 1 - activeLayer;
    const image = layers[nextLayer];
    const sequence = ++loadSequence;
    image.onload = () => {
      if (sequence !== loadSequence || stopped) return;
      layers[activeLayer].classList.remove('is-active');
      image.classList.add('is-active');
      activeLayer = nextLayer;
    };
    image.alt = item.title;
    image.src = item.url;
    if (immediate) {
      image.classList.add('is-active');
      layers[1 - nextLayer].classList.remove('is-active');
    }
    renderDetails();
  };

  const scheduleSlides = () => {
    win.clearInterval(slideTimer);
    slideTimer = 0;
    if (playlist.length > 1) {
      slideTimer = win.setInterval(() => show(currentIndex + 1), secondsPerImage * 1000);
    }
  };

  const refresh = async () => {
    if (refreshing || stopped) return;
    refreshing = true;
    try {
      const response = await win.fetch(SCREENSHOT_PLAYER_API, {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`screenshot-player ${response.status}`);
      const payload = await response.json();
      if (stopped) return;
      const next = Array.isArray(payload?.playlist) ? payload.playlist : [];
      const oldPlaylist = playlist;
      const oldCurrentId = currentId;
      const oldIndex = currentIndex;
      const nextSeconds = Number(payload?.secondsPerImage) || 8;
      const changed = next.length !== oldPlaylist.length
        || next.some((item, index) => item.id !== oldPlaylist[index]?.id || item.title !== oldPlaylist[index]?.title);
      const appended = next.length > oldPlaylist.length
        && oldPlaylist.every((item, index) => item.id === next[index]?.id);
      const timingChanged = nextSeconds !== secondsPerImage;
      playlist = next;
      secondsPerImage = nextSeconds;

      if (!playlist.length) {
        show(-1);
      } else if (appended) {
        show(playlist.length - 1, { immediate: oldIndex < 0 });
      } else if (changed) {
        const preserved = playlist.findIndex((item) => item.id === oldCurrentId);
        if (preserved >= 0) {
          currentIndex = preserved;
          currentId = oldCurrentId;
          renderDetails();
        } else {
          show(Math.min(Math.max(oldIndex, 0), playlist.length - 1), { immediate: oldIndex < 0 });
        }
      } else if (currentIndex < 0) {
        show(playlist.length - 1, { immediate: true });
      } else {
        renderDetails();
      }

      if (changed || timingChanged) scheduleSlides();
    } catch {
      setStatus('SCREENSHOT PLAYLIST UNAVAILABLE', 'warn');
    } finally {
      refreshing = false;
    }
  };

  const setSize = async (next) => {
    const wanted = normalizeScreenshotSize(next);
    if (!SCREENSHOT_PLAYER_SIZES.includes(wanted)) return;
    if (wanted === 'fs') {
      if (typeof root.requestFullscreen !== 'function') {
        setStatus('This browser does not offer fullscreen here', 'warn');
        return;
      }
      previousFloatSize = SCREENSHOT_PLAYER_FLOAT_SIZES.includes(size) ? size : SCREENSHOT_PLAYER_DEFAULT_SIZE;
      try {
        await root.requestFullscreen();
        size = 'fs';
      } catch {
        setStatus('Fullscreen was refused by the browser', 'warn');
        return;
      }
    } else {
      if (doc.fullscreenElement === root) await doc.exitFullscreen?.().catch(() => {});
      size = wanted;
      writeScreenshotSize(size, win.localStorage);
    }
    renderSize();
  };

  const onClick = (event) => {
    const minimize = event.target.closest?.('[data-home-video-minimize]');
    if (minimize) {
      event.preventDefault();
      minimized = !minimized;
      writeScreenshotMinimized(minimized, win.localStorage);
      renderMinimized();
      return;
    }
    const sizeButton = event.target.closest?.('[data-home-video-size]');
    if (sizeButton) {
      event.preventDefault();
      void setSize(sizeButton.dataset.homeVideoSize);
    }
  };

  const onFullscreenChange = () => {
    if (doc.fullscreenElement === root || size !== 'fs') return;
    size = previousFloatSize;
    renderSize();
  };

  root.addEventListener('click', onClick);
  doc.addEventListener('fullscreenchange', onFullscreenChange);
  doc.addEventListener(SCREENSHOT_PLAYER_UPDATED_EVENT, refresh);
  publishWeatherDeskHeight();
  if (weatherDesk && typeof win.ResizeObserver === 'function') {
    weatherDeskObserver = new win.ResizeObserver(publishWeatherDeskHeight);
    weatherDeskObserver.observe(weatherDesk);
  }
  let weatherDeskMutations = null;
  if (weatherDesk && typeof win.MutationObserver === 'function') {
    weatherDeskMutations = new win.MutationObserver(() => syncTicker());
    weatherDeskMutations.observe(weatherDesk, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }
  syncTicker();
  renderSize();
  renderMinimized();
  renderDetails();
  void refresh();
  refreshTimer = win.setInterval(refresh, SCREENSHOT_PLAYER_REFRESH_MS);

  const api = {
    getCurrent: () => (playlist[currentIndex]
      ? {
          ...playlist[currentIndex],
          index: currentIndex,
          place: placeFromScreenshotTitle(playlist[currentIndex].title),
          headline: headlineFromScreenshotTitle(playlist[currentIndex].title),
        }
      : null),
    getPlaylist: () => playlist.map((item) => ({
      ...item,
      place: placeFromScreenshotTitle(item.title),
      headline: headlineFromScreenshotTitle(item.title),
    })),
    show,
  };
  try { win.__gevScreenshotPlayer = api; } catch { /* ignore */ }

  const controller = {
    ...api,
    refresh,
    stop() {
      if (stopped) return;
      stopped = true;
      win.clearInterval(slideTimer);
      win.clearInterval(refreshTimer);
      root.removeEventListener('click', onClick);
      doc.removeEventListener('fullscreenchange', onFullscreenChange);
      doc.removeEventListener(SCREENSHOT_PLAYER_UPDATED_EVENT, refresh);
      weatherDeskObserver?.disconnect();
      weatherDeskMutations?.disconnect();
      doc.documentElement.style.removeProperty('--broadcast-lower-third-height');
      for (const layer of layers) layer.onload = null;
      mount.replaceChildren();
      if (mountedController === controller) mountedController = null;
      try { if (win.__gevScreenshotPlayer === api) delete win.__gevScreenshotPlayer; } catch { /* ignore */ }
    },
  };
  mountedController = controller;
  return controller;
}