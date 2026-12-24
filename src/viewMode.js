/**
 * View mode: pure Gods Eye View globe vs Weather Channel.
 * Toggles weather chrome only. Does not touch the Cesium viewer.
 *
 * @module viewMode
 */

export const VIEW_MODES = Object.freeze(["globe", "weather", "hottest"]);
const STORAGE_KEY = "gev:view-mode";

function isMode(value) {
  return VIEW_MODES.includes(value);
}

const PATH_MODES = Object.freeze({
  "/globe": "globe",
  "/gods-eye": "globe",
  "/weather": "weather",
  "/live": "hottest",
  "/1": "hottest",
});

const MODE_PATHS = Object.freeze({
  globe: "/globe",
  weather: "/weather",
  hottest: "/live",
});

function modeFromLocation() {
  try {
    const params = new URLSearchParams(globalThis.location?.search || "");
    const forced = params.get("mode") || params.get("view");
    if (isMode(forced)) return forced;
    const path = String(globalThis.location?.pathname || "/").replace(/\/+$/, "") || "/";
    if (PATH_MODES[path]) return PATH_MODES[path];
  } catch { /* ignore */ }
  return "hottest";
}

function readStored(storage) {
  void storage;
  return modeFromLocation();
}

/**
 * @param {{ document?: Document, storage?: Storage }} [options]
 */
export function createViewMode({ document: doc = globalThis.document, storage = globalThis.sessionStorage } = {}) {
  let mode = readStored(storage);

  function apply() {
    const root = doc?.documentElement;
    if (root) root.dataset.viewMode = mode;

    const lower = doc?.getElementById?.("broadcast-lower-third");
    if (lower) {
      const show = mode === "weather";
      lower.classList.toggle("is-lower-third-off", !show);
      if (show) lower.removeAttribute("hidden");
      else lower.setAttribute("hidden", "");
    }

    const desk = doc?.getElementById?.("ccai-weather-desk-panel");
    if (desk) {
      desk.hidden = mode !== "weather";
      desk.classList.toggle("is-view-mode-hidden", mode !== "weather");
    }

    try {
      const radar = globalThis.__gevRainViewer;
      if (radar && typeof radar.setVisible === "function") {
        radar.setVisible(mode === "weather");
      } else if (radar && typeof radar.setEnabled === "function") {
        radar.setEnabled(mode === "weather");
      }
    } catch { /* radar is optional */ }
  }

  function setMode(next) {
    if (!isMode(next) || next === mode) return mode;
    mode = next;
    try { storage?.setItem?.(STORAGE_KEY, mode); } catch { /* ignore */ }
    apply();
    try {
      doc?.dispatchEvent?.(new CustomEvent("gev:view-mode", { detail: { mode } }));
    } catch { /* ignore */ }
    return mode;
  }

  function getMode() {
    return mode;
  }

  apply();
  return { setMode, getMode, apply };
}

export function initViewMode(options) {
  const controller = createViewMode(options);
  try { globalThis.__gevViewMode = controller; } catch { /* ignore */ }
  return controller;
}

/**
 * Wire the left-nav Remote buttons to the view mode controller.
 * @param {{ document?: Document, controller?: { setMode: Function, getMode: Function } }} [options]
 */
export function initRemoteButtons({ document: doc = globalThis.document, controller = globalThis.__gevViewMode } = {}) {
  const buttons = [...(doc?.querySelectorAll?.("[data-view-mode]") || [])];
  if (!buttons.length || !controller) return null;

  function paint() {
    const current = controller.getMode();
    for (const btn of buttons) {
      const active = btn.dataset.viewMode === current;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-active", active);
    }
  }

  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.viewMode;
      controller.setMode(next);
      const path = MODE_PATHS[next];
      try {
        if (path && globalThis.location?.pathname !== path) {
          globalThis.history?.pushState?.({ mode: next }, "", path);
        }
      } catch { /* ignore */ }
      paint();
    });
  }

  doc?.addEventListener?.("gev:view-mode", paint);
  globalThis.addEventListener?.("popstate", () => {
    controller.setMode(modeFromLocation());
    paint();
  });
  paint();
  return { paint };
}
