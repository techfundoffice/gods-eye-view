import { resolvePublicSlashTool, PUBLIC_HELP_REPLY, PUBLIC_COMMAND_REGISTRY } from './youtubePublicCommandPolicy.js';
import { createHermesLiveHomePlayer } from './hermesLiveHomePlayer.js';
import { createAutoPilotDirector, parseAutoPilotIntent, parseWeatherCityRequest } from './autoPilotDirector.js';
import { cloudySlashMenuItems } from './cloudySlashMenu.js';
import { createCloudyHomeLogoController } from './cloudyHomeLogo.js';

/**
 * Hermes east-rail conversation box — Grok-Bot-style UX.
 * Sticky thread + composer, multi-turn session, parallel globe actions.
 *
 * @module hermesBoxChat
 */

export const HERMES_BOX_CHAT_ENDPOINT = '/api/hermes/box-chat';
export const HERMES_BOX_STORAGE_KEY = 'gev-hermes-box-thread-v1';
export const HERMES_BOX_TASKS_KEY = 'gev-hermes-box-tasks-v1';
export const HERMES_BOX_VOICE_MODE_KEY = 'gev-hermes-box-voice-mode-v1';

function text(value, max = 1500) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function stripAiTag(value) {
  return text(value).replace(/^\s*#AI\b[:\s-]*/i, '').trim();
}

function loadThread(storage) {
  try {
    const raw = storage?.getItem?.(HERMES_BOX_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.slice(-40) : [];
  } catch {
    return [];
  }
}

function saveThread(storage, rows) {
  try {
    storage?.setItem?.(HERMES_BOX_STORAGE_KEY, JSON.stringify((rows || []).slice(-40)));
  } catch { /* ignore */ }
}

function showStreetViewThumb(windowRef, result) {
  const dest = {
    latitude: Number(result?.latitude),
    longitude: Number(result?.longitude),
    label: result?.label || result?.query,
  };
  try {
    windowRef?.__godsEyeView?.styleManager?.showLocationStreetView?.(dest);
  } catch { /* ignore */ }
}

function resolveAutoPilotDirector(windowRef, injected) {
  if (injected) return injected;
  return windowRef?.__gevAutoPilot || null;
}

function applyAutoPilotIntent(intent, windowRef, injectedDirector, raw) {
  const director = resolveAutoPilotDirector(windowRef, injectedDirector);
  const source = String(raw || '').trim().startsWith('/') ? 'slash' : 'nl';
  if (!director) {
    return { ok: false, error: 'Auto-pilot director unavailable', command: '/auto-pilot', source };
  }
  if (intent === 'stop') {
    try { windowRef?.sessionStorage?.setItem?.('gev:auto-pilot', 'off'); } catch { /* ignore */ }
    try { windowRef?.sessionStorage?.setItem?.('gev:auto-pilot-user-stop', '1'); } catch { /* ignore */ }
    const result = director.stop() || {};
    return {
      ok: true,
      action: 'auto-pilot',
      autoPilot: 'stop',
      reply: result.reply || 'Auto-pilot off',
      source,
      command: '/auto-pilot',
    };
  }
  try { windowRef?.sessionStorage?.setItem?.('gev:auto-pilot', 'on'); } catch { /* ignore */ }
  try { windowRef?.sessionStorage?.removeItem?.('gev:auto-pilot-user-stop'); } catch { /* ignore */ }
  try { windowRef?.sessionStorage?.removeItem?.('gev:cloudy-stopped'); } catch { /* ignore */ }
  const result = director.start() || {};
  return {
    ok: true,
    action: 'auto-pilot',
    autoPilot: 'start',
    already: Boolean(result.already),
    reply: result.reply || 'Auto-pilot on. Drop a city — or I will pick the next one.',
    source,
    command: '/auto-pilot',
  };
}

/** Shared slash + best-effort natural language → GEV runner (humans + Hermes). */
export async function maybeRunGlobeAction(prompt, windowRef, injectedRunner = null, options = {}) {
  const runner = injectedRunner || windowRef?.__godsEyeView?.voiceCommands?.runner;
  const raw = String(prompt || '').trim();
  const director = options.director || null;
  const autoIntent = parseAutoPilotIntent(raw);
  if (autoIntent) {
    return applyAutoPilotIntent(autoIntent, windowRef, director, raw);
  }
  if (typeof runner !== 'function') return null;


  const slash = resolvePublicSlashTool(raw);
  if (slash.ok && slash.googleLibrary) { const library=windowRef?.__godsEyeView?.googleApiLibrary; if (!library?.handleCommand) return { ok:false, error:'Google API Library unavailable', command:slash.command }; return library.handleCommand(slash.command, slash.request); }

  if (slash.ok && slash.remoteControl) {
    const channel = slash.remoteControl;
    const vm = windowRef?.__gevViewMode;
    if (!vm || typeof vm.setMode !== 'function') {
      return { ok: false, error: 'Remote control unavailable', command: slash.command, source: 'slash' };
    }
    vm.setMode(channel);
    return {
      ok: true,
      reply: slash.reply || (channel === 'weather' ? 'Switched to Weather Channel' : 'Switched to Gods Eye View'),
      source: 'slash',
      command: slash.command,
      remoteControl: channel,
    };
  }

  if (slash.ok && slash.weather) {
    let query = String(slash.request || '').replace(/[.?!]+$/, '').trim();
    if (!query) {
      try {
        const cur = windowRef?.__gevScreenshotPlayer?.getCurrent?.();
        query = String(cur?.place || '').trim();
      } catch { /* ignore */ }
    }
    if (!query) {
      try {
        const res = await fetch('/api/screenshot-player', { headers: { Accept: 'application/json' } });
        const data = await res.json().catch(() => ({}));
        const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
        const title = String(items[0]?.title || '');
        const parts = title.split(/\s*[·|]\s*/).map((p) => p.trim()).filter(Boolean);
        let candidate = parts.length >= 2 ? parts[parts.length - 1] : title;
        candidate = candidate
          .replace(/^CCAI\s+Weather\b/i, '')
          .replace(/\b(live radar|forecast highs|severe storm threat|hermes.*?|holiday sunday briefing|storm watch)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (/^southeast$/i.test(candidate)) candidate = 'Southeast United States';
        if (/^carolinas$/i.test(candidate)) candidate = 'Carolinas';
        query = candidate;
      } catch { /* ignore */ }
    }
    if (!query) query = 'Southeast United States';
    try {
      const fly = await runner('fly_to_location', { query, viewMode: 'overview', waitForArrival: true });
      try {
        await runner('toggle_layer', { layerId: 'rainviewer-radar', enabled: true });
      } catch {
        try { await runner('toggle_layer', { id: 'rainviewer-radar', enabled: true }); } catch { /* optional */ }
      }
      return {
        ...(fly && typeof fly === 'object' ? fly : { ok: true }),
        reply: `Weather desk · ${query}`,
        source: 'slash',
        command: '/weather',
      };
    } catch (error) {
      return { ok: false, error: error?.message || 'weather desk fly failed', command: '/weather', source: 'slash' };
    }
  }

  if (slash.ok) {
    if (!slash.tool) {
      return { ok: true, action: 'help', reply: slash.reply || PUBLIC_HELP_REPLY, source: 'slash' };
    }
    try {
      const result = await runner(slash.tool.name, {
        ...slash.tool.arguments,
        ...(slash.tool.name === 'fly_to_location' ? { waitForArrival: true } : {}),
      });
      if (slash.streetView || slash.tool.arguments?.viewMode === 'close') {
        showStreetViewThumb(windowRef, result);
      }
      return {
        ...(result && typeof result === 'object' ? result : { ok: true }),
        reply: slash.reply,
        source: 'slash',
        command: slash.command,
      };
    } catch (error) {
      return { ok: false, error: error?.message || 'slash action failed', command: slash.command, source: 'slash' };
    }
  }

  // Soft NL fallback (non-slash)
  // 1. Whole globe / reset
  if (/\b(?:whole\s+globe|gods\s+eye\s+view|full\s+earth|zoom\s+out\s+all\s+the\s+way)\b/i.test(raw)) {
    try {
      return await runner('zoom_to_globe', {});
    } catch (error) {
      return { ok: false, error: error?.message || 'zoom to globe failed' };
    }
  }

  // 2. Navigation / Fly (e.g. "fly to Tokyo", "Flying to Tokyo, Japan now!")
  const nav = raw.match(
    /\b(?:navigate|fly|flying|heading|go|take\s+me|show|zoom|look)\s+(?:to\s+|me\s+to\s+|at\s+|over\s+)?(.+?)(?:[.!?]|$)/i,
  );
  if (nav?.[1] && !raw.startsWith('/')) {
    const candidate = text(nav[1], 160).trim();
    if (/^(?:out|in|globe|earth|world|the\s+globe|the\s+earth|the\s+world)$/i.test(candidate)) {
      if (/^(?:globe|earth|world|the\s+globe|the\s+earth|the\s+world)$/i.test(candidate)) {
        try {
          return await runner('zoom_to_globe', {});
        } catch (error) {
          return { ok: false, error: error?.message || 'zoom to globe failed' };
        }
      }
      try {
        const direction = /out/i.test(candidate) ? 'out' : 'in';
        return await runner('adjust_camera_zoom', { direction, amount: 'medium' });
      } catch (error) {
        return { ok: false, error: error?.message || 'zoom failed' };
      }
    }
    // Clean trailing conversational noise from assistant replies
    const targetQuery = candidate.replace(/\s+(?:now|here|today|right\s+now)$/i, '').trim();
    if (targetQuery) {
      try {
        return await runner('fly_to_location', { query: targetQuery, viewMode: 'overview', waitForArrival: true });
      } catch (error) {
        return { ok: false, error: error?.message || 'fly failed' };
      }
    }
  }

  // 3. Visual styles (e.g. "Switching globe HUD to thermal style", "switch to night vision")
  const styleMatch = raw.match(/\b(?:style|look|mode|theme)\s+(?:to\s+)?(normal|retro|surveillance|thermal|anime|noir|snow)\b/i)
    || raw.match(/\b(thermal|surveillance|night\s+vision|retro|noir|anime|snow)\s+(?:style|look|mode)\b/i)
    || raw.match(/\bto\s+(thermal|surveillance|night\s+vision|retro|noir|anime|snow)\s+style\b/i);
  if (styleMatch?.[1]) {
    let style = styleMatch[1].toLowerCase();
    if (style === 'night vision') style = 'surveillance';
    try {
      return await runner('set_visual_style', { style });
    } catch (error) {
      return { ok: false, error: error?.message || 'style failed' };
    }
  }

  // 4. Layers (e.g. "Flight tracking layer toggled OFF", "enable earthquakes")
  const layerToggle = raw.match(/\b(?:enable|show|turn\s+on|open|disable|hide|turn\s+off|close)\s+(earthquakes?|flights?|ships?|satellites?|traffic|cctv|weather|fires?|cables?|datacenters?|dams?)\b/i)
    || raw.match(/\b(earthquakes?|flights?|ships?|satellites?|traffic|cctv|weather|fires?|cables?|datacenters?|dams?)(?:[a-z\s]+)?\s+(?:layer\s+)?(?:toggled\s+|is\s+|turned\s+)?(on|off)\b/i);
  if (layerToggle?.[1] && !raw.startsWith('/')) {
    const isOff = /\b(?:disable|hide|turn\s+off|close|off)\b/i.test(layerToggle[0]);
    const token = String(layerToggle[1]).toLowerCase();
    const layerId = (
      /^earthquake/.test(token) ? 'earthquakes'
      : /^flight/.test(token) ? 'flights'
      : /^ship/.test(token) ? 'ais-live-vessels'
      : /^satellite/.test(token) ? 'satellites'
      : /^fire/.test(token) ? 'local-firms'
      : /^cable/.test(token) ? 'telegeography-submarine-cables'
      : /^datacenter/.test(token) ? 'local-datacenters'
      : /^dam/.test(token) ? 'local-dams'
      : token
    );
    try {
      return await runner('set_layer_visibility', { layerId, enabled: !isOff });
    } catch (error) {
      return { ok: false, error: error?.message || 'layer failed' };
    }
  }
  return null;
}


function loadTaskArchive(storage) {
  try {
    const raw = storage?.getItem?.(HERMES_BOX_TASKS_KEY);
    const rows = raw ? JSON.parse(raw) : [];
    return Array.isArray(rows) ? rows.filter((t) => typeof t === 'string' && t.trim()) : [];
  } catch {
    return [];
  }
}

function saveTaskArchive(storage, tasks) {
  try {
    const cleaned = [];
    const seen = new Set();
    for (const t of tasks || []) {
      const prompt = String(t || '').trim();
      if (!prompt || seen.has(prompt)) continue;
      seen.add(prompt);
      cleaned.push(prompt);
      if (cleaned.length >= 24) break;
    }
    storage?.setItem?.(HERMES_BOX_TASKS_KEY, JSON.stringify(cleaned));
  } catch { /* ignore */ }
}


export function initHermesBoxChat({
  documentRef = globalThis.document,
  windowRef = globalThis.window,
  fetchImpl = globalThis.fetch,
  endpoint = HERMES_BOX_CHAT_ENDPOINT,
  conversationId = 'gev-hermes-box',
  storage = globalThis.sessionStorage,
  actionRunner = null,
} = {}) {
  let boundRunner = actionRunner;
  const root = documentRef?.getElementById?.('hermes-agent-card');
  const chat = documentRef?.getElementById?.('hermes-box-chat');
  const thread = documentRef?.getElementById?.('hermes-box-thread');
  const empty = documentRef?.getElementById?.('hermes-box-empty');
  const composerRoot = documentRef?.getElementById?.('hermes-box-composer');
  const input = documentRef?.getElementById?.('hermes-box-input');
  const sendBtn = documentRef?.getElementById?.('hermes-box-send');
  if (!root || !chat || !thread || !input || !sendBtn) return null;

  chat.classList.add('hermes-box-chat--grok');
  const topbar = documentRef.getElementById('hermes-box-topbar');
  if (composerRoot && topbar && topbar.parentElement !== composerRoot) composerRoot.prepend?.(topbar);

  const recentBtn = documentRef.getElementById('hermes-box-recent-tasks');
  const recentPanel = documentRef.getElementById('hermes-box-recent-panel');
  const recentList = documentRef.getElementById('hermes-box-recent-list');
  const recentEmpty = documentRef.getElementById('hermes-box-recent-empty');

  const settingsBtn = documentRef.getElementById('hermes-box-settings');
  const settingsPanel = documentRef.getElementById('hermes-box-settings-panel');

  const closeRecent = () => {
    if (!recentPanel || !recentBtn) return;
    recentPanel.hidden = true;
    recentBtn.setAttribute('aria-expanded', 'false');
  };

  const closeSettings = () => {
    if (!settingsPanel || !settingsBtn) return;
    settingsPanel.hidden = true;
    settingsBtn.setAttribute('aria-expanded', 'false');
  };

  const closeAllMenus = () => {
    closeRecent();
    closeSettings();
    try { closeSpaces(); } catch { /* ignore */ }
    try { closeProfile(); } catch { /* defined later */ }
  };

  const toggleSettings = () => {
    if (!settingsPanel || !settingsBtn) return;
    const open = settingsPanel.hidden;
    closeRecent();
    if (open) {
      settingsPanel.hidden = false;
      settingsBtn.setAttribute('aria-expanded', 'true');
    } else {
      closeSettings();
    }
  };

  const collectRecentPrompts = () => {
    const tasks = [];
    const seen = new Set();
    const push = (prompt) => {
      const text = String(prompt || '').trim();
      if (!text || seen.has(text)) return;
      seen.add(text);
      tasks.push(text);
    };
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const row = history[i];
      if (!row || row.role !== 'user') continue;
      push(row.text);
      if (tasks.length >= 12) return tasks;
    }
    for (const archived of loadTaskArchive(storage)) {
      push(archived);
      if (tasks.length >= 12) break;
    }
    return tasks;
  };

  const director = createAutoPilotDirector({
    runner: (...args) => {
      const live = boundRunner || windowRef?.__godsEyeView?.voiceCommands?.runner;
      if (typeof live !== 'function') return { ok: false, error: 'No globe runner' };
      return live(...args);
    },
    say: (message) => appendBubble('assistant', message, { source: 'auto-pilot' }),
    streetView: (dest) => {
      try { windowRef?.__godsEyeView?.styleManager?.showLocationStreetView?.(dest); } catch { /* ignore */ }
    },
    sleep: (ms) => new Promise((resolve) => {
      const id = windowRef?.setTimeout?.(resolve, ms);
      if (id == null) resolve();
    }),
  });
  const isCloudyStopped = () => {
    try {
      return storage?.getItem?.('gev:cloudy-stopped') === '1'
        || storage?.getItem?.('gev:auto-pilot-user-stop') === '1';
    } catch {
      return false;
    }
  };
  try { windowRef.__gevAutoPilot = director; } catch { /* ignore */ }

  const archiveCurrentTasks = () => {
    const merged = [];
    const seen = new Set();
    for (const row of history) {
      if (!row || row.role !== 'user') continue;
      const prompt = String(row.text || '').trim();
      if (!prompt || seen.has(prompt)) continue;
      seen.add(prompt);
      merged.push(prompt);
    }
    for (const archived of loadTaskArchive(storage)) {
      if (seen.has(archived)) continue;
      seen.add(archived);
      merged.push(archived);
    }
    saveTaskArchive(storage, merged);
  };

  const startNewTask = () => {
    closeAllMenus();
    try { director.stop(); } catch { /* ignore */ }
    archiveCurrentTasks();
    history.length = 0;
    persist();
    thread.querySelectorAll('.hermes-box-msg').forEach((n) => n.remove());
    if (typingEl) {
      typingEl.remove();
      typingEl = null;
    }
    busy = false;
    sendBtn.disabled = false;
    root.dataset.chatState = 'idle';
    taskLogo.clearConversation();
    if (input) {
      input.value = '';
      try { input.focus(); } catch { /* ignore */ }
    }
    syncEmpty();
    autosize();
  };

  const renderRecentTasks = () => {
    if (!recentList) return;
    recentList.replaceChildren();
    const tasks = collectRecentPrompts();
    if (recentEmpty) recentEmpty.hidden = tasks.length > 0;
    for (const prompt of tasks) {
      const li = documentRef.createElement('li');
      const btn = documentRef.createElement('button');
      btn.type = 'button';
      btn.className = 'hermes-box-recent-item';
      btn.textContent = prompt.length > 90 ? `${prompt.slice(0, 87)}…` : prompt;
      btn.title = prompt;
      btn.addEventListener('click', () => {
        closeRecent();
        if (input) {
          input.value = prompt;
          try { input.focus(); } catch { /* ignore */ }
        }
        ask(prompt, { source: 'recent-tasks' });
      });
      li.append(btn);
      recentList.append(li);
    }
  };

  const toggleRecent = () => {
    if (!recentPanel || !recentBtn) return;
    const open = recentPanel.hidden;
    closeSettings();
    if (open) {
      renderRecentTasks();
      recentPanel.hidden = false;
      recentBtn.setAttribute('aria-expanded', 'true');
    } else {
      closeRecent();
    }
  };

  if (recentBtn) {
    recentBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleRecent();
    });
  }
  const newTaskBtn = documentRef.getElementById('hermes-box-new-task');
  if (newTaskBtn) {
    newTaskBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      startNewTask();
    });
  }
  if (settingsBtn) {
    settingsBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleSettings();
    });
  }
  documentRef.getElementById('hermes-box-settings-diagnostics')?.addEventListener('click', (event) => {
    event.preventDefault();
    closeAllMenus();
    const details = root.querySelector('.hermes-box-diagnostics');
    if (details) {
      details.open = true;
      try { details.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { /* ignore */ }
    }
  });
  documentRef.getElementById('hermes-box-settings-clear-recent')?.addEventListener('click', (event) => {
    event.preventDefault();
    saveTaskArchive(storage, []);
    closeAllMenus();
  });
  documentRef.getElementById('hermes-box-settings-new-task')?.addEventListener('click', (event) => {
    event.preventDefault();
    startNewTask();
  });
  documentRef.addEventListener('click', (event) => {
    const t = event.target;
    if (recentPanel && !recentPanel.hidden) {
      if (!recentPanel.contains(t) && !recentBtn?.contains?.(t)) closeRecent();
    }
    if (settingsPanel && !settingsPanel.hidden) {
      if (!settingsPanel.contains(t) && !settingsBtn?.contains?.(t)) closeSettings();
    }
  });
  documentRef.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeAllMenus();
  });


  // MOVE brand logo into empty/logo slot (no clone).
  try {
    const slot = documentRef.getElementById('hermes-box-logo-slot') || empty;
    const logo = documentRef.querySelector('#youtube-chat-brand .youtube-chat-brand-logo, img.youtube-chat-brand-logo');
    if (slot && logo && logo.parentElement !== slot) {
      slot.appendChild(logo);
      logo.classList.add('hermes-box-brand-logo');
    }
    documentRef.querySelectorAll?.('.hermes-box-mark')?.forEach((el) => el.remove());
  } catch { /* ignore */ }
  const taskLogo = createCloudyHomeLogoController({
    documentRef,
    windowRef,
    fetchImpl,
  });

  let busy = false;
  let typingEl = null;
  const history = [];

  const syncEmpty = () => {
    const hasMessages = thread.querySelectorAll('.hermes-box-msg:not(.hermes-box-typing)').length > 0;
    // Keep logo at top always; only hide idle greeting/starters.
    if (empty) empty.hidden = hasMessages;
    thread.hidden = false; // always show thread area like Grok (may be empty)
    chat.dataset.empty = hasMessages ? 'false' : 'true';
  };

  const persist = () => saveThread(storage, history);

  const copyIconHtml = `<svg class="hermes-box-copy-svg" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><rect x="9" y="9" width="13" height="13" rx="2" ry="2" fill="none" stroke="currentColor" stroke-width="1.9"/><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

  const attachCopyAction = (li, messageText) => {
    if (!li || li.querySelector('.hermes-box-copy')) return;
    const actions = documentRef.createElement('div');
    actions.className = 'hermes-box-msg-actions';
    const btn = documentRef.createElement('button');
    btn.type = 'button';
    btn.className = 'hermes-box-copy';
    btn.title = 'Copy';
    btn.setAttribute('aria-label', 'Copy message');
    btn.innerHTML = copyIconHtml;
    btn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const payload = String(messageText || '').trim();
      if (!payload) return;
      try {
        if (windowRef?.navigator?.clipboard?.writeText) {
          await windowRef.navigator.clipboard.writeText(payload);
        } else {
          const ta = documentRef.createElement('textarea');
          ta.value = payload;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          documentRef.body.appendChild(ta);
          ta.select();
          documentRef.execCommand('copy');
          ta.remove();
        }
        btn.dataset.copied = 'true';
        btn.title = 'Copied';
        windowRef.setTimeout?.(() => {
          btn.dataset.copied = 'false';
          btn.title = 'Copy';
        }, 1400);
      } catch {
        btn.title = 'Copy failed';
      }
    });
    actions.append(btn);
    li.append(actions);
  };

  const enqueueOwnerLiveChat = (messageText, meta = {}) => {
    const source = String(meta.source || '').trim();
    if (!messageText || meta.ephemeral || ['error', 'slash-error', 'skills-error'].includes(source)) return;
    try {
      void fetchImpl('/api/hermes/owner-live-chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: String(messageText).slice(0, 2000),
          source: source || 'cloudy',
          messageId: `gev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      }).catch(() => {});
    } catch { /* live chat posting never affects the local bubble */ }
  };

  const appendBubble = (role, message, meta = {}) => {
    const li = documentRef.createElement('li');
    li.className = `hermes-box-msg hermes-box-msg-${role}`;
    li.dataset.role = role;
    if (meta.source) li.dataset.source = String(meta.source);
    const who = documentRef.createElement('span');
    who.className = 'hermes-box-msg-who';
    who.textContent = role === 'user'
      ? (meta.author ? text(meta.author, 40) : 'You')
      : 'Cloudy';
    const body = documentRef.createElement('p');
    body.className = 'hermes-box-msg-body';
    const msgText = text(message, 2000);
    body.textContent = msgText;
    li.append(who, body);
    if (!meta.ephemeral) attachCopyAction(li, msgText);
    thread.append(li);
    thread.hidden = false;
    if (empty) empty.hidden = true;
    chat.dataset.empty = 'false';
    if (!meta.ephemeral) {
      history.push({ role, text: msgText, source: meta.source || '', at: Date.now() });
      persist();
      if (role === 'assistant') enqueueOwnerLiveChat(msgText, meta);
    }
    try { li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { /* ignore */ }
    return li;
  };

  const setTyping = (on) => {
    if (typingEl) {
      typingEl.remove();
      typingEl = null;
    }
    if (!on) return;
    typingEl = documentRef.createElement('li');
    typingEl.className = 'hermes-box-msg hermes-box-msg-assistant hermes-box-typing';
    typingEl.innerHTML = '<span class="hermes-box-msg-who">Cloudy</span><p class="hermes-box-msg-body">Working…</p>';
    thread.append(typingEl);
    thread.hidden = false;
    if (empty) empty.hidden = true;
    try { typingEl.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
  };

  const setBusy = (next) => {
    busy = Boolean(next);
    sendBtn.disabled = busy;
    // Keep input editable like Grok Bot — only send is gated.
    root.dataset.chatState = busy ? 'working' : 'idle';
    setTyping(busy);
  };

  const restore = () => {
    const rows = loadThread(storage);
    for (const row of rows) {
      if (!row?.text || (row.role !== 'user' && row.role !== 'assistant')) continue;
      history.push(row);
      const li = documentRef.createElement('li');
      li.className = `hermes-box-msg hermes-box-msg-${row.role}`;
      li.dataset.role = row.role;
      const who = documentRef.createElement('span');
      who.className = 'hermes-box-msg-who';
      who.textContent = row.role === 'user' ? 'You' : 'Cloudy';
      const body = documentRef.createElement('p');
      body.className = 'hermes-box-msg-body';
      const msgText = text(row.text, 2000);
      body.textContent = msgText;
      li.append(who, body);
      attachCopyAction(li, msgText);
      thread.append(li);
    }
    syncEmpty();
    if (thread.lastElementChild) {
      try { thread.lastElementChild.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
    }
  };

  async function ask(rawText, { source = 'composer', author = '' } = {}) {
    const prompt = stripAiTag(rawText);
    if (!prompt) return null;
    // Auto-pilot / slash must never soft-fail because a prior turn left busy=true.
    if (busy && (parseAutoPilotIntent(prompt) || prompt.trim().startsWith('/'))) {
      try { setBusy(false); } catch { busy = false; }
    }
    if (busy) return null;
    const attachmentContext = buildAttachmentContext();
    const bubbleText = attachmentContext
      ? `${prompt}\n\n(attached: ${pendingAttachments.map((a) => a.name).join(', ')})`
      : prompt;
    appendBubble('user', bubbleText, { author, source });
    taskLogo.beginTask(prompt);
    setBusy(true);
    // Slash commands hit the shared GEV runner first (humans + Hermes).
    // YouTube/Cloudy weather desk: "weather in X" → queue fly + Open-Meteo.
    if (parseWeatherCityRequest(prompt) && director?.enqueueWeatherRequest) {
      try {
        const queued = await director.enqueueWeatherRequest(prompt, { author });
        if (queued?.ok) {
          appendBubble('assistant', queued.city
            ? `Weather request locked: ${queued.city.label}. Next hop.`
            : 'Weather request queued.', { source: 'weather-desk' });
          if (!director.isRunning?.()) {
            try { director.start(); } catch { /* ignore */ }
          }
          clearAttachments();
          taskLogo.success();
          setBusy(false);
          syncEmpty();
          return { ok: true, source: 'weather-desk', queued };
        }
      } catch { /* fall through */ }
    }

    const isSlash = prompt.trim().startsWith('/');
    const actionPromise = maybeRunGlobeAction(prompt, windowRef, boundRunner, { director });
    if (isSlash || parseAutoPilotIntent(prompt)) {
      try {
        const actionResult = await actionPromise;
        if (actionResult?.source === 'slash' || actionResult?.autoPilot) {
          if (actionResult.ok === false) {
            const err = text(actionResult.error || actionResult.reason || 'Command failed', 200);
            appendBubble('assistant', err, { source: 'slash-error' });
            taskLogo.error();
            setBusy(false);
            syncEmpty();
            return { ok: false, error: err, actionResult };
          }
          const reply = text(
            actionResult.reply
              || (actionResult.action === 'help' ? 'Help' : 'Done.'),
            800,
          ) || 'Done.';
          // Always show the slash / auto-pilot reply in Cloudy chat.
          // Director also posts beat-by-beat lines via say(); start/stop must never be silent.
          appendBubble('assistant', reply, { source: actionResult.autoPilot ? 'auto-pilot' : 'slash' });
          clearAttachments();
          taskLogo.replying();
          if (!speakReply(reply)) taskLogo.success();
          setBusy(false);
          syncEmpty();
          return { ok: true, reply, source: 'slash', actionResult };
        }
      } catch {
        /* fall through to chat */
      }
    }
    try {
      const postBody = JSON.stringify({
        text: prompt,
        conversationId,
        source,
        author: text(author, 80),
        attachmentContext,
        workspacePath: activeWorkspacePath || undefined,
      });
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: postBody,
        });
      } catch (firstErr) {
        // One quick retry — Replit preview sometimes drops the first long CLI attempt.
        await new Promise((r) => windowRef.setTimeout(r, 350));
        response = await fetchImpl(endpoint, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: postBody,
        });
      }
      const payload = await response.json().catch(() => ({}));
      let actionResult = null;
      try { actionResult = await actionPromise; } catch { /* ignore */ }

      if (!response.ok || !payload?.ok) {
        const err = text(payload?.error?.message || `Cloudy unavailable (${response.status})`, 200);
        // If the globe action worked, still acknowledge it.
        if (actionResult?.ok !== false && actionResult?.ok) {
          const partial = `Done — I updated the globe view.\n(${err})`;
          appendBubble('assistant', partial, { source: 'partial' });
          clearAttachments();
          taskLogo.replying();
          if (!speakReply(partial)) taskLogo.success();
          return { ok: true, reply: 'globe updated', source: 'action', actionResult };
        }
        appendBubble('assistant', err, { source: 'error' });
        taskLogo.error();
        return { ok: false, error: err };
      }
      let reply = text(payload.reply, 2000) || '…';
      if (!actionResult?.ok) {
        // If user prompt didn't trigger a client-side action, check if Hermes reply directs a globe action
        const replyAction = await maybeRunGlobeAction(reply, windowRef, boundRunner);
        if (replyAction?.ok) {
          actionResult = replyAction;
        }
      }
      if (actionResult?.ok && !/navigat|flew|flying|los angeles|moved|showing/i.test(reply)) {
        // Light confirm if model didn't mention the action.
        reply = `${reply}`;
      }
      appendBubble('assistant', reply, { source: payload.source || 'hermes' });
      clearAttachments();
      taskLogo.replying();
      if (!speakReply(reply)) taskLogo.success();
      return { ok: true, reply, source: payload.source, actionResult };
    } catch (error) {
      const raw = String(error?.message || 'Cloudy box chat failed');
      const err = text(
        /failed to fetch|networkerror|load failed/i.test(raw)
          ? 'Cloudy is unreachable right now — retry in a second (desk API timed out or dropped).'
          : raw,
        200,
      );
      appendBubble('assistant', err, { source: 'error' });
      taskLogo.error();
      return { ok: false, error: err };
    } finally {
      setBusy(false);
      syncEmpty();
      try { input.focus(); } catch { /* ignore */ }
    }
  }

  const autosize = () => {
    try {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 72)}px`;
    } catch { /* ignore */ }
  };

  // Set by wireComposerSkills so the gold send arrow can confirm a prefilled place.
  let commitSkillsPlace = null;

  const sendFromComposer = () => {
    const placeEl = documentRef.getElementById('hermes-box-skills-place');
    if (
      placeEl
      && !placeEl.hidden
      && typeof commitSkillsPlace === 'function'
    ) {
      void commitSkillsPlace();
      return;
    }
    const value = text(input.value, 1500);
    if (!value || busy) return;
    input.value = '';
    autosize();
    void ask(value, { source: 'composer' });
  };

  sendBtn.addEventListener('click', (event) => {
    event.preventDefault();
    sendFromComposer();
  });

  const pendingAttachments = [];
  const chipsEl = documentRef.getElementById('hermes-box-attach-chips');
  const profilePanel = documentRef.getElementById('hermes-box-profile-panel');
  const VOICE_KEY = HERMES_BOX_VOICE_MODE_KEY;

  const readVoiceMode = () => {
    try { return storage?.getItem?.(VOICE_KEY) === '1'; } catch { return false; }
  };
  const writeVoiceMode = (on) => {
    try { storage?.setItem?.(VOICE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  };

  let voiceModeOn = readVoiceMode();

  const speakReply = (replyText) => {
    if (!voiceModeOn) return false;
    const utterText = String(replyText || '').trim();
    if (!utterText) return false;
    try {
      const synth = windowRef?.speechSynthesis;
      if (!synth || typeof windowRef.SpeechSynthesisUtterance !== 'function') return false;
      synth.cancel();
      const u = new windowRef.SpeechSynthesisUtterance(utterText.slice(0, 500));
      u.rate = 1.05;
      u.pitch = 1;
      u.onend = () => taskLogo.success();
      u.onerror = () => taskLogo.success();
      synth.speak(u);
      return true;
    } catch {
      return false;
    }
  };

  const buildAttachmentContext = () => {
    if (!pendingAttachments.length) return '';
    const parts = [];
    for (const item of pendingAttachments) {
      if (item.kind === 'text' && item.text) {
        parts.push(`File: ${item.name} (${item.mime || 'text'})\n${item.text}`);
      } else {
        parts.push(`File: ${item.name} (${item.mime || item.kind || 'binary'}, ${item.size || 0} bytes) — binary/image attached in UI; use filename context.`);
      }
    }
    return parts.join('\n\n').slice(0, 6000);
  };

  const renderAttachChips = () => {
    if (!chipsEl) return;
    chipsEl.replaceChildren();
    if (!pendingAttachments.length) {
      chipsEl.hidden = true;
      return;
    }
    chipsEl.hidden = false;
    pendingAttachments.forEach((item, index) => {
      const chip = documentRef.createElement('button');
      chip.type = 'button';
      chip.className = 'hermes-box-attach-chip';
      chip.title = 'Remove attachment';
      chip.textContent = item.name;
      chip.addEventListener('click', () => {
        pendingAttachments.splice(index, 1);
        renderAttachChips();
        refreshProfilePanel();
      });
      chipsEl.append(chip);
    });
  };

  const clearAttachments = () => {
    pendingAttachments.length = 0;
    renderAttachChips();
  };

  const readFileAsAttachment = (file) => new Promise((resolve) => {
    const mime = String(file.type || '');
    const name = String(file.name || 'file');
    const size = Number(file.size) || 0;
    const isText = /^text\//.test(mime) || /\.(txt|md|markdown|json|csv|log|js|ts|css|html|xml|yml|yaml)$/i.test(name);
    if (isText && size <= 120_000) {
      const reader = new windowRef.FileReader();
      reader.onload = () => {
        resolve({
          kind: 'text',
          name,
          mime: mime || 'text/plain',
          size,
          text: String(reader.result || '').slice(0, 8_000),
        });
      };
      reader.onerror = () => resolve({ kind: 'binary', name, mime, size });
      reader.readAsText(file);
      return;
    }
    resolve({
      kind: mime.startsWith('image/') ? 'image' : 'binary',
      name,
      mime: mime || 'application/octet-stream',
      size,
    });
  });

  const closeProfile = () => {
    if (!profilePanel) return;
    profilePanel.hidden = true;
    documentRef.getElementById('hermes-box-profile')?.setAttribute('aria-expanded', 'false');
  };

  const refreshProfilePanel = async () => {
    const statusEl = documentRef.getElementById('hermes-box-profile-status');
    const modelEl = documentRef.getElementById('hermes-box-profile-model');
    const capsEl = documentRef.getElementById('hermes-box-profile-caps');
    const voiceEl = documentRef.getElementById('hermes-box-profile-voice');
    const attachEl = documentRef.getElementById('hermes-box-profile-attach');
    const fromDom = (id) => documentRef.getElementById(id)?.textContent?.trim() || '';
    if (modelEl) modelEl.textContent = fromDom('hermes-agent-provider') || 'Unavailable';
    if (capsEl) capsEl.textContent = fromDom('hermes-agent-capabilities') || 'No capabilities reported';
    if (voiceEl) voiceEl.textContent = voiceModeOn ? 'On — speaks Cloudy replies' : 'Off';
    if (attachEl) {
      attachEl.textContent = pendingAttachments.length
        ? pendingAttachments.map((a) => a.name).join(', ')
        : 'None';
    }
    if (statusEl) statusEl.textContent = root.dataset.state || root.dataset.chatState || 'idle';
    try {
      const res = await fetchImpl('/api/hermes/box-chat', { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const payload = await res.json().catch(() => ({}));
      if (statusEl && payload?.ok) {
        statusEl.textContent = payload.ready ? 'Ready' : 'Degraded / fallback';
      }
    } catch {
      if (statusEl && statusEl.textContent === 'idle') statusEl.textContent = 'Local UI only';
    }
    try {
      const res = await fetchImpl('/api/youtube-comment-harness/hermes', { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const payload = await res.json().catch(() => ({}));
      const harness = payload?.harness || payload || {};
      if (modelEl && (harness.provider || harness.model || harness.active)) {
        modelEl.textContent = `${harness.provider || harness.active || harness.preferred || 'Cloudy'}${harness.model ? ` · ${harness.model}` : ''}`;
      }
      if (capsEl && (harness.modelCapabilities || harness.toolCount != null)) {
        capsEl.textContent = harness.modelCapabilities
          ? String(harness.modelCapabilities).slice(0, 160)
          : `${Number(harness.toolCount) || 0} tools`;
      }
      if (statusEl && (harness.running || harness.ready)) {
        statusEl.textContent = harness.running ? 'Running' : 'Ready';
      }
    } catch { /* ignore */ }
  };

  const toggleProfile = async () => {
    if (!profilePanel) return;
    const open = profilePanel.hidden;
    closeRecent();
    closeSettings();
    if (open) {
      await refreshProfilePanel();
      profilePanel.hidden = false;
      documentRef.getElementById('hermes-box-profile')?.setAttribute('aria-expanded', 'true');
    } else {
      closeProfile();
    }
  };

  const setVoiceMode = (on) => {
    voiceModeOn = Boolean(on);
    writeVoiceMode(voiceModeOn);
    chat.dataset.voiceMode = voiceModeOn ? 'on' : 'off';
    const voiceModeBtn = documentRef.getElementById('hermes-box-voice-mode');
    if (voiceModeBtn) {
      voiceModeBtn.setAttribute('aria-pressed', voiceModeOn ? 'true' : 'false');
      voiceModeBtn.classList.toggle('is-active', voiceModeOn);
    }
    if (!voiceModeOn) {
      try { windowRef?.speechSynthesis?.cancel?.(); } catch { /* ignore */ }
    }
    refreshProfilePanel();
  };


  const SPACES_ENDPOINT = '/api/hermes/workspace';
  const WORKSPACE_KEY = 'gev-hermes-box-workspace-path';
  const spacesPanel = documentRef.getElementById('hermes-box-spaces-panel');
  const spacesList = documentRef.getElementById('hermes-box-spaces-list');
  const spacesStatus = documentRef.getElementById('hermes-box-spaces-status');
  const workspaceDrawer = documentRef.getElementById('hermes-box-workspace-drawer');
  const workspaceScrim = documentRef.getElementById('hermes-box-workspace-scrim');
  const workspaceToggle = documentRef.getElementById('hermes-box-workspace-toggle');
  let activeWorkspacePath = '';
  try {
    activeWorkspacePath = String(windowRef?.localStorage?.getItem(WORKSPACE_KEY) || '').trim();
  } catch { /* ignore */ }

  const setSpacesStatus = (msg, show = true) => {
    if (!spacesStatus) return;
    spacesStatus.textContent = msg || '';
    spacesStatus.hidden = !show || !msg;
  };

  const setWorkspaceExpanded = (open) => {
    const expanded = open ? 'true' : 'false';
    documentRef.getElementById('hermes-box-files')?.setAttribute('aria-expanded', expanded);
    workspaceToggle?.setAttribute('aria-expanded', expanded);
    workspaceToggle?.setAttribute('aria-label', open ? 'Close workspace' : 'Open workspace');
    workspaceToggle?.setAttribute('title', open ? 'Close workspace' : 'Workspace');
  };

  const selectWorkspaceTab = (tab) => {
    const filesTab = documentRef.getElementById('hermes-box-workspace-tab-files');
    const artifactsTab = documentRef.getElementById('hermes-box-workspace-tab-artifacts');
    const filesPane = documentRef.getElementById('hermes-box-workspace-files');
    const artifactsPane = documentRef.getElementById('hermes-box-workspace-artifacts');
    const isFiles = tab !== 'artifacts';
    filesTab?.classList.toggle('is-active', isFiles);
    artifactsTab?.classList.toggle('is-active', !isFiles);
    filesTab?.setAttribute('aria-selected', isFiles ? 'true' : 'false');
    artifactsTab?.setAttribute('aria-selected', isFiles ? 'false' : 'true');
    if (filesPane) filesPane.hidden = !isFiles;
    if (artifactsPane) artifactsPane.hidden = isFiles;
  };

  const refreshArtifactsStub = () => {
    const countEl = documentRef.getElementById('hermes-box-artifacts-count');
    const emptyEl = documentRef.getElementById('hermes-box-artifacts-empty');
    const listEl = documentRef.getElementById('hermes-box-artifacts-list');
    const count = 0;
    if (countEl) countEl.textContent = String(count);
    if (listEl) {
      listEl.replaceChildren();
      listEl.hidden = true;
    }
    if (emptyEl) emptyEl.hidden = false;
  };

  const closeSpaces = () => {
    if (workspaceDrawer) workspaceDrawer.hidden = true;
    if (workspaceScrim) workspaceScrim.hidden = true;
    // legacy: spaces panel itself stays visible inside drawer
    if (spacesPanel && spacesPanel.hasAttribute('hidden')) spacesPanel.hidden = false;
    setWorkspaceExpanded(false);
    if (spacesList) spacesList.hidden = true;
  };

  const refreshSpacesHeader = async () => {
    const labelEl = documentRef.getElementById('hermes-box-spaces-home-label');
    const pathEl = documentRef.getElementById('hermes-box-spaces-home-path');
    try {
      const res = await fetchImpl(SPACES_ENDPOINT, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const payload = await res.json().catch(() => ({}));
      if (payload?.cwd) {
        activeWorkspacePath = payload.cwd;
        try { windowRef?.localStorage?.setItem(WORKSPACE_KEY, activeWorkspacePath); } catch { /* ignore */ }
      }
      if (labelEl) labelEl.textContent = payload?.homeLabel || 'Home';
      if (pathEl) pathEl.textContent = activeWorkspacePath || payload?.cwd || '/home/runner/workspace';
      return payload;
    } catch {
      if (pathEl) pathEl.textContent = activeWorkspacePath || '/home/runner/workspace';
      return null;
    }
  };

  const renderWorktreeList = (trees) => {
    if (!spacesList) return;
    spacesList.replaceChildren();
    const rows = Array.isArray(trees) ? trees : [];
    if (!rows.length) {
      spacesList.hidden = true;
      return;
    }
    spacesList.hidden = false;
    for (const tree of rows) {
      const li = documentRef.createElement('li');
      const btn = documentRef.createElement('button');
      btn.type = 'button';
      btn.className = 'hermes-box-settings-item hermes-box-spaces-path-btn';
      const p = String(tree?.path || '').trim();
      const branch = String(tree?.branch || '').trim();
      btn.textContent = branch ? `${branch} — ${p}` : p;
      btn.title = p;
      btn.addEventListener('click', async () => {
        await postSpacesAction('set-path', { path: p });
      });
      li.append(btn);
      spacesList.append(li);
    }
  };

  const postSpacesAction = async (action, extra = {}) => {
    setSpacesStatus('Working…');
    try {
      const res = await fetchImpl(SPACES_ENDPOINT, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload?.ok === false) {
        setSpacesStatus(payload?.error?.message || 'Workspace action failed');
        return null;
      }
      if (payload?.cwd) {
        activeWorkspacePath = payload.cwd;
        try { windowRef?.localStorage?.setItem(WORKSPACE_KEY, activeWorkspacePath); } catch { /* ignore */ }
      }
      await refreshSpacesHeader();
      if (Array.isArray(payload?.worktrees)) renderWorktreeList(payload.worktrees);
      if (action === 'worktree' || action === 'new-worktree') {
        startNewTask();
        setSpacesStatus(`Worktree ready: ${payload?.cwd || ''}`);
        closeSpaces();
      } else if (action === 'set-path' || action === 'choose') {
        setSpacesStatus(`Switched to ${payload?.cwd || ''}`);
      } else if (action === 'manage' || action === 'list') {
        setSpacesStatus(`${(payload?.worktrees || []).length} workspace(s)`);
      } else if (action === 'home') {
        setSpacesStatus(`Home: ${payload?.cwd || ''}`);
      }
      return payload;
    } catch (error) {
      setSpacesStatus(error?.message || 'Workspace request failed');
      return null;
    }
  };

  const openWorkspaceDrawer = async (tab = 'files') => {
    closeRecent();
    closeSettings();
    closeProfile();
    selectWorkspaceTab(tab);
    refreshArtifactsStub();
    if (workspaceDrawer) workspaceDrawer.hidden = false;
    if (workspaceScrim) workspaceScrim.hidden = false;
    setWorkspaceExpanded(true);
    setSpacesStatus('');
    const payload = await refreshSpacesHeader();
    if (payload?.worktrees) renderWorktreeList([]);
  };

  const toggleSpaces = async () => {
    if (!workspaceDrawer && !spacesPanel) return;
    const isOpen = workspaceDrawer ? !workspaceDrawer.hidden : (spacesPanel && !spacesPanel.hidden);
    if (!isOpen) {
      await openWorkspaceDrawer('files');
    } else {
      closeSpaces();
    }
  };

  const wireSpacesPanel = () => {
    documentRef.getElementById('hermes-box-spaces-home-label')?.addEventListener('click', (event) => {
      event.preventDefault();
      void postSpacesAction('home');
    });
    documentRef.getElementById('hermes-box-spaces-home-path')?.addEventListener('click', (event) => {
      event.preventDefault();
      void postSpacesAction('home');
    });
    documentRef.getElementById('hermes-box-spaces-worktree')?.addEventListener('click', (event) => {
      event.preventDefault();
      void postSpacesAction('worktree');
    });
    documentRef.getElementById('hermes-box-spaces-choose')?.addEventListener('click', (event) => {
      event.preventDefault();
      const current = activeWorkspacePath || '/home/runner/workspace';
      const next = windowRef?.prompt?.('Workspace path', current);
      if (next == null) return;
      const trimmed = String(next).trim();
      if (!trimmed) return;
      void postSpacesAction('set-path', { path: trimmed });
    });
    documentRef.getElementById('hermes-box-spaces-manage')?.addEventListener('click', async (event) => {
      event.preventDefault();
      const payload = await postSpacesAction('manage');
      if (payload?.worktrees) renderWorktreeList(payload.worktrees);
    });
  };
  wireSpacesPanel();

  const wireWorkspaceDrawer = () => {
    workspaceToggle?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void toggleSpaces();
    });
    documentRef.getElementById('hermes-box-workspace-close')?.addEventListener('click', (event) => {
      event.preventDefault();
      closeSpaces();
    });
    documentRef.getElementById('hermes-box-workspace-refresh')?.addEventListener('click', (event) => {
      event.preventDefault();
      void refreshSpacesHeader();
      refreshArtifactsStub();
    });
    documentRef.getElementById('hermes-box-workspace-tab-files')?.addEventListener('click', (event) => {
      event.preventDefault();
      selectWorkspaceTab('files');
    });
    documentRef.getElementById('hermes-box-workspace-tab-artifacts')?.addEventListener('click', (event) => {
      event.preventDefault();
      selectWorkspaceTab('artifacts');
    });
    workspaceScrim?.addEventListener('click', (event) => {
      event.preventDefault();
      closeSpaces();
    });
  };
  wireWorkspaceDrawer();

  // Outside click / Escape close workspace drawer
  documentRef.addEventListener('click', (event) => {
    if (!workspaceDrawer || workspaceDrawer.hidden) return;
    const target = event.target;
    const filesBtnEl = documentRef.getElementById('hermes-box-files');
    if (
      !workspaceDrawer.contains(target)
      && !filesBtnEl?.contains?.(target)
      && !workspaceToggle?.contains?.(target)
    ) {
      closeSpaces();
    }
  });
  documentRef.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSpaces();
  });


  const runSearchLocationSkill = async (place) => {
    const query = String(place || '').trim();
    if (!query) return { ok: false, error: 'Need a place' };

    // Use the GEV action runner first (name, args). Do NOT call
    // styleManager._submitTypedLocationSearch as a "success" path — it often
    // returns void after a deferred-navigation no-op and we were falsely
    // reporting "Flying…" while the camera never moved.

    const viaSlash = await maybeRunGlobeAction(`/search-location ${query}`, windowRef, boundRunner);
    if (viaSlash) {
      if (viaSlash.ok === false || viaSlash.cancelled) {
        return {
          ok: false,
          error: viaSlash.error || viaSlash.reason || 'Fly cancelled or failed',
          ...viaSlash,
        };
      }
      // Best-effort LOCATION readout sync after a successful runner fly.
      try {
        const ui = windowRef?.__godsEyeView?.styleManager;
        if (ui && typeof ui.applyFlyDestinationReadout === 'function') {
          ui.applyFlyDestinationReadout({
            label: viaSlash.label || query,
            latitude: viaSlash.latitude,
            longitude: viaSlash.longitude,
          });
        }
      } catch { /* ignore */ }
      return viaSlash;
    }

    const runner = boundRunner || windowRef?.__godsEyeView?.voiceCommands?.runner;
    if (typeof runner !== 'function') {
      return { ok: false, error: 'Globe navigator not ready yet — retry in a second' };
    }
    try {
      const result = await runner('fly_to_location', {
        query,
        viewMode: 'close',
        skipViewBias: true,
        waitForArrival: true,
      });
      if (!result || result.ok === false || result.cancelled) {
        return {
          ok: false,
          error: result?.error || result?.label || `Could not fly to ${query}`,
          ...(result && typeof result === 'object' ? result : {}),
        };
      }
      try {
        const ui = windowRef?.__godsEyeView?.styleManager;
        if (ui && typeof ui.applyFlyDestinationReadout === 'function') {
          ui.applyFlyDestinationReadout({
            label: result.label || query,
            latitude: result.latitude,
            longitude: result.longitude,
          });
        }
      } catch { /* ignore */ }
      return result;
    } catch (error) {
      return { ok: false, error: error?.message || 'Fly failed' };
    }
  };


  const runStreetLevelSkill = async (place) => {
    const query = String(place || '').trim();
    if (!query) return { ok: false, error: 'Need a place' };

    const viaSlash = await maybeRunGlobeAction(`/street-level ${query}`, windowRef, boundRunner);
    if (viaSlash) {
      if (viaSlash.ok === false || viaSlash.cancelled) {
        return {
          ok: false,
          error: viaSlash.error || viaSlash.reason || 'Street-level fly cancelled or failed',
          ...viaSlash,
        };
      }
      try {
        const ui = windowRef?.__godsEyeView?.styleManager;
        if (ui && typeof ui.applyFlyDestinationReadout === 'function') {
          ui.applyFlyDestinationReadout({
            label: viaSlash.label || query,
            latitude: viaSlash.latitude,
            longitude: viaSlash.longitude,
          });
        }
      } catch { /* ignore */ }
      return viaSlash;
    }

    const runner = boundRunner || windowRef?.__godsEyeView?.voiceCommands?.runner;
    if (typeof runner !== 'function') {
      return { ok: false, error: 'Globe navigator not ready yet — retry in a second' };
    }
    try {
      const result = await runner('fly_to_location', {
        query,
        viewMode: 'street',
        skipViewBias: true,
        waitForArrival: true,
      });
      if (!result || result.ok === false || result.cancelled) {
        return {
          ok: false,
          error: result?.error || result?.label || `Could not go street-level at ${query}`,
          ...(result && typeof result === 'object' ? result : {}),
        };
      }
      try {
        const ui = windowRef?.__godsEyeView?.styleManager;
        if (ui && typeof ui.applyFlyDestinationReadout === 'function') {
          ui.applyFlyDestinationReadout({
            label: result.label || query,
            latitude: result.latitude,
            longitude: result.longitude,
          });
        }
      } catch { /* ignore */ }
      return result;
    } catch (error) {
      return { ok: false, error: error?.message || 'Street-level fly failed' };
    }
  };

  const wireComposerSkills = () => {
    const select = documentRef.getElementById('hermes-box-skills-select');
    const placeInput = documentRef.getElementById('hermes-box-skills-place');
    if (!select || select.dataset.wired === '1') return;
    select.dataset.wired = '1';

    const GROUP_ORDER = [
      'Help',
      'Navigate',
      'Operate',
      'Analyze',
      'Styles',
      'Views',
      'Media',
      'Other',
    ];
    const modeGroup = (mode) => {
      const m = String(mode || '');
      if (m === 'help') return 'Help';
      if (m === 'navigate' || m === 'z') return 'Navigate';
      if (m === 'execute' || m === 'x') return 'Operate';
      if (m === 'analyze' || m === 'y') return 'Analyze';
      if (m === 'visual-style') return 'Styles';
      if (
        m === 'whole-globe'
        || m === 'default-view'
        || m === 'live-contacts'
        || m === 'space-missions'
        || m === 'environmental'
        || m === 'explore-manually'
      ) return 'Views';
      if (m === 'youtube-channel') return 'Media';
      return 'Other';
    };
    const PLACE_DEFAULTS = {
      '/weather': '',
      '/auto-pilot': 'on',
      '/search-location': 'New York, NY',
      '/street-level': 'New York, NY',
      '/fly': 'New York, NY',
      '/location': 'New York, NY',
      '/layer': 'traffic on',
      '/layers': 'traffic on',
      '/youtube-channel': 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      '/cctv': 'on',
      '/radio': 'next',
      '/scene': 'next',
      '/scenes': 'next',
      '/x': '',
      '/y': '',
      '/z': '',
    };
    const PLACE_HINTS = {
      '/weather': 'place (optional — defaults to Screenshot Player)',
      '/auto-pilot': 'on|off',
      '/search-location': 'New York, NY',
      '/street-level': 'New York, NY',
      '/fly': 'City or address',
      '/location': 'City or address',
      '/layer': 'traffic on|off',
      '/layers': 'cctv on|off',
      '/youtube-channel': 'YouTube URL',
      '/cctv': 'on|off|next|prev|nearest',
      '/radio': 'on|off|next|previous|status',
      '/scene': 'list|play|stop|next|status',
      '/scenes': 'list|play|stop|next|status',
      '/x': 'operate command',
      '/y': 'analyze question',
      '/z': 'camera / navigate ask',
    };

    const defaultPlaceForSkill = (skill) => (
      Object.prototype.hasOwnProperty.call(PLACE_DEFAULTS, skill)
        ? PLACE_DEFAULTS[skill]
        : 'New York, NY'
    );

    const populateSkillsSelect = () => {
      // GEV_AP_SKILLS_DEFAULT_CITY_V1: default city traveler; Google Weather listed, not selected.
      // Was: Default /autopilot-google-maps-weather (Screenshot Player → Google Weather mode).
      const wxOpt = documentRef.createElement('option');
      wxOpt.value = '/autopilot-google-maps-weather';
      wxOpt.textContent = '/autopilot-google-maps-weather';
      wxOpt.title = PUBLIC_COMMAND_REGISTRY['/autopilot-google-maps-weather']?.description || 'Google Weather from Screenshot Player';
      wxOpt.dataset.requiresText = '0';
      wxOpt.dataset.mode = 'google-library-autopilot';
      wxOpt.selected = false;

      const autoOpt = documentRef.createElement('option');
      autoOpt.value = '/autopilot';
      autoOpt.textContent = '/autopilot';
      autoOpt.title = PUBLIC_COMMAND_REGISTRY['/autopilot']?.description || 'City auto-pilot';
      autoOpt.dataset.requiresText = '0';
      autoOpt.dataset.mode = 'auto-pilot';
      autoOpt.selected = true;

      const weatherOpt = documentRef.createElement('option');
      weatherOpt.value = '/weather';
      weatherOpt.textContent = '/weather';
      weatherOpt.title = PUBLIC_COMMAND_REGISTRY['/weather']?.description || 'Weather desk';
      weatherOpt.dataset.requiresText = '0';
      weatherOpt.dataset.mode = 'weather';

      const skillsLabel = documentRef.createElement('option');
      skillsLabel.value = '';
      skillsLabel.textContent = '/skills';

      select.replaceChildren(wxOpt, autoOpt, weatherOpt, skillsLabel);

      const googleAp = documentRef.createElement('optgroup');
      googleAp.label = 'Google Autopilot';
      const googleApCmds = [
        '/autopilot-google-library',
        '/autopilot-google-map-tiles',
        '/autopilot-google-places',
        '/autopilot-google-geocoding',
        '/autopilot-google-maps-elevation',
        '/autopilot-google-maps-weather',
        '/autopilot-google-solar',
        '/autopilot-google-timezone',
        '/autopilot-google-aerial-view',
        '/autopilot-google-earth-engine',
        '/autopilot-google-immersive',
      ];
      for (const cmd of googleApCmds) {
        if (cmd === '/autopilot-google-maps-weather') continue; // already default top row
        const entry = PUBLIC_COMMAND_REGISTRY[cmd];
        const opt = documentRef.createElement('option');
        opt.value = cmd;
        opt.textContent = cmd;
        opt.title = entry?.description || cmd;
        opt.dataset.requiresText = '0';
        opt.dataset.mode = entry?.mode || 'google-library-autopilot';
        googleAp.append(opt);
      }
      select.append(googleAp);

      const buckets = new Map();
      for (const name of GROUP_ORDER) buckets.set(name, []);
      const skip = new Set(['/auto-pilot', '/autopilot', '/weather', '/autopilot-google-maps-weather', ...googleApCmds]);
      const entries = Object.values(PUBLIC_COMMAND_REGISTRY || {})
        .filter((e) => e && e.enabled !== false && e.command && !skip.has(e.command) && !String(e.command).startsWith('/autopilot-google-'))
        .slice()
        .sort((a, b) => String(a.command).localeCompare(String(b.command)));
      for (const entry of entries) {
        const group = modeGroup(entry.mode);
        if (!buckets.has(group)) buckets.set(group, []);
        buckets.get(group).push(entry);
      }
      for (const groupName of GROUP_ORDER) {
        const list = buckets.get(groupName) || [];
        if (!list.length) continue;
        const og = documentRef.createElement('optgroup');
        og.label = groupName;
        for (const entry of list) {
          const opt = documentRef.createElement('option');
          opt.value = entry.command;
          opt.textContent = entry.command;
          opt.title = entry.description || entry.command;
          opt.dataset.requiresText = entry.requiresText ? '1' : '0';
          opt.dataset.mode = entry.mode || '';
          og.append(opt);
        }
        select.append(og);
      }

      select.value = '/autopilot';
    };
    populateSkillsSelect();

    const hidePlace = () => {
      if (!placeInput) return;
      placeInput.hidden = true;
      placeInput.value = '';
    };

    const showPlace = (skill) => {
      if (!placeInput) return;
      placeInput.hidden = false;
      const def = defaultPlaceForSkill(skill);
      const hint = PLACE_HINTS[skill] || def || 'arguments';
      placeInput.placeholder = hint;
      placeInput.value = def;
      try { placeInput.focus(); placeInput.select?.(); } catch { /* ignore */ }
    };

    const runSlashSkill = async (skill, argsText = '') => {
      const cmd = String(skill || '').trim();
      if (!cmd) return { ok: false, error: 'No skill' };
      const body = String(argsText || '').trim();
      const prompt = body ? `${cmd} ${body}` : cmd;

      // /x /y /z (and any other needs-interpret slash) → Cloudy chat interpret.
      try {
        const resolved = resolvePublicSlashTool(prompt);
        if (resolved && resolved.ok === false && resolved.reason === 'needs-interpret') {
          void ask(prompt.replace(/^\/(?:x|y|z)\s+/i, '').trim() || prompt, {
            source: 'skills-interpret',
            slashCommand: cmd,
          });
          return {
            ok: true,
            reply: resolved.reply || `Sent ${cmd} to Cloudy…`,
            source: 'skills-interpret',
            command: cmd,
          };
        }
      } catch { /* fall through to runner */ }

      const viaSlash = await maybeRunGlobeAction(prompt, windowRef, boundRunner, { director });
      if (viaSlash) return viaSlash;
      return { ok: false, error: 'Globe navigator not ready yet — retry in a second' };
    };

    const commitPlace = async () => {
      const skill = String(placeInput?.dataset?.activeSkill || select.value || '').trim();
      if (!skill) {
        hidePlace();
        select.value = '';
        if (placeInput) delete placeInput.dataset.activeSkill;
        return;
      }
      const def = defaultPlaceForSkill(skill);
      let query = String(placeInput?.value || '').trim();
      if (!query) query = def;
      try {
        const result = await runSlashSkill(skill, query);
        if (result?.ok === false || result?.cancelled) {
          appendBubble(
            'assistant',
            text(result.error || result.label || result.reason || 'Could not run skill', 240),
            { source: 'skills-error' },
          );
        } else {
          const reply = result?.reply || result?.label || `${skill}${query ? ` ${query}` : ''}`;
          appendBubble('assistant', text(reply, 240), { source: 'skills' });
        }
      } finally {
        hidePlace();
        select.value = '';
        if (placeInput) delete placeInput.dataset.activeSkill;
      }
    };

    commitSkillsPlace = commitPlace;

    const runImmediateSkill = async (skill) => {
      try {
        // Route through ask() so it behaves like a fake user send:
        // user bubble, leave starters, Hermes narration in the thread.
        if (skill === '/weather') {
          if (input) input.value = '';
          await ask('/weather', { source: 'skills-weather' });
          return;
        }
        // Google Autopilot rows must NOT fall into city Auto-Pilot (parseAutoPilotIntent).
        if (String(skill).startsWith('/autopilot-google') || String(skill).startsWith('/google-')) {
          if (input) input.value = '';
          // GEV_AP_BOOT_CITY_V1b: one-shot Google demos must not permanently kill the
          // live traveler. Pause briefly, run the skill, then resume city AP unless
          // the user explicitly stopped the show.
          const userStop = storage?.getItem?.('gev:auto-pilot-user-stop') === '1';
          try { director?.stop?.(); } catch { /* ignore */ }
          await ask(skill, { source: 'skills-google' });
          if (!userStop && !isCloudyStopped()) {
            try { storage?.setItem?.('gev:auto-pilot', 'on'); } catch { /* ignore */ }
            try { director?.start?.(); } catch { /* ignore */ }
          }
          return;
        }
        if (skill === '/auto-pilot' || skill === '/autopilot' || parseAutoPilotIntent(skill)) {
          if (input) input.value = '';
          try { storage?.setItem?.('gev:cloudy-stopped', '0'); } catch { /* ignore */ }
          await ask(skill === '/autopilot' ? '/auto-pilot' : skill, { source: 'skills-auto' });
          return;
        }
        const result = await runSlashSkill(skill, '');
        if (result?.ok === false || result?.cancelled) {
          appendBubble(
            'assistant',
            text(result.error || result.label || result.reason || 'Could not run skill', 240),
            { source: 'skills-error' },
          );
        } else {
          const reply = result?.reply || result?.label || skill;
          appendBubble('assistant', text(String(reply).slice(0, 400) || skill, 400), { source: 'skills' });
        }
      } finally {
        hidePlace();
        // Keep the selected slash visible in the blue box (including /autopilot-google-*).
        try {
          if (skill) select.value = skill;
        } catch { /* ignore */ }
        if (placeInput) delete placeInput.dataset.activeSkill;
      }
    };

    // Re-selecting the already-selected /auto-pilot does not fire `change`.
    select.addEventListener('mousedown', () => {
      try { select.dataset.prevValue = String(select.value || ''); } catch { /* ignore */ }
    });
    select.addEventListener('click', () => {
      const skill = String(select.value || '').trim();
      const prev = String(select.dataset.prevValue || '');
      if (!skill || skill !== prev) return;
      const entry = PUBLIC_COMMAND_REGISTRY[skill];
      if (entry?.requiresText) return;
      if (skill === '/cctv' || skill === '/radio' || skill === '/scene' || skill === '/scenes') return;
      void runImmediateSkill(skill);
    });

    select.addEventListener('change', () => {
      const skill = String(select.value || '').trim();
      if (!skill) {
        hidePlace();
        if (placeInput) delete placeInput.dataset.activeSkill;
        return;
      }
      const entry = PUBLIC_COMMAND_REGISTRY[skill];
      const needsText = Boolean(entry?.requiresText);
      // Location / operate verbs that take optional args also get the field
      // when we have a useful default (cctv/radio/scene).
      const wantsField = needsText
        || skill === '/cctv'
        || skill === '/radio'
        || skill === '/scene'
        || skill === '/scenes';

      if (placeInput) placeInput.dataset.activeSkill = skill;

      if (wantsField) {
        showPlace(skill);
        return;
      }

      void runImmediateSkill(skill);
    });

    placeInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        void commitPlace();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        hidePlace();
        select.value = '';
        if (placeInput) delete placeInput.dataset.activeSkill;
      }
    });
  };


  const wireComposerBar = () => {
    const attachBtn = documentRef.getElementById('hermes-box-attach');
    const attachInput = documentRef.getElementById('hermes-box-attach-input');
    const micBtn = documentRef.getElementById('hermes-box-mic');
    const voiceModeBtn = documentRef.getElementById('hermes-box-voice-mode');
    const profileBtn = documentRef.getElementById('hermes-box-profile');
    const filesBtn = documentRef.getElementById('hermes-box-files');
    const tuneBtn = documentRef.getElementById('hermes-box-tune');

    const recordBtn = documentRef.getElementById('hermes-box-record-video');
    const syncRecordBtn = () => {
      const sm = windowRef?.__godsEyeView?.styleManager;
      const on = Boolean(sm?._recordingMode || documentRef.body?.classList?.contains('recording-mode'));
      if (!recordBtn) return;
      recordBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      recordBtn.classList.toggle('is-active', on);
      recordBtn.title = on ? 'Stop recording mode' : 'Record video';
      recordBtn.setAttribute('aria-label', on ? 'Stop recording mode' : 'Record video');
    };
    recordBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      const sm = windowRef?.__godsEyeView?.styleManager;
      const on = Boolean(sm?._recordingMode || documentRef.body?.classList?.contains('recording-mode'));
      const next = !on;
      if (typeof sm?.setRecordingMode === 'function') {
        sm.setRecordingMode(next);
      } else {
        documentRef.body?.classList?.toggle('recording-mode', next);
      }
      syncRecordBtn();
    });
    syncRecordBtn();

    if (profileBtn) {
      profileBtn.setAttribute('aria-haspopup', 'dialog');
      profileBtn.setAttribute('aria-controls', 'hermes-box-profile-panel');
      profileBtn.setAttribute('aria-expanded', 'false');
    }

    setVoiceMode(voiceModeOn);

    attachBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      attachInput?.click();
    });
    attachInput?.addEventListener('change', async () => {
      const files = Array.from(attachInput.files || []);
      if (!files.length) return;
      for (const file of files.slice(0, 6)) {
        if (pendingAttachments.length >= 8) break;
        const item = await readFileAsAttachment(file);
        pendingAttachments.push(item);
      }
      renderAttachChips();
      refreshProfilePanel();
      attachInput.value = '';
      try { input.focus(); } catch { /* ignore */ }
    });

    micBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      const voice =
        documentRef.getElementById('gev-voice-button')
        || documentRef.querySelector('#gev-voice-control button')
        || documentRef.getElementById('left-yt-mic');
      try { voice?.click?.(); } catch { /* ignore */ }
    });

    voiceModeBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      setVoiceMode(!voiceModeOn);
      if (voiceModeOn) {
        // Kick listening so voice mode is immediately useful.
        micBtn?.click?.();
      }
    });

    profileBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void toggleProfile();
    });

    filesBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeProfile();
      void toggleSpaces();
    });

    tuneBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      closeProfile();
      if (typeof toggleSettings === 'function') toggleSettings();
      else settingsBtn?.click?.();
    });

    documentRef.getElementById('hermes-box-profile-refresh')?.addEventListener('click', (event) => {
      event.preventDefault();
      void refreshProfilePanel();
    });
    documentRef.getElementById('hermes-box-profile-diagnostics')?.addEventListener('click', (event) => {
      event.preventDefault();
      closeProfile();
      const details = root.querySelector('.hermes-box-diagnostics');
      if (details) {
        details.open = true;
        try { details.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { /* ignore */ }
      }
    });
  };
  wireComposerBar();
  wireComposerSkills();

  // Ctrl/Cmd+V paste (text + files) and drag/drop onto Message Cloudy.
  const wireComposerPasteAndDrop = () => {
    const composerEl = documentRef.getElementById('hermes-box-composer') || input?.closest?.('form');
    const dropSurface = chat || composerEl || input;
    if (!input || !dropSurface) return;
    if (dropSurface.dataset.pasteDropWired === '1') return;
    dropSurface.dataset.pasteDropWired = '1';

    const ingestAttachmentFiles = async (fileList) => {
      const files = Array.from(fileList || []).filter(Boolean);
      if (!files.length) return 0;
      let added = 0;
      for (const file of files.slice(0, 6)) {
        if (pendingAttachments.length >= 8) break;
        const item = await readFileAsAttachment(file);
        pendingAttachments.push(item);
        added += 1;
      }
      renderAttachChips();
      refreshProfilePanel();
      return added;
    };

    // If focus is inside Cloudy but not the textarea, focus it so Ctrl+V lands there.
    dropSurface.addEventListener('keydown', (event) => {
      const pasteChord = (event.ctrlKey || event.metaKey)
        && !event.altKey
        && String(event.key || '').toLowerCase() === 'v';
      if (!pasteChord) return;
      const t = event.target;
      if (t === input) return;
      if (t?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
      try { input.focus(); } catch { /* ignore */ }
    }, true);

    input.addEventListener('paste', async (event) => {
      const cd = event.clipboardData;
      if (!cd) return;
      const files = Array.from(cd.files || []);
      if (!files.length) return; // text paste stays native
      event.preventDefault();
      await ingestAttachmentFiles(files);
      try { input.focus(); } catch { /* ignore */ }
    });

    let dragDepth = 0;
    const setDragOver = (on) => {
      composerEl?.classList.toggle('is-dragover', on);
      chat?.classList.toggle('is-dragover', on);
    };
    const isFileDrag = (event) => {
      const types = event?.dataTransfer?.types;
      if (!types) return false;
      return Array.from(types).includes('Files');
    };
    dropSurface.addEventListener('dragenter', (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      dragDepth += 1;
      setDragOver(true);
    });
    dropSurface.addEventListener('dragover', (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      try { event.dataTransfer.dropEffect = 'copy'; } catch { /* ignore */ }
      setDragOver(true);
    });
    dropSurface.addEventListener('dragleave', (event) => {
      if (!isFileDrag(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDragOver(false);
    });
    dropSurface.addEventListener('drop', async (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepth = 0;
      setDragOver(false);
      await ingestAttachmentFiles(event.dataTransfer?.files);
      try { input.focus(); } catch { /* ignore */ }
    });

    // Reuse same ingest path for the paperclip file picker.
    const attachInput = documentRef.getElementById('hermes-box-attach-input');
    if (attachInput && attachInput.dataset.ingestRewired !== '1') {
      attachInput.dataset.ingestRewired = '1';
      // leave existing change listener; it already pushes attachments
    }
  };
  wireComposerPasteAndDrop();


  // Outside-click / Escape also closes profile.
  documentRef.addEventListener('click', (event) => {
    if (!profilePanel || profilePanel.hidden) return;
    const t = event.target;
    const profileBtn = documentRef.getElementById('hermes-box-profile');
    if (!profilePanel.contains(t) && !profileBtn?.contains?.(t)) closeProfile();
  });
  documentRef.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeProfile();
  });


  const slashMenu = documentRef.getElementById('hermes-box-slash-menu') || documentRef.createElement('div');
  if (!slashMenu.id) slashMenu.id = 'hermes-box-slash-menu';
  slashMenu.className = 'hermes-box-slash-menu';
  slashMenu.hidden = true;
  slashMenu.setAttribute('role', 'listbox');
  slashMenu.setAttribute('aria-label', 'Cloudy slash commands');
  const composer = documentRef.getElementById('hermes-box-composer');
  if (slashMenu.parentElement !== composer && composer && typeof composer.insertBefore === 'function') {
    composer.insertBefore(slashMenu, composer.firstChild);
  } else if (!slashMenu.parentElement && chat && typeof chat.append === 'function') {
    chat.append(slashMenu);
  }
  let slashIndex = 0;
  let slashRows = [];

  const hideSlashMenu = () => {
    slashMenu.hidden = true;
    slashRows = [];
    slashIndex = 0;
    slashMenu.replaceChildren();
  };

  const renderSlashMenu = (query) => {
    slashRows = cloudySlashMenuItems(undefined, query);
    slashMenu.replaceChildren();
    if (!slashRows.length) {
      hideSlashMenu();
      return;
    }
    slashIndex = 0;
    slashMenu.hidden = false;
    let lastGroup = '';
    slashRows.forEach((row, index) => {
      if (row.group !== lastGroup) {
        lastGroup = row.group;
        const head = documentRef.createElement('div');
        head.className = 'hermes-box-slash-group';
        head.textContent = row.groupLabel;
        slashMenu.append(head);
      }
      const btn = documentRef.createElement('button');
      btn.type = 'button';
      btn.className = 'hermes-box-slash-item';
      btn.setAttribute('role', 'option');
      btn.dataset.index = String(index);
      if (row.default) btn.dataset.default = 'true';
      const cmd = documentRef.createElement('span');
      cmd.className = 'hermes-box-slash-cmd';
      cmd.textContent = row.command;
      const desc = documentRef.createElement('span');
      desc.className = 'hermes-box-slash-desc';
      desc.textContent = row.description || '';
      btn.append(cmd, desc);
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        pickSlashRow(row);
      });
      slashMenu.append(btn);
    });
    highlightSlashRow();
  };

  const highlightSlashRow = () => {
    slashMenu.querySelectorAll('.hermes-box-slash-item').forEach((el) => {
      const on = Number(el.dataset.index) === slashIndex;
      el.classList.toggle('is-active', on);
      if (on) el.setAttribute('aria-selected', 'true');
      else el.removeAttribute('aria-selected');
    });
  };

  const pickSlashRow = (row) => {
    hideSlashMenu();
    if (!row?.command) return;
    if (row.command === '/weather' || row.command === '/auto-pilot' || row.command === '/street-level' || row.command === '/help'
        || row.command.startsWith('/style-') || row.command === '/default-view'
        || row.command === '/gods-eye-view' || row.command.startsWith('/live-')
        || row.command === '/space-missions' || row.command === '/environmental'
        || row.command === '/explore-manually' || row.command.startsWith('/google-')
        || row.command === '/autopilot-google-library') {
      input.value = row.command;
      sendFromComposer();
      return;
    }
    input.value = `${row.command} `;
    autosize();
    try { input.focus(); } catch { /* ignore */ }
  };

  input.addEventListener('keydown', (event) => {
    if (!slashMenu.hidden && slashRows.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        slashIndex = (slashIndex + 1) % slashRows.length;
        highlightSlashRow();
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        slashIndex = (slashIndex - 1 + slashRows.length) % slashRows.length;
        highlightSlashRow();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        hideSlashMenu();
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        pickSlashRow(slashRows[slashIndex]);
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        pickSlashRow(slashRows[slashIndex]);
        return;
      }
    }
    if (event.key !== 'Enter') return;
    if (event.shiftKey) return;
    event.preventDefault();
    sendFromComposer();
  });
  const copyAllBtn = documentRef.getElementById('hermes-box-copy-all');
  const copyTextToClipboard = async (payload, btn) => {
    const text = String(payload || '').trim();
    if (!text) return false;
    try {
      if (windowRef?.navigator?.clipboard?.writeText) {
        await windowRef.navigator.clipboard.writeText(text);
      } else {
        const ta = documentRef.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        documentRef.body.appendChild(ta);
        ta.select();
        documentRef.execCommand('copy');
        ta.remove();
      }
      if (btn) {
        btn.dataset.copied = 'true';
        const prev = btn.title;
        btn.title = 'Copied';
        windowRef.setTimeout?.(() => {
          btn.dataset.copied = 'false';
          btn.title = prev || 'Copy all';
        }, 1400);
      }
      return true;
    } catch {
      if (btn) btn.title = 'Copy failed';
      return false;
    }
  };

  const buildThreadTranscript = () => {
    const lines = [];
    for (const row of history) {
      if (!row?.text) continue;
      const who = row.role === 'user' ? 'You' : 'Cloudy';
      lines.push(`${who}: ${String(row.text).trim()}`);
    }
    if (!lines.length) {
      thread.querySelectorAll('.hermes-box-msg:not(.hermes-box-typing)').forEach((li) => {
        const who = li.querySelector('.hermes-box-msg-who')?.textContent?.trim() || 'Cloudy';
        const body = li.querySelector('.hermes-box-msg-body')?.textContent?.trim() || '';
        if (body) lines.push(`${who}: ${body}`);
      });
    }
    return lines.join('\n\n');
  };

  if (copyAllBtn) {
    copyAllBtn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const transcript = buildThreadTranscript();
      if (!transcript) {
        copyAllBtn.title = 'Nothing to copy';
        windowRef.setTimeout?.(() => { copyAllBtn.title = 'Copy all'; }, 1200);
        return;
      }
      await copyTextToClipboard(transcript, copyAllBtn);
    });
  }

  input.addEventListener('input', () => {
    autosize();
    const value = String(input.value || '');
    if (value.startsWith('/')) renderSlashMenu(value);
    else hideSlashMenu();
  });

  chat.querySelectorAll?.('[data-hermes-starter]')?.forEach((button) => {
    button.addEventListener('click', () => {
      const starter = text(button.dataset.hermesStarter || button.textContent, 200);
      if (!starter) return;
      void ask(starter, { source: 'starter' });
    });
  });


  restore();
  syncEmpty();
  autosize();

  // Fake-user boot: leave the starter screen on /weather (Screenshot Player desk).
  // Runs once when the thread is empty.
  const bootWeatherDesk = () => {
    try {
      if (isCloudyStopped()) return;
      if (history.length > 0) return;
      if (director?.isRunning?.()) return;
      if (input) input.value = '';
      void ask('/weather', { source: 'weather-boot' });
    } catch { /* ignore */ }
  };
  // Wait a tick so the globe runner can bind via setRunner.
  try {
    windowRef.setTimeout?.(bootWeatherDesk, 700);
  } catch {
    bootWeatherDesk();
  }

  const api = {
    ask,
    isBusy: () => busy,
    conversationId,
    director,
    setRunner(r) {
      boundRunner = r;
      director.configure({ runner: r });
    },
    clear() {
      startNewTask();
    },
    newTask() {
      startNewTask();
    },
  };
  try { windowRef.__gevHermesBox = api; } catch { /* ignore */ }

  // Live-show default: keep Hermes director flying unless user stopped this session.
  // GEV_AP_BOOT_CITY_V1b: never default to Google Weather. Resume city traveler on
  // remount unless gev:auto-pilot-user-stop=1 (set only by explicit /auto-pilot off).
  try {
    const userStop = isCloudyStopped();
    if (!userStop) {
      let tries = 0;
      const kick = () => {
        tries += 1;
        try {
          if (isCloudyStopped()) return;
          if (director.isRunning?.()) return;
          const live = boundRunner || windowRef?.__godsEyeView?.voiceCommands?.runner;
          if (typeof live !== 'function' && tries < 40) {
            windowRef?.setTimeout?.(kick, 500);
            return;
          }
          if (isCloudyStopped()) return;
          try { storage?.setItem?.('gev:auto-pilot', 'on'); } catch { /* ignore */ }
          try { storage?.removeItem?.('gev:auto-pilot-user-stop'); } catch { /* ignore */ }
          director.start();
        } catch { /* ignore */ }
      };
      windowRef?.setTimeout?.(kick, 1200);
    }
  } catch { /* ignore */ }

  
  const hermesLiveHome = createHermesLiveHomePlayer({ windowRef, documentRef, fetchImpl: windowRef?.fetch?.bind?.(windowRef) || fetch });
  try { windowRef.__gevHermesLiveHome = hermesLiveHome; } catch { /* ignore */ }

  // GEV_HERMES_LIVE_UNMUTE_DEFAULT_V1 — unmuted is the product default on homepage load.
  // Clear sticky mute from a prior Stop so visitors are not hunting for Tap unlock.
  // Stop Cloudy still mutes for this page life (sets gev:cloudy-stopped=1); refresh = unmuted again.
  // Autopilot user-stop is separate and does not mute Hermes Live audio.
  try {
    storage?.removeItem?.('gev:cloudy-stopped');
  } catch { /* ignore */ }
  const isHermesLiveMuted = () => {
    try { return storage?.getItem?.('gev:cloudy-stopped') === '1'; } catch { return false; }
  };

  // GEV_HERMES_LIVE_HOME_OFF_DEFAULT_V1 — Caption Reader OFF on reload.
  // Do NOT auto-connect PCM / POST start / unlock on homepage load.
  // User must press START on left-nav Hermes Youtube Caption Reader to hear Hermes.
  // (home player still created above for left-nav START and Stop Cloudy.)
  try {
    if (false) {
      const fetchHome = windowRef?.fetch?.bind?.(windowRef) || fetch;
      const kickHermesLiveHome = async () => {
        try {
          if (isHermesLiveMuted()) return;
          const st = await fetchHome('/api/admin/hermes-live-broadcast', {
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
          }).then((r) => r.json()).catch(() => ({}));
          if (isHermesLiveMuted()) return;
          if (st?.present === false) {
            hermesLiveHome?.paintTranscript?.('HERMES LIVE · key required (ADMIN)');
            return;
          }
          if (!st?.active && !st?.session?.active) {
            try {
              await fetchHome('/api/admin/hermes-live-broadcast/start', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', 'X-GEV-Admin': '1', Accept: 'application/json' },
                body: '{}',
              });
            } catch { /* ignore */ }
          }
          if (isHermesLiveMuted()) return;
          hermesLiveHome?.start?.();
          try { hermesLiveHome?.unlockAudio?.(); } catch { /* ignore */ }
        } catch { /* ignore */ }
      };
      windowRef?.setTimeout?.(() => { void kickHermesLiveHome(); }, 400);
      windowRef?.setTimeout?.(() => { void kickHermesLiveHome(); }, 900);
      windowRef?.setTimeout?.(() => { void kickHermesLiveHome(); }, 4500);
    }
  } catch { /* ignore */ }

  const stopCloudyAll = (reason = 'stop-button') => {
    try { hermesLiveHome?.stop?.(); } catch { /* ignore */ }
    try {
      const request = typeof fetchImpl === 'function'
        ? fetchImpl('/api/admin/hermes-live-broadcast/stop', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'X-GEV-Admin': '1',
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: '{}',
        }).then(async (response) => {
          if (!response?.ok) {
            const payload = await response?.json?.().catch?.(() => ({}));
            throw new Error(payload?.error?.message || `Cloudy server stop failed (${response?.status || 0})`);
          }
          return { ok: true, status: response.status };
        })
        : Promise.resolve({ ok: false, status: 0 });
      windowRef.__gevCloudyStopRequest = request.catch((error) => {
        console.warn('[Cloudy STOP]', error?.message || error);
        return { ok: false, status: 0, error: error?.message || String(error) };
      });
    } catch { /* local shutdown below must still complete */ }

    try { void Promise.resolve(windowRef?.__gevHermesLiveBroadcast?.stop?.()).catch(() => {}); } catch { /* ignore */ }
    try { storage?.setItem?.('gev:cloudy-stopped', '1'); } catch { /* ignore */ }
    try { storage?.setItem?.('gev:auto-pilot-user-stop', '1'); } catch { /* ignore */ }
    try { windowRef.__gevCloudyAskAbort?.abort?.(); } catch { /* ignore */ }
    try { windowRef.__gevCloudyAskAbort = new AbortController(); } catch { /* ignore */ }
    try { api?.abortAsk?.(); } catch { /* ignore */ }
    try { api?.stopConversation?.(); } catch { /* ignore */ }
    try { windowRef?.__gevNous?.abort?.(); } catch { /* ignore */ }
    try { windowRef?.__gevHermesBox?.abort?.(); } catch { /* ignore */ }
    try { storage?.setItem?.('gev:auto-pilot', 'off'); } catch { /* ignore */ }
    try { director?.stop?.(); } catch { /* ignore */ }
    try { windowRef?.__gevAutoPilot?.stop?.(); } catch { /* ignore */ }
    try { windowRef?.__godsEyeView?.googleApiLibrary?.handleCommand?.('/autopilot-google-library', 'off'); } catch { /* ignore */ }
    try { windowRef?.__godsEyeView?.googleApiLibrary?.handleCommand?.('/autopilot-google-maps-weather', 'off'); } catch { /* ignore */ }
    try {
      const lib = windowRef?.__godsEyeView?.googleApiLibrary;
      if (lib?.stopAutopilot) lib.stopAutopilot();
    } catch { /* ignore */ }
    try {
      appendBubble('assistant', text('Cloudy stopped.', 120), { source: reason });
    } catch { /* ignore */ }
    return { ok: true, stopped: true, reason };
  };
  try { api.stopCloudy = stopCloudyAll; } catch { /* ignore */ }
  try { windowRef.__gevStopCloudy = stopCloudyAll; } catch { /* ignore */ }

  const wireStopCloudy = () => {
    const btn = documentRef.getElementById('hermes-box-stop-cloudy');
    if (!btn || btn.dataset.wired === '1') return;
    btn.dataset.wired = '1';
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      stopCloudyAll('stop-button');
    });
  };
  wireStopCloudy();

  return api;
}
