/**
 * #1 Live player with risk-reduction rules:
 * - Prefer sources marked reuseAllowed (CC / public domain / explicit permission)
 * - Force source into a small window
 * - Mute original audio
 * - Cut / switch every 12 seconds
 * @module topLivePlayer
 */

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const REFRESH_MS = 5 * 60 * 1000;
const CLIP_MS = 12 * 1000;

function validId(value) {
  const id = String(value || "").trim();
  return VIDEO_ID.test(id) ? id : "";
}

function embedUrl(id) {
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&playsinline=1&rel=0&modestbranding=1`;
}

function ago(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "just now";
  if (mins === 1) return "1 min ago";
  return `${mins} min ago`;
}

export function initTopLivePlayer({ document: doc = globalThis.document } = {}) {
  const root = doc.getElementById("top-live-player");
  if (!root) return null;
  const frame = root.querySelector("iframe");
  const titleEl = root.querySelector("[data-top-live-title]");
  const channelEl = root.querySelector("[data-top-live-channel]");
  const updatedEl = root.querySelector("[data-top-live-updated]");
  const catsEl = root.querySelector("[data-top-live-cats]");
  const refreshBtn = root.querySelector("[data-top-live-refresh]");
  let currentId = "";
  let timer = 0;
  let clipTimer = 0;
  let lastData = null;
  let playList = [];
  let playIndex = 0;

  function show(on) {
    root.hidden = !on;
    root.classList.toggle("is-off", !on);
    if (on) {
      load();
      if (!timer) timer = setInterval(load, REFRESH_MS);
      if (!clipTimer) clipTimer = setInterval(nextClip, CLIP_MS);
    } else {
      if (timer) { clearInterval(timer); timer = 0; }
      if (clipTimer) { clearInterval(clipTimer); clipTimer = 0; }
    }
  }

  function play(item) {
    const id = validId(item?.videoId);
    if (!id) return;
    if (titleEl) titleEl.textContent = item.title || "Top live";
    if (channelEl) channelEl.textContent = (item.channelTitle || "") + (item.reuseAllowed ? " · reuse ok" : "");
    if (id !== currentId && frame) {
      currentId = id;
      frame.src = embedUrl(id);
    }
    catsEl?.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.videoId === id);
    });
  }

  function buildPlayList(data) {
    const all = [];
    if (data.videoId) all.push({ videoId: data.videoId, title: data.title, channelTitle: data.channelTitle, reuseAllowed: !!data.reuseAllowed });
    for (const cat of data.categories || []) {
      if (validId(cat.videoId)) all.push({ ...cat, reuseAllowed: !!cat.reuseAllowed });
    }
    // Prefer reuse-allowed first
    const preferred = all.filter((x) => x.reuseAllowed);
    const rest = all.filter((x) => !x.reuseAllowed);
    return preferred.length ? preferred.concat(rest) : all;
  }

  function nextClip() {
    if (!playList.length) return;
    playIndex = (playIndex + 1) % playList.length;
    play(playList[playIndex]);
  }

  function renderCats(categories = []) {
    if (!catsEl) return;
    catsEl.innerHTML = "";
    for (const cat of categories) {
      const id = validId(cat.videoId);
      if (!id) continue;
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.dataset.videoId = id;
      const tag = cat.reuseAllowed ? " [reuse ok]" : "";
      btn.innerHTML = `<b>${cat.name || "Category"}${tag}</b><span>${cat.title || ""}</span><small>${cat.channelTitle || ""}</small>`;
      btn.addEventListener("click", () => {
        const idx = playList.findIndex((x) => x.videoId === id);
        if (idx >= 0) playIndex = idx;
        play(cat);
      });
      catsEl.appendChild(btn);
    }
  }

  async function load() {
    try {
      const res = await fetch("/top-live.json?t=" + Date.now(), { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("top-live fetch failed");
      const data = await res.json();
      lastData = data;
      if (updatedEl) updatedEl.textContent = ago(data.updatedAt);
      playList = buildPlayList(data);
      playIndex = 0;
      renderCats(data.categories || []);
      if (playList.length) play(playList[0]);
    } catch (err) {
      if (titleEl) titleEl.textContent = "Could not load top live";
      console.warn("[top-live]", err);
    }
  }

  function onMode(event) {
    const mode = event?.detail?.mode || doc.documentElement?.dataset?.viewMode;
    show(mode === "hottest");
  }

  doc.addEventListener("gev:view-mode", onMode);
  refreshBtn?.addEventListener("click", load);
  onMode({ detail: { mode: doc.documentElement?.dataset?.viewMode || "globe" } });
  return { load, show, play, nextClip };
}
