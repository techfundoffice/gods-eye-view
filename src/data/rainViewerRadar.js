/**
 * Free live weather radar via RainViewer public tiles (no API key).
 * Attribution: https://www.rainviewer.com/api.html
 *
 * Not a DataLayerManager entity layer — Cesium imagery overlay toggled by
 * set_layer_visibility(layerId: "rainviewer-radar") and auto-pilot.
 */
import * as Cesium from 'cesium';
import { governorRequestRender } from '../renderGovernor.js';

export const RAINVIEWER_LAYER_ID = 'rainviewer-radar';

const MAPS_URL = 'https://api.rainviewer.com/public/weather-maps.json';
const REFRESH_MS = 10 * 60 * 1000;
const TILE_SIZE = 256;
/** Color scheme 2, smooth 1, snow 1 — RainViewer tile path suffix. */
const TILE_OPTS = '2/1_1';

function pickLatestRadarPath(maps) {
  const past = maps?.radar?.past;
  if (!Array.isArray(past) || !past.length) return null;
  const last = past[past.length - 1];
  if (last?.path) return String(last.path);
  if (last?.time != null) return `/v2/radar/${last.time}`;
  return null;
}

function tileUrlForPath(path) {
  const p = String(path || '').replace(/\/$/, '');
  return `https://tilecache.rainviewer.com${p}/${TILE_SIZE}/{z}/{x}/{y}/${TILE_OPTS}.png`;
}

/**
 * @param {{ viewer: import('cesium').Viewer }} opts
 */
export function createRainViewerRadar({ viewer } = {}) {
  if (!viewer?.imageryLayers) {
    throw new Error('createRainViewerRadar requires a Cesium viewer');
  }

  let enabled = false;
  let imageryLayer = null;
  let currentPath = null;
  let refreshTimer = null;
  let credit = null;

  const removeLayer = () => {
    if (imageryLayer) {
      try {
        viewer.imageryLayers.remove(imageryLayer, true);
      } catch { /* ignore */ }
      imageryLayer = null;
    }
    currentPath = null;
  };

  const ensureCredit = () => {
    if (credit || !viewer.creditDisplay?.addDefaultCredit) return;
    try {
      credit = new Cesium.Credit(
        '<a href="https://www.rainviewer.com/" target="_blank" rel="noopener">Radar © RainViewer.com</a>',
        true,
      );
      viewer.creditDisplay.addDefaultCredit(credit);
    } catch { /* ignore */ }
  };

  const applyPath = (path) => {
    if (!path || path === currentPath) return;
    const url = tileUrlForPath(path);
    const provider = new Cesium.UrlTemplateImageryProvider({
      url,
      maximumLevel: 12,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      credit: 'Radar © RainViewer.com',
    });
    removeLayer();
    imageryLayer = viewer.imageryLayers.addImageryProvider(provider);
    if (imageryLayer) {
      imageryLayer.alpha = 0.72;
      imageryLayer.show = true;
    }
    currentPath = path;
    ensureCredit();
    try { governorRequestRender(); } catch { /* ignore */ }
  };

  const refresh = async () => {
    if (!enabled) return;
    try {
      const res = await fetch(MAPS_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error(`RainViewer maps HTTP ${res.status}`);
      const maps = await res.json();
      const path = pickLatestRadarPath(maps);
      if (!path) throw new Error('RainViewer: no radar frames');
      applyPath(path);
      return { ok: true, path };
    } catch (error) {
      return { ok: false, error: error?.message || 'rainviewer-refresh-failed' };
    }
  };

  const startRefresh = () => {
    stopRefresh();
    refreshTimer = setInterval(() => {
      void refresh();
    }, REFRESH_MS);
  };

  const stopRefresh = () => {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  };

  const setEnabled = async (next) => {
    const want = Boolean(next);
    if (want === enabled && (want ? imageryLayer : !imageryLayer)) {
      return { ok: true, layerId: RAINVIEWER_LAYER_ID, enabled, already: true };
    }
    enabled = want;
    if (!want) {
      stopRefresh();
      removeLayer();
      try { governorRequestRender(); } catch { /* ignore */ }
      return { ok: true, layerId: RAINVIEWER_LAYER_ID, enabled: false, label: 'Weather radar' };
    }
    const result = await refresh();
    if (!result?.ok) {
      enabled = false;
      stopRefresh();
      removeLayer();
      return {
        ok: false,
        layerId: RAINVIEWER_LAYER_ID,
        enabled: false,
        error: result?.error || 'Could not enable weather radar',
      };
    }
    startRefresh();
    return {
      ok: true,
      layerId: RAINVIEWER_LAYER_ID,
      enabled: true,
      label: 'Weather radar',
      path: result.path,
    };
  };

  const api = {
    id: RAINVIEWER_LAYER_ID,
    label: 'Weather radar',
    isEnabled: () => enabled,
    setEnabled,
    refresh,
    destroy: () => {
      enabled = false;
      stopRefresh();
      removeLayer();
    },
  };

  try {
    if (globalThis.window) globalThis.window.__gevRainViewer = api;
  } catch { /* ignore */ }

  return api;
}
