import * as Cesium from 'cesium';
import { StyleManager } from './ui.js';
import { flyToLosAngeles } from './camera.js';
import { guardPhotorealRendering } from './photorealRuntimeGuard.js';
import { DataLayerManager } from './data/manager.js';
import flightsLayer from './data/flights.js';
import militaryFlightsLayer from './data/militaryFlights.js';
import earthquakesLayer from './data/earthquakes.js';
import naturalHazardsLayer from './data/naturalHazards.js';
import satellitesLayer from './data/satellites.js';
import rocketLaunchesLayer from './data/rocketLaunches.js';
import trafficLayer from './data/traffic.js';
import cctvLayer from './data/cctv.js';
import radioLayer from './data/radio.js';
import bikeshareLayer from './data/bikeshare.js';
import aisLiveVesselsLayer from './data/aisLiveVessels.js';
import militaryInstallationsLayer from './data/militaryInstallations.js';
import militaryAwarenessLayer from './data/militaryAwareness.js';
import localDataLayers from './data/localLayers.js';
import publicApiLayers from './data/publicApiLayers.js';
import { LAYER_STATE_REGISTRY } from './data/layerState.js';
import { registerDataCredits } from './data/dataCredits.js';
import { createRainViewerRadar } from './data/rainViewerRadar.js';
import { SceneDirector } from './scenes/director.js';
import { initGevVoiceCommands } from './voice/gevRealtime.js';
import { initNextchat } from './voice/nextchat.js';
import { initYoutubeHomepageInteraction } from './youtubeHomepageInteraction.js';
import { initBroadcastLowerThird } from './broadcastLowerThird.js';
import { initViewMode, initRemoteButtons } from './viewMode.js';
import { initTopLivePlayer } from './topLivePlayer.js';
import { initTalkHeads } from './talkHeads.js';
import { initGevExtensionBridge } from './extensionBridge.js';
import { PUBLIC_COMMAND_REGISTRY } from './youtubePublicCommandPolicy.js';
import { MapStackController } from './mapStackController.js';
import { startSettingsSummaryTicker } from './settingsSummaryTicker.js';
import { initLeftNavAutoscroll } from './leftNavAutoscroll.js';
import { initLeftYtChrome } from './leftYtChrome.js';
import { initLeftCcaiWeatherDesk } from './leftCcaiWeatherDesk.js';
import { initLeftHermesLiveBroadcast } from './leftHermesLiveBroadcast.js';
import { initLeftWatcherControl } from './leftWatcherControl.js';
import { initImageLibrary } from './imageLibrary.js';
import { initHomeVideo, SECONDARY_ROOT_ID } from './homeVideo.js';
import { initScreenshotPlayer } from './screenshotPlayer.js';
import { initTrendingCommentator } from './trendingCommentator.js';
import {
  googleEarthUnavailableReason,
  hasUsableGoogleMapsKey,
  paintOnScreenGoogleCredit,
} from './googleEarth.js';
import { initAnnotations } from './annotations/index.js';
import { initCockpitCloudEffects } from './cockpitCloudEffects.js';
import { initYouTubePanel } from './youtubeLive.js';
import { initAdminConsole } from './adminConsole.js';
import {
  installRenderGovernor,
  getRenderGovernorDiagnostics,
  governorRequestRender,
  holdContinuousRender,
  releaseContinuousRender,
} from './renderGovernor.js';
import { installScopeMask } from './scopeMask.js';
import { initFirstRunExperience } from './firstRunExperience.js';
import {
  classifyCesiumStartupError,
  isWebGLInitializationError,
  probeWebGLCapability,
  showWebGLCompatibilityState,
  validateSceneContext,
} from './webglCapability.js';
import { initWebGLFallback } from './webglFallback.js';
import { isTransientCesiumWorkerImportError } from './cesiumWorkerRecovery.js';
import { captureHermesViewContext, initHermesAgentCard } from './hermesAgentCard.js';
import { initHermesBoxChat } from './hermesBoxChat.js';
import { CLOUDY_HOME_EVENT } from './cloudyHomeLogo.js';
import { createGoogleApiLibrary } from './googleApiLibrary.js';
import { createGoogleSpendKillUi } from './googleSpendKillUi.js';

function publishCloudyHomeState(detail) {
  try {
    document.dispatchEvent(new CustomEvent(CLOUDY_HOME_EVENT, { detail }));
  } catch {
    /* Cloudy is decorative; core globe behavior must not depend on it. */
  }
}

/**
 * GPU capability gate — evaluated at module scope, before ANY startup side
 * effect. The viewer opens network polls, so startup sits behind this verdict:
 * an unsupported browser
 * reaches the compatibility screen having started no timer, no data layer, and
 * no upstream request.
 * @type {{supported: boolean, reason: string|null, contextType: string|null, limits: object}}
 */
const webglCapability = probeWebGLCapability();

async function retryWebGLCapability(initial, {
  attempts = 4,
  delayMs = 250,
} = {}) {
  let result = initial;
  for (let attempt = 0; !result.supported && attempt < attempts; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    result = probeWebGLCapability();
  }
  return result;
}

/**
 * Extract a human-readable error message from any thrown value.
 * Handles Error objects, strings, and plain objects with message/error fields.
 * @param {*} error — caught exception value
 * @returns {string} best-effort error description
 */
function describeError(error) {
  if (!error) return 'Unknown initialization error';
  if (error instanceof Error) {
    if (error.message && error.message.trim()) return error.message.trim();
    return error.name || 'Initialization error';
  }
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (typeof error === 'object') {
    const maybeMessage = String(error.message || error.error || '').trim();
    if (maybeMessage) return maybeMessage;
    try {
      const serialized = JSON.stringify(error);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // ignore serialization error
    }
  }
  return String(error);
}

/** @constant {string} Governor hold owner for 3D Tiles streaming. */
const TILESET_STREAM_HOLD = 'tileset-stream';
const TILESET_BOOTSTRAP_HOLD_MS = 10000;
const STARTUP_WATCHDOG_MS = 15000;

/**
 * Keep frames flowing while a 3D tileset is still streaming.
 *
 * The render governor puts the scene into Cesium's `requestRenderMode` when
 * nothing animates, and in that mode a frame happens only when something asks
 * for one. `Globe` participates in this — its quadtree raises
 * `tileLoadProgressEvent` and the scene keeps rendering while imagery streams
 * — but `Cesium3DTileset` does not: there is not one `requestRender` call in
 * the whole of Cesium's `Cesium3DTileset.js`.
 *
 * A tileset therefore gets whatever frames happen to occur. It fetches
 * `root.json` on its first traversal, and if the scene goes idle before that
 * response lands, the traversal that would request the root's children never
 * runs — one manifest fetch, no child tiles, and a black globe on the shipped
 * default basemap while OSM (a Globe stack) renders normally.
 *
 * Holding continuous render until the tileset reports itself loaded closes
 * that. The hold is released as soon as streaming settles, so an idle
 * photoreal scene still costs nothing.
 *
 * @param {object} tileset - The Cesium3DTileset just added to the scene.
 * @returns {void}
 */
function keepTilesetStreaming(tileset) {
  if (!tileset) return;
  let bootstrapComplete = false;
  let tilesPending = true;
  // Held from the moment it is added: the first traversal has not run yet, so
  // "no pending requests" does not yet mean "nothing to load".
  holdContinuousRender(TILESET_STREAM_HOLD);
  // Google root.json can finish during one frame and briefly report no pending
  // work before the next traversal selects its descendants. Releasing here
  // deadlocks request-render mode at exactly "root fetched, zero child tiles".
  // Keep traversal alive through a bounded bootstrap window.
  setTimeout(() => {
    bootstrapComplete = true;
    if (!tilesPending) releaseContinuousRender(TILESET_STREAM_HOLD);
  }, TILESET_BOOTSTRAP_HOLD_MS);
  tileset.allTilesLoaded?.addEventListener?.(() => {
    tilesPending = false;
    if (bootstrapComplete) releaseContinuousRender(TILESET_STREAM_HOLD);
  });
  // Re-arm whenever the camera moves somewhere new and streaming resumes.
  tileset.loadProgress?.addEventListener?.((pendingRequests, tilesProcessing) => {
    tilesPending = (pendingRequests || 0) + (tilesProcessing || 0) > 0;
    if (tilesPending) {
      holdContinuousRender(TILESET_STREAM_HOLD);
    } else if (bootstrapComplete) {
      releaseContinuousRender(TILESET_STREAM_HOLD);
    }
  });
}

/**
 * Report a terminal GPU incompatibility exactly once, naming the stage that
 * caught it and the numbers it rejected. The compatibility screen tells the
 * user what to do; this line is what makes a support report actionable —
 * "unsupported browser" alone never says which limit was wrong.
 * @param {'probe'|'cesium-context'|'render'} stage - Where it was detected.
 * @param {string} reason - A `WEBGL_COMPATIBILITY_REASONS` value.
 * @param {object} [limits] - The observed values, for the report.
 * @returns {void}
 */
function reportGpuIncompatibility(stage, reason, limits) {
  const diagnostics = { stage, reason, limits: limits || null };
  // Readable by a support script without reproducing the console.
  window.__gevGpuCompatibility = diagnostics;
  console.warn(`[GPU] 3D globe unavailable (${reason}, detected at ${stage})`, limits || '');
}

/**
 * CLOUD COMPUTER AI.COM — Main Entry Point
 * Initializes CesiumJS with Google Photorealistic 3D Tiles,
 * style system, intelligence HUD, location presets, and share links.
 */
const youtubePanel = initYouTubePanel();
// The ADMIN console is deliberately outside the WebGL gate: an operator must be
// able to sign in and drive the plugin builder even on a machine that cannot
// render the globe at all.
const adminConsole = initAdminConsole();
// Chat chrome is in index.html; wiring mounts outside the WebGL gate so a
// headless / no-GPU load still has the composer. Voice attaches after globe init.
const nextchat = initNextchat({ commandRegistry: PUBLIC_COMMAND_REGISTRY });

// Apply the saved ADMIN logo before Cloudy claims the compact Hermes image.
// The controller captures that applied URL as its emergency asset fallback.
let imageLibrary = null;
try { imageLibrary = initImageLibrary(document); }
catch (err) { console.warn('[image-library]', err); }
void imageLibrary;
const hermesAgentCard = initHermesAgentCard();
const hermesBoxChat = initHermesBoxChat();
void hermesBoxChat;
// GEV_AP_MISSING_DIRECTOR_RELOAD_V1: when HMR/OOM drops hermesBoxChat, in-director
// stall/sess watchdogs die with it (hasAp=false, sess=on). Soft-reload after ~90s.
try {
  if (!window.__gevApMissingDirectorWatch) {
    window.__gevApMissingDirectorWatch = 1;
    let missingSince = 0;
    window.setInterval(() => {
      try {
        const sess = window.sessionStorage?.getItem?.('gev:auto-pilot');
        if (sess !== 'on') { missingSince = 0; return; }
        if (window.__gevAutoPilot) { missingSince = 0; return; }
        const now = Date.now();
        if (!missingSince) missingSince = now;
        if (now - missingSince < 90000) return;
        const key = 'gev:ap-missing-reload-at';
        const last = Number(window.sessionStorage.getItem(key) || 0);
        if (last && now - last < 300000) return; // at most once / 5 min
        window.sessionStorage.setItem(key, String(now));
        const u = new URL(window.location.href);
        u.searchParams.set('owboot', String(now));
        window.location.replace(u.toString());
      } catch { /* ignore */ }
    }, 15000);
  }
} catch { /* ignore */ }

const broadcastLowerThird = initBroadcastLowerThird();
void broadcastLowerThird;
const viewMode = initViewMode();
void viewMode;
try { initScreenshotPlayer(document); }
catch (err) { console.warn('[screenshot-player]', err); }
const youtubeHomepageInteraction = initYoutubeHomepageInteraction({
  nextchat,
  getViewContext: async () => {
    const runner = window.__godsEyeView?.voiceCommands?.runner;
    const actionState = typeof runner === 'function'
      ? await runner('get_current_view_state', {}).catch(() => null)
      : null;
    return {
      ...(actionState?.ok === false ? {} : actionState || {}),
      ...await captureHermesViewContext(),
    };
  },
});
const extensionBridge = initGevExtensionBridge({ nextchat });

async function init() {
  const loadingScreen = document.getElementById('loading-screen');
  const loaderStatus = loadingScreen.querySelector('.loader-status');
  const activeWebglCapability = webglCapability.supported
    ? webglCapability
    : await retryWebGLCapability(webglCapability);

  if (!activeWebglCapability.supported) {
    reportGpuIncompatibility('probe', activeWebglCapability.reason, activeWebglCapability.limits);
    initWebGLFallback({
      loadingScreen,
      loaderStatus,
      reason: activeWebglCapability.reason,
    });
    showWebGLCompatibilityState({
      loadingScreen,
      loaderStatus,
      reason: activeWebglCapability.reason,
    });
    loadingScreen.classList.add('hidden');
    return;
  }

  // Past the gate: decorative animation timers may start.

  let viewer = null;
  let startupWatchdog = null;
  let startupFallbackShown = false;
  const clearStartupWatchdog = () => {
    if (startupWatchdog == null) return;
    clearTimeout(startupWatchdog);
    startupWatchdog = null;
  };
  const showStartupFallback = (reason) => {
    if (startupFallbackShown) return;
    startupFallbackShown = true;
    clearStartupWatchdog();
    try { initLeftNavAutoscroll(document); } catch (err) { console.warn('[left-nav-autoscroll]', err); }
    try { initLeftYtChrome(document); } catch (err) { console.warn('[left-yt-chrome]', err); }
    try { initRemoteButtons({ document, controller: viewMode }); } catch (err) { console.warn('[remote]', err); }
    try { initTopLivePlayer({ document }); } catch (err) { console.warn('[top-live]', err); }
    try { initTalkHeads({ document }); } catch (err) { console.warn('[talk-heads]', err); }
    try { initLeftCcaiWeatherDesk(document); } catch (err) { console.warn('[left-ccai-weather-desk]', err); }
    try { initLeftWatcherControl(document); } catch (err) { console.warn('[left-watcher]', err); }
    try { initLeftHermesLiveBroadcast(document); } catch (err) { console.warn('[left-hermes-live]', err); }
     try { initHomeVideo(document, { muted: true }); } catch (err) { console.warn('[home-video]', err); }
     try { initTrendingCommentator(document); }
     catch (err) { console.warn('[split-view]', err); }
     try { initHomeVideo(document, { rootId: SECONDARY_ROOT_ID, muted: true, primary: false }); }
     catch (err) { console.warn('[video-player-2]', err); }
    try { startSettingsSummaryTicker(); } catch (err) { console.warn('[settings-summary-ticker]', err); }
    try { viewer?.destroy?.(); } catch (destroyError) {
      console.warn('[Init] Partial viewer cleanup failed:', destroyError);
    }
    document.getElementById('cesiumContainer')?.replaceChildren();
    initWebGLFallback({
      loadingScreen,
      loaderStatus,
      reason,
    });
  };

  try {
    loaderStatus.textContent = 'Configuring viewer...';

    // Set Cesium Ion token for World Terrain
    const cesiumToken = import.meta.env.CESIUM_ION_TOKEN;
    if (cesiumToken) {
      Cesium.Ion.defaultAccessToken = cesiumToken;
    }

    // Google Maps key for Photorealistic 3D Tiles (Google Earth). A missing
    // key is KEY REQUIRED, not a hard abort — OSM remains available.
    const googleApiKey = String(import.meta.env.GOOGLE_MAPS_API_KEY || '').trim();
    const googleKeyPresent = hasUsableGoogleMapsKey(googleApiKey);
    if (googleKeyPresent) {
      Cesium.GoogleMaps.defaultApiKey = googleApiKey;
    }
    window.__GOOGLE_MAPS_API_KEY__ = googleKeyPresent ? googleApiKey : '';

    // Create the Cesium viewer with minimal chrome
    try {
      viewer = new Cesium.Viewer('cesiumContainer', {
        // The viewer's own context can report different limits from the
        // throwaway probe context. Keep Cesium's animation loop paused until
        // that real context has been validated below; otherwise its first
        // requestAnimationFrame can enter Scene.render with zeroed limits.
        useDefaultRenderLoop: false,
        // Cesium's default overlay ("An error occurred while rendering.
        // Rendering has stopped.") covers the globe after a transient worker
        // import. We recover in renderError; do not leave that panel up.
        showRenderLoopErrors: false,
        timeline: false,
        animation: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        vrButton: false,
        selectionIndicator: false,
        infoBox: false,
        baseLayer: false,
        // Visible attribution container — Google Maps / 3D Tiles credits are
        // required by Google's Terms of Service, so they must be shown (styled
        // subtly via #cesium-credits). The credit line stays visible in
        // clean-view AND recording modes too (ToS requires attribution while the
        // content is displayed — those are the exact modes used to record
        // demos), including the "Data attribution" link that opens the per-layer
        // license popover.
        creditContainer: (() => {
          const el = document.createElement('div');
          el.id = 'cesium-credits';
          document.body.appendChild(el);
          return el;
        })(),
        msaaSamples: 4,
        contextOptions: {
          webgl: {
            preserveDrawingBuffer: true,
          },
        },
      });
    } catch (viewerError) {
      // Every equivalent Cesium GPU capability failure collapses into the one
      // compatibility state — the operator's action is the same for all of them
      // — but the copy still names which limit Cesium actually rejected.
      if (!isWebGLInitializationError(viewerError)) throw viewerError;
      document.getElementById('cesiumContainer')?.replaceChildren();
      initWebGLFallback({
        loadingScreen,
        loaderStatus,
        reason: classifyCesiumStartupError(viewerError),
      });
      showWebGLCompatibilityState({
        loadingScreen,
        loaderStatus,
        reason: classifyCesiumStartupError(viewerError),
      });
      loadingScreen.classList.add('hidden');
      return;
    }

    // The probe above tested a throwaway canvas. Validate the viewer's actual
    // WebGL context before the first frame and before any data layer or poll.
    // Cesium.ContextLimits is the renderer-consumed singleton. If it remains at
    // its zero initializer while this canvas is healthy, validation reconciles
    // that exact writable singleton from the live context and verifies it
    // before allowing the first frame.
    const sceneContext = validateSceneContext(viewer.scene, Cesium.ContextLimits);
    if (sceneContext.reason) {
      reportGpuIncompatibility(sceneContext.source, sceneContext.reason, sceneContext.limits);
      try { viewer.destroy(); } catch { /* nothing usable to tear down */ }
      document.getElementById('cesiumContainer')?.replaceChildren();
      initWebGLFallback({
        loadingScreen,
        loaderStatus,
        reason: sceneContext.reason,
      });
      showWebGLCompatibilityState({
        loadingScreen,
        loaderStatus,
        reason: sceneContext.reason,
      });
      loadingScreen.classList.add('hidden');
      return;
    }

    // Backstop: a limit that only goes bad once rendering starts (a lost
    // context mid-session) surfaces here instead of as a repeating uncaught
    // error. Cesium has already stopped its render loop by this point.
    let workerImportRecoveryAttempts = 0;
    const dismissCesiumErrorPanel = () => {
      const panel = viewer?.cesiumWidget?.container?.querySelector?.('.cesium-widget-errorPanel');
      if (panel) panel.remove();
    };
    viewer.scene.postRender.addEventListener(() => {
      workerImportRecoveryAttempts = 0;
    });
    viewer.scene.renderError.addEventListener((_scene, renderError) => {
      dismissCesiumErrorPanel();
      if (isWebGLInitializationError(renderError)) {
        // Cesium normally stops its loop after a render error, but set the flag
        // synchronously as well so no queued frame can repeat the failure.
        viewer.useDefaultRenderLoop = false;
        clearStartupWatchdog();
        reportGpuIncompatibility('render', classifyCesiumStartupError(renderError), {
          message: describeError(renderError),
        });
        showWebGLCompatibilityState({
          loadingScreen,
          loaderStatus,
          reason: classifyCesiumStartupError(renderError),
        });
        return;
      }

      if (!isTransientCesiumWorkerImportError(renderError)) {
        viewer.useDefaultRenderLoop = true;
        return;
      }
      workerImportRecoveryAttempts += 1;
      const attempt = workerImportRecoveryAttempts;
      console.warn(`[Cesium] Geometry worker import was interrupted; resuming render loop (${attempt}).`);
      // CesiumWidget disables its loop after raising renderError. Resume on a
      // later task, once that catch path has completed and the preview proxy
      // has had a chance to reconnect.
      setTimeout(() => {
        if (viewer.isDestroyed?.()) return;
        viewer.useDefaultRenderLoop = true;
        viewer.scene.requestRender();
      }, 1200 * attempt);
    });

    // The throwaway probe and the viewer's real context have both passed, and
    // the render-error backstop is installed. Only now may frames begin.
    viewer.useDefaultRenderLoop = true;
    // Bound the remaining bootstrap so a stalled external tileset or map-stack
    // request cannot leave the entire interface behind the loading screen.
    startupWatchdog = setTimeout(() => {
      console.error(`[Init] Startup exceeded ${STARTUP_WATCHDOG_MS}ms; continuing in 2D fallback mode.`);
      showStartupFallback('startup-timeout');
    }, STARTUP_WATCHDOG_MS);

    // Cap the default render loop at 60 fps. Cesium's loop otherwise runs at
    // the display's refresh rate — 120 Hz on ProMotion panels — doubling GPU
    // and CPU burn for zero visual benefit in a map app whose animation
    // cadences (poll interpolation, trail fades, style crossfades) are all
    // designed against wall-clock time, not frame count. Measured on the
    // 2026-08-05 perf investigation as a strict halving of idle burn on
    // 120 Hz hardware; a no-op on 60 Hz displays. (perf item 2)
    viewer.targetFrameRate = 60;

    // Register per-layer data attribution into the "Data attribution" popover.
    // Required by each source's license (ODbL, CC BY-NC-SA, NASA FIRMS, etc.);
    // strings are verbatim from DATA_SOURCES.md. Static + always-present in the
    // expandable bottom-left credit lightbox (showOnScreen=false), so they never
    // clutter the on-globe attribution line.
    registerDataCredits(viewer);

    // Keep a sky behind Google 3D Tiles, but soften Cesium's high-intensity
    // default atmosphere. With the globe hidden its bright limb otherwise
    // reads as a hard cyan seam where distant photoreal tiles meet the sky.
    viewer.scene.skyAtmosphere.show = true;
    viewer.scene.skyAtmosphere.atmosphereLightIntensity = 18;
    viewer.scene.skyAtmosphere.saturationShift = -0.12;
    viewer.scene.skyAtmosphere.brightnessShift = -0.08;

    let tileset = null;
    let googleEarthLoadError = null;
    if (!googleKeyPresent) {
      loaderStatus.textContent = 'GOOGLE_MAPS_API_KEY not set. Continuing without Google Earth...';
      viewer.scene.globe.show = true;
    try {
      const sscc = viewer.scene.screenSpaceCameraController;
      if (sscc) {
        sscc.minimumZoomDistance = 550;
        sscc.maximumZoomDistance = 26000000;
      }
    } catch { /* zoom stops are best-effort */ }

    } else {
      // Hide Cesium's default globe — Google Photorealistic 3D Tiles provide their own
      // globe at all LODs (street level → orbital). The default globe's 2D imagery
      // clips through 3D tile buildings at close range.
      viewer.scene.globe.show = false;
      loaderStatus.textContent = 'Loading Google 3D Tiles...';
      try {
        tileset = await Cesium.createGooglePhotorealistic3DTileset({
          key: googleApiKey,
          onlyUsingWithGoogleGeocoder: true,
        });
        if (startupFallbackShown) return;
        viewer.scene.primitives.add(tileset);
        keepTilesetStreaming(tileset);
        // Google Maps Platform ToS: keep Google attribution on screen while
        // Photorealistic 3D Tiles are the visible Earth.
        viewer.creditDisplay?.addDefaultCredit?.(new Cesium.Credit(
          '<a href="https://www.google.com/maps" target="_blank" rel="noopener">Google</a>',
          true,
        ));
        paintOnScreenGoogleCredit(document.getElementById('cesium-credits'), { visible: true });
        // NOTE: Cesium World Terrain intentionally disabled — conflicts with Google 3D Tiles at high zoom.
        // Google Photorealistic 3D Tiles provide their own terrain/elevation.
        viewer.scene.globe.show = false;
      } catch (tileError) {
        console.warn('[Init] Google 3D Tiles unavailable, falling back to Cesium globe:', tileError);
        googleEarthLoadError = describeError(tileError);
        loaderStatus.textContent = `Google 3D Tiles unavailable (${googleEarthLoadError}). Continuing in fallback mode...`;
        viewer.scene.globe.show = true;
      }
    }

    loaderStatus.textContent = 'Initializing systems...';

    const mapStackController = new MapStackController(viewer, {
      googleTileset: tileset,
      cesiumToken,
      photorealUnavailableReason: tileset
        ? ''
        : googleEarthUnavailableReason({
          keyPresent: googleKeyPresent,
          loadError: googleEarthLoadError,
        }),
      initialStack: tileset ? 'photoreal' : 'osm',
      // Task 5 (height-datum fix): rebroadcast stack changes as a window
      // CustomEvent so data layers (CCTV per-regime ground resolution) can
      // react without coupling MapStackController to layer modules. Fires on
      // 'switching'/'ready'/'error'; listeners derive the surface regime from
      // live scene state, so intermediate emissions are harmless.
      onChange: (state) => {
        window.dispatchEvent(new CustomEvent('gev:map-stack-changed', { detail: state }));
      },
      onError: (message) => console.warn('[MapStack]', message),
    });
    await mapStackController.setStack(tileset ? 'photoreal' : 'osm', { silent: true });
    if (startupFallbackShown) return;
    guardPhotorealRendering({
      tileset,
      mapStackController,
      viewer,
      onFallback: () => {
        loaderStatus.textContent = 'Google 3D unavailable. Showing a visible map instead.';
      },
    });

    // Initialize the style manager (post-processing, HUD, locations, share links)
    const styleManager = new StyleManager(viewer, { mapStackController });
    // The previous multi-canvas weather compositor remains disabled. Cockpit
    // clouds use a separate, capped low-resolution GPU pass that never attaches
    // Cesium fog or post-process stages and is fully stopped in map mode.
    const weatherEffects = null;
    const cockpitCloudEffects = initCockpitCloudEffects(viewer);

    // Free live weather radar (RainViewer) — Fox Weather competitor desk.
    const rainViewerRadar = createRainViewerRadar({ viewer });
    try { window.__gevRainViewer = rainViewerRadar; } catch { /* ignore */ }

    // Startup precedence: explicit share, then local reload snapshot, then LA.
    if (!styleManager.hasRestoredState) {
      loaderStatus.textContent = 'Opening Google 3D above Los Angeles, CA...';
      flyToLosAngeles(viewer);
    } else {
      loaderStatus.textContent = styleManager.hasShareState
        ? 'Restoring shared view...'
        : 'Restoring your last view...';
    }

    // Initialize data layer manager
    const dataManager = new DataLayerManager(viewer, {
      allowQaRegistration: import.meta.env.DEV,
    });
    dataManager.register(flightsLayer);
    dataManager.register(militaryFlightsLayer);
    dataManager.register(earthquakesLayer);
    dataManager.register(naturalHazardsLayer);
    dataManager.register(satellitesLayer);
    dataManager.register(rocketLaunchesLayer);
    rocketLaunchesLayer.attachDataManager(dataManager);
    dataManager.register(trafficLayer);
    dataManager.register(cctvLayer);
    dataManager.register(radioLayer);
    dataManager.register(bikeshareLayer);
    dataManager.register(aisLiveVesselsLayer);
    dataManager.register(militaryInstallationsLayer);
    dataManager.register(militaryAwarenessLayer);
    militaryAwarenessLayer.attachDataManager(dataManager);
    for (const layer of localDataLayers) {
      dataManager.register(layer);
    }
    for (const layer of publicApiLayers) {
      dataManager.register(layer);
    }
    // Restoration starts only after the complete production registry is sealed.
    dataManager.finalizeRegistrations(LAYER_STATE_REGISTRY);
    dataManager.subscribe((change = {}) => {
      const explicit = ['user', 'voice', 'tool'].includes(String(change.origin || ''));
      if (!explicit) return;
      if (['visibility-blocked', 'visibility-failed'].includes(change.type)) {
        publishCloudyHomeState({
          source: 'alert',
          state: 'warning',
          expression: 'hazard',
          layerId: change.layerId,
          text: change.error?.message || change.reason || '',
        });
        return;
      }
      if (change.type !== 'visibility' || change.enabled !== true) return;
      const alertLayer = ['natural-hazards', 'nws-alerts'].includes(String(change.layerId || ''));
      publishCloudyHomeState({
        source: alertLayer ? 'alert' : 'map',
        state: alertLayer ? 'warning' : 'layer-enabled',
        layerId: change.layerId,
      });
    });
    if (import.meta.env.DEV) {
      window.__gevQaRegisterLayer = (targetManager, layerModule) => {
        if (targetManager !== dataManager) throw new Error('QA layer manager mismatch');
        return dataManager.registerForQa(layerModule);
      };
      window.__gevQaUnregisterLayer = (targetManager, layerId) => {
        if (targetManager !== dataManager) throw new Error('QA layer manager mismatch');
        return dataManager.unregisterForQa(layerId);
      };
    }
    dataManager.buildTogglePanel(document.getElementById('data-toggles'));
    styleManager.attachDataManager(dataManager);

    // Initialize deterministic scene playback for social clip capture
    const sceneDirector = new SceneDirector(viewer, styleManager, dataManager);

    // Initialize the voice "whiteboard" annotation engine (world-space renderer)
    const annotations = initAnnotations({ viewer, tileset });

    // Keep startup chrome truthful: a share is not restored until camera,
    // visual/map/panel lanes, and every requested layer have terminated.
    void Promise.all([
      Promise.race([
        styleManager.initialRestorePromise,
        new Promise((resolve) => setTimeout(
          () => resolve({ status: 'timed-out' }),
          12_000,
        )),
      ]),
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]).finally(() => {
      loadingScreen.classList.add('hidden');
      // Reveal only after the loading cover has yielded. transitionend can be
      // absent under reduced motion, so a bounded fallback makes this reliable.
      let firstRunRevealed = false;
      const revealFirstRun = () => {
        if (firstRunRevealed) return;
        firstRunRevealed = true;
        // dataManager is passed explicitly: the globe missions enable bundled
        // keyless layers through it, and reaching for styleManager._dataManager
        // would make a private field part of this feature's contract.
        initFirstRunExperience({
          styleManager,
          dataManager,
          hasRestoredState: styleManager.hasRestoredState,
        });
      };
      loadingScreen.addEventListener('transitionend', revealFirstRun, { once: true });
      setTimeout(revealFirstRun, 900);
    });

    // Expose for debugging
    // Idle render governor: flips the scene into requestRenderMode whenever
    // nothing animates per frame. Installed AFTER every module above has had
    // its chance to register pre-install holds. (perf wave 2)
    installRenderGovernor(viewer);

    // The explicit scope mask replaces the emergent six-pass artifact —
    // see src/scopeMask.js. Installed before the UI so the DISPLAY-rail
    // toggle finds it live.
    installScopeMask(viewer);

    // The follow camera recomputes the tracked target's dead-reckon position
    // every frame — tracking anything is a per-frame animation. (perf wave 2)
    viewer.trackedEntityChanged.addEventListener(() => {
      if (viewer.trackedEntity) holdContinuousRender('tracked-entity');
      else releaseContinuousRender('tracked-entity');
      publishCloudyHomeState({
        source: 'map',
        state: viewer.trackedEntity ? 'tracking' : 'clear',
        trackedEntity: Boolean(viewer.trackedEntity),
        persistent: Boolean(viewer.trackedEntity),
        text: viewer.trackedEntity?.name || viewer.trackedEntity?.id || '',
      });
    });

    // Hidden-state suspension (perf wave 2): when the window/tab is hidden,
    // stop the default render loop outright — a hidden canvas repaints for
    // nobody, and browser rAF throttling still lets throttled frames burn
    // GPU. Holder/data state is untouched, so return is seamless: restore
    // the loop, refresh the one DOM surface we gated, render a frame.
    const syncVisibilitySuspension = () => {
      const hidden = document.hidden;
      viewer.useDefaultRenderLoop = !hidden;
      cockpitCloudEffects?.setSuspended?.(hidden);
      if (!hidden) {
        if (dataManager._panelRefreshPendingOnVisible) {
          dataManager._panelRefreshPendingOnVisible = false;
          dataManager._refreshTogglePanel();
        }
        governorRequestRender('visibility-restore');
      }
    };
    document.addEventListener('visibilitychange', syncVisibilitySuspension);
    // Apply the CURRENT state too — bootstrap can complete while the tab is
    // already hidden, and waiting for the next transition would leave the
    // loop burning behind a hidden tab. (perf wave 2 fix)
    syncVisibilitySuspension();

    window.__godsEyeView = {
      viewer,
      styleManager,
      tileset,
      googleApiKey: googleKeyPresent ? googleApiKey : '',
      googleEarthLoadError,
      dataManager,
      sceneDirector,
      mapStackController,
      annotations,
      weatherEffects,
      cockpitCloudEffects,
      youtubePanel,
      youtubeHomepageInteraction,
      adminConsole,
      extensionBridge,
      hermesAgentCard,
      hermesBoxChat,
      getRenderGovernorDiagnostics,
      requestRender: governorRequestRender,
    };
    window.__godsEyeView.googleSpendKill = createGoogleSpendKillUi({ windowRef: window, documentRef: document });
    window.__godsEyeView.googleSpendKill.mount();
    window.__godsEyeView.googleApiLibrary = createGoogleApiLibrary({ windowRef: window, documentRef: document });
    window.__godsEyeView.googleApiLibrary.mount();
    window.__godsEyeView.voiceCommands = initGevVoiceCommands({ viewer, styleManager, dataManager, sceneDirector, annotations });
    window.__godsEyeView.nextchat = nextchat;
    nextchat?.attachVoice(window.__godsEyeView.voiceCommands);
    youtubeHomepageInteraction?.setRunner(window.__godsEyeView.voiceCommands.runner);
    extensionBridge?.setRunner(window.__godsEyeView.voiceCommands.runner);
    youtubePanel?.setActionRunner(window.__godsEyeView.voiceCommands.runner);
    hermesBoxChat?.setRunner?.(window.__godsEyeView.voiceCommands.runner);
    clearStartupWatchdog();
    try { initLeftNavAutoscroll(document); } catch (err) { console.warn('[left-nav-autoscroll]', err); }
    try { initLeftYtChrome(document); } catch (err) { console.warn('[left-yt-chrome]', err); }
    try { initLeftCcaiWeatherDesk(document); } catch (err) { console.warn('[left-ccai-weather-desk]', err); }
    try { initLeftWatcherControl(document); } catch (err) { console.warn('[left-watcher]', err); }
    try { initLeftHermesLiveBroadcast(document); } catch (err) { console.warn('[left-hermes-live]', err); }
     try { initHomeVideo(document, { muted: true }); } catch (err) { console.warn('[home-video]', err); }
     try { initTrendingCommentator(document); }
     catch (err) { console.warn('[split-view]', err); }
     try { initHomeVideo(document, { rootId: SECONDARY_ROOT_ID, muted: true, primary: false }); }
     catch (err) { console.warn('[video-player-2]', err); }
    try { startSettingsSummaryTicker(); } catch (err) { console.warn('[settings-summary-ticker]', err); }

  } catch (error) {
    console.error('Cloud Computer AI.com initialization failed:', error);
    const startupError = describeError(error);
    window.__gevStartupError = startupError;
    // Never leave the whole application trapped behind the splash screen.
    // Cesium/data-layer startup can fail independently of the surrounding
    // ADMIN, YouTube, and chat surfaces, so tear down any partial viewer and
    // reveal the supported 2D experience instead of showing an infinite loader.
    showStartupFallback('startup-error');
    console.error(`[Init] GEV interface continued in 2D fallback mode: ${startupError}`);
  }
}

init();
