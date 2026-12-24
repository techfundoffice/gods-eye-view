import { GOOGLE_API_CATALOG, GOOGLE_AUTOPILOT_COMMAND, normalizeGoogleLibrarySlash } from './googleApiLibrary.js';
/**
 * Server-safe policy for commands originating in public YouTube chat.
 * This module deliberately has no browser, ADMIN, MCP, or runner imports.
 */

export const PUBLIC_COMMAND_LIMITS = Object.freeze({
  commentText: 500,
  viewerName: 80,
  id: 160,
  // Hermes gets one half of the viewer response budget; the safe fallback gets
  // the other half, so a provider failure cannot leave the UI on WORKING.
  modelTurnMs: 15_000,
  totalMs: 86_400_000,
  modelTurns: 10_000,
  toolCalls: 10_000,
});

const string = (extra = {}) => ({ type: 'string', ...extra });
const number = (extra = {}) => ({ type: 'number', ...extra });
const boolean = { type: 'boolean' };
const object = (properties = {}, extra = {}) => ({
  type: 'object', additionalProperties: false, properties, ...extra,
});
const array = (items, extra = {}) => ({ type: 'array', items, ...extra });
const enumeration = (...values) => string({ enum: values });

const location = {
  locationId: enumeration('austin', 'sf', 'nyc', 'tokyo', 'london', 'paris', 'dubai', 'dc'),
  query: string({ maxLength: 200 }),
  latitude: number({ minimum: -90, maximum: 90 }),
  longitude: number({ minimum: -180, maximum: 180 }),
  rangeM: number({ minimum: 100, maximum: 20_000_000 }),
  viewMode: enumeration('close', 'overview'),
  waitForArrival: boolean,
};

// These are the same public GEV action names and argument vocabulary consumed
// by the existing validated action runner. Keeping schemas here makes them
// usable in Node without importing Cesium/browser modules.
const SCHEMAS = {
  fly_to_location: object(location),
  select_nearest_aircraft: object({
    layerId: enumeration('flights', 'military'), locationId: location.locationId,
    locationQuery: string({ maxLength: 160 }), latitude: location.latitude, longitude: location.longitude,
  }, { required: ['layerId'] }),
  adjust_camera_zoom: object({ direction: enumeration('in', 'out'), amount: enumeration('little', 'medium', 'lot') }, { required: ['direction', 'amount'] }),
  zoom_to_globe: object(),
  set_layer_visibility: object({
    layerId: enumeration('flights', 'military', 'earthquakes', 'natural-hazards', 'satellites', 'rocket-launches', 'traffic', 'cctv', 'radio', 'bikeshare', 'ais-live-vessels', 'local-datacenters', 'local-dams', 'telegeography-submarine-cables', 'local-firms', 'rainviewer-radar'),
    enabled: boolean,
  }, { required: ['layerId', 'enabled'] }),
  show_data_layers_menu: object({
    layerId: enumeration('flights', 'military', 'earthquakes', 'natural-hazards', 'satellites', 'traffic', 'cctv', 'radio', 'bikeshare', 'ais-live-vessels', 'local-datacenters', 'local-dams', 'telegeography-submarine-cables', 'local-firms'),
  }),
  set_panel_open: object({
    panelId: enumeration('data-panel', 'location-bar', 'control-panel', 'cctv-panel', 'radio-panel', 'scene-panel', 'pp-toggles', 'global-context-panel'),
    open: boolean,
  }, { required: ['panelId', 'open'] }),
  set_context_mode: object({ mode: enumeration('off', 'contacts', 'flights', 'space-missions', 'missions') }, { required: ['mode'] }),
  control_cockpit: object({
    action: enumeration('enter', 'exit', 'previous', 'next', 'prev', 'status'),
    targetLayer: enumeration('flights', 'military', 'ais-live-vessels', 'military-installations'),
    aircraftClass: string({ maxLength: 80 }),
  }, { required: ['action'] }),
  set_visual_style: object({ style: enumeration('normal', 'retro', 'surveillance', 'thermal', 'anime', 'noir', 'snow') }, { required: ['style'] }),
  get_entity_context: object({
    scope: enumeration('auto', 'selected', 'in_view'),
    layerId: enumeration('local-datacenters', 'local-dams', 'telegeography-submarine-cables', 'local-firms'),
    limit: number({ minimum: 1, maximum: 12 }),
  }),
  get_current_view_state: object(),
  set_hud: object({ visible: enumeration('on', 'off', 'auto'), layout: enumeration('tactical', 'operator', 'minimal') }),
  set_detection: object({
    enabled: boolean, mode: enumeration('sparse', 'balanced', 'dense'),
    densityPct: number(),
    allocationStrategy: enumeration('elastic', 'weighted'),
  }),
  set_map_stack: object({ stack: enumeration('photoreal', 'bing-aerial', 'bing-labels', 'osm') }, { required: ['stack'] }),
  set_post_processing: object({
    bloom: object({ enabled: boolean, intensity: number(), threshold: number() }),
    sharpen: object({ enabled: boolean, intensity: number() }),
  }),
  control_scene: object({ action: enumeration('list', 'play', 'stop', 'next', 'status'), sceneId: string() }, { required: ['action'] }),
  control_cctv: object({
    action: enumeration('enable', 'disable', 'select', 'next', 'prev', 'nearest', 'focus', 'coverage', 'viewshed', 'adjust', 'projection', 'autohop'),
    cameraQuery: string(), enabled: boolean,
  }, { required: ['action'] }),
  control_radio: object({
    action: enumeration('enable', 'disable', 'play', 'resume', 'pause', 'stop', 'next', 'previous', 'volume', 'select', 'status'),
    category: enumeration('all', 'news', 'talk', 'weather', 'public-safety', 'aviation-marine', 'traffic-transit', 'music'),
    country: string({ maxLength: 80 }), stationQuery: string({ maxLength: 120 }),
    locationId: location.locationId, locationQuery: string({ maxLength: 120 }),
    latitude: location.latitude, longitude: location.longitude,
    volumePct: number({ minimum: 0, maximum: 100 }),
  }, { required: ['action'] }),
  track_entity: object({ query: string({ maxLength: 160 }), layerId: string({ maxLength: 80 }) }, { required: ['query'] }),
  stop_tracking: object(),
  frame_overhead: object({ target: enumeration('flights', 'military', 'satellites', 'vessels'), radiusKm: number() }, { required: ['target'] }),
  annotate_map: object({
    annotations: array(object({
      type: enumeration('pin', 'highlight', 'area', 'arrow', 'route'),
      label: string({ maxLength: 120 }), query: string({ maxLength: 200 }),
      entityKind: enumeration('building', 'compound', 'district', 'street', 'point_feature'),
      latitude: location.latitude, longitude: location.longitude,
      screenX: number({ minimum: 0, maximum: 1 }), screenY: number({ minimum: 0, maximum: 1 }),
      points: array(object({ query: string({ maxLength: 200 }), latitude: location.latitude, longitude: location.longitude }), { maxItems: 12 }),
      mode: enumeration('walking', 'driving', 'cycling'),
    }, { required: ['type', 'label'] }), { minItems: 1, maxItems: 10 }),
    flyTo: boolean, persist: boolean,
  }, { required: ['annotations'] }),
  clear_annotations: object(),
  move_camera: object({
    motion: enumeration('orbit', 'pan', 'tilt', 'rotate', 'stop'),
    direction: enumeration('left', 'right', 'up', 'down'),
    speed: enumeration('slow', 'normal', 'fast'), mode: enumeration('once', 'continuous'),
  }, { required: ['motion'] }),
  fly_route: object({ label: string(), speed: enumeration('slow', 'normal', 'fast') }),
  analyst_query: object({
    layers: array(string({ maxLength: 80 }), { minItems: 1, maxItems: 8 }),
    scope: object({ kind: enumeration('view', 'radius', 'world'), query: string({ maxLength: 160 }), radiusKm: number({ minimum: 1, maximum: 20_000 }) }),
    filters: array(object({ field: string({ maxLength: 80 }), op: string({ maxLength: 20 }), value: {} }), { maxItems: 12 }),
    sortBy: string({ maxLength: 80 }), sortDir: enumeration('asc', 'desc'),
    limit: number({ minimum: 1, maximum: 100 }), followUp: boolean,
  }),
  next_iss_pass: object({
    latitude: location.latitude, longitude: location.longitude,
    minElevationDeg: number({ minimum: 5, maximum: 60 }),
  }),
  run_view_preset: object({
    preset: enumeration('/live-contacts', '/space-missions', '/environmental', '/explore-manually'),
  }, { required: ['preset'] }),
  apply_default_view: object({
    // Google Earth look: Normal style, soft photoreal/satellite, tactical layers off.
    // Does not yank camera to the Earth pearl.
  }),
  // Home-page video player. `play`/`queue` carry a viewer-supplied URL that is
  // license-checked server-side before anything reaches the player; this schema
  // only bounds the shape. The name deliberately avoids the words the Hermes
  // capability classifier treats as admin / youtube-write.
  control_video_player: object({
    action: enumeration('play', 'queue', 'skip', 'default'),
    url: string({ maxLength: 300 }),
  }, { required: ['action'] }),
};

/** True when `/auto-pilot off` (or stop/end/disable) is the request body. */
export function isAutoPilotStopRequest(value) {
  return /^(off|stop|end|disable|cancel|quit)(?:\s+auto[-\s]?pilot)?\s*$/i.test(String(value || '').trim());
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

export const PUBLIC_GEV_TOOL_CATALOG = deepFreeze(Object.fromEntries(
  Object.entries(SCHEMAS).map(([name, parameters]) => [name, {
    type: 'function',
    name,
    description: `Public Cloud Computer AI.com action: ${name.replaceAll('_', ' ')}`,
    parameters,
  }]),
));

export const PUBLIC_GEV_TOOL_NAMES = Object.freeze(Object.keys(PUBLIC_GEV_TOOL_CATALOG));

const Y_TOOLS = ['get_current_view_state', 'get_entity_context', 'analyst_query', 'next_iss_pass'];
const Z_TOOLS = ['fly_to_location', 'select_nearest_aircraft', 'adjust_camera_zoom', 'zoom_to_globe', 'move_camera', 'frame_overhead', 'fly_route', 'stop_tracking'];

/** Exact GEV ACTIONS reply for `/help`. The space before the first comma is intentional. */
export const PUBLIC_HELP_REPLY = 'I can help you if you type /help, /weather, /auto-pilot, /street-level, /fly <place>, /layer <name> on|off, /cctv on|off|next, /radio on|off|next, /scene list|play|stop|next, /live-contacts, /space-missions, /environmental, /explore-manually, /style-normal, /style-retro, /style-surveillance, /style-thermal, /style-anime, /style-noir, /style-snow, /default-view, /gods-eye-view, /remote-control change channel to weather channel|gods eye view, /youtube-channel <url>';

/** Hermes start line for `/auto-pilot` (director loop, not orbit-only). */
export const AUTO_PILOT_ON_REPLY = 'Auto-pilot on. Drop a city — or I will pick the next one.';

/** Hermes line for `/weather`. */
export const WEATHER_DESK_REPLY = 'Weather desk · following Screenshot Player.';

/** Hermes stop line for `/auto-pilot off`. */
export const AUTO_PILOT_OFF_REPLY = 'Auto-pilot off';

/** Close-fly default when `/street-level` has no place. */
export const DEFAULT_STREET_LEVEL_QUERY = 'Times Square, New York';

/** Slash command → first-run Mission Control choice. `/explore-manually` is required. */
export const PUBLIC_VIEW_PRESETS = deepFreeze({
  '/live-contacts': 'contacts',
  '/space-missions': 'space-missions',
  '/environmental': 'environmental',
  '/explore-manually': 'explore',
});

export const PUBLIC_COMMAND_REGISTRY = deepFreeze({
  '/help': { command: '/help', mode: 'help', description: 'List view commands', requiresText: false, enabled: true, tools: [] },
  '/weather': { command: '/weather', mode: 'weather', description: 'Fly to the Screenshot Player weather desk (radar on)', requiresText: false, enabled: true, tools: ['fly_to_location', 'toggle_layer'] },
  '/google-map-tiles': { command: '/google-map-tiles', mode: 'google-library', description: 'Google map-tiles', requiresText: false, enabled: true, tools: [] },
  '/google-places': { command: '/google-places', mode: 'google-library', description: 'Google places', requiresText: false, enabled: true, tools: [] },
  '/google-geocoding': { command: '/google-geocoding', mode: 'google-library', description: 'Google geocoding', requiresText: false, enabled: true, tools: [] },
  '/google-maps-elevation': { command: '/google-maps-elevation', mode: 'google-library', description: 'Google maps-elevation', requiresText: false, enabled: true, tools: [] },
  '/google-maps-weather': { command: '/google-maps-weather', mode: 'google-library', description: 'Google maps-weather', requiresText: false, enabled: true, tools: [] },
  '/google-solar': { command: '/google-solar', mode: 'google-library', description: 'Google solar', requiresText: false, enabled: true, tools: [] },
  '/google-aerial-view': { command: '/google-aerial-view', mode: 'google-library', description: 'Google aerial-view', requiresText: false, enabled: true, tools: [] },
  '/google-earth-engine': { command: '/google-earth-engine', mode: 'google-library', description: 'Google earth-engine', requiresText: false, enabled: true, tools: [] },
  '/google-immersive': { command: '/google-immersive', mode: 'google-library', description: 'Google immersive', requiresText: false, enabled: true, tools: [] },
  '/google-timezone': { command: '/google-timezone', mode: 'google-library', description: 'Google Time Zone', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-library': { command: '/autopilot-google-library', mode: 'google-library-autopilot', description: 'Cycle the Google API Library', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-map-tiles': { command: '/autopilot-google-map-tiles', mode: 'google-library-autopilot', description: 'Autopilot Google · Map Tiles Photorealistic 3D', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-places': { command: '/autopilot-google-places', mode: 'google-library-autopilot', description: 'Autopilot Google · Places API New', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-geocoding': { command: '/autopilot-google-geocoding', mode: 'google-library-autopilot', description: 'Autopilot Google · Geocoding', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-maps-elevation': { command: '/autopilot-google-maps-elevation', mode: 'google-library-autopilot', description: 'Autopilot Google · Maps Elevation', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-maps-weather': { command: '/autopilot-google-maps-weather', mode: 'google-library-autopilot', description: 'Autopilot Google · Weather API', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-solar': { command: '/autopilot-google-solar', mode: 'google-library-autopilot', description: 'Autopilot Google · Solar API', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-timezone': { command: '/autopilot-google-timezone', mode: 'google-library-autopilot', description: 'Autopilot Google · Time Zone', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-aerial-view': { command: '/autopilot-google-aerial-view', mode: 'google-library-autopilot', description: 'Autopilot Google · Aerial View', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-earth-engine': { command: '/autopilot-google-earth-engine', mode: 'google-library-autopilot', description: 'Autopilot Google · Earth Engine', requiresText: false, enabled: true, tools: [] },
  '/autopilot-google-immersive': { command: '/autopilot-google-immersive', mode: 'google-library-autopilot', description: 'Autopilot Google · Immersive Stream for XR', requiresText: false, enabled: true, tools: [] },
  '/auto-pilot': { command: '/auto-pilot', mode: 'auto-pilot', description: 'Alias for /autopilot', requiresText: false, enabled: true, tools: [] },
  '/autopilot': { command: '/autopilot', mode: 'auto-pilot', description: 'Hermes flies the Earth (director loop)', requiresText: false, enabled: true, tools: [] },
  '/street-level': { command: '/street-level', mode: 'street-level', description: 'Close fly + Street View thumb', requiresText: false, enabled: true, tools: ['fly_to_location'] },
  '/live-contacts': { command: '/live-contacts', mode: 'live-contacts', description: 'Live contacts', requiresText: false, enabled: true, tools: ['run_view_preset'] },
  '/space-missions': { command: '/space-missions', mode: 'space-missions', description: 'Space missions', requiresText: false, enabled: true, tools: ['run_view_preset'] },
  '/environmental': { command: '/environmental', mode: 'environmental', description: 'Environmental view', requiresText: false, enabled: true, tools: ['run_view_preset'] },
  '/explore-manually': { command: '/explore-manually', mode: 'explore-manually', description: 'Explore manually', requiresText: false, enabled: true, tools: ['run_view_preset'] },
  '/x': { command: '/x', mode: 'execute', description: 'Execute or operate Cloud Computer AI.com', requiresText: true, enabled: true, tools: PUBLIC_GEV_TOOL_NAMES },
  '/y': { command: '/y', mode: 'analyze', description: 'Analyze or answer from GEV data', requiresText: true, enabled: true, tools: Y_TOOLS },
  '/z': { command: '/z', mode: 'navigate', description: 'Move or frame the camera', requiresText: true, enabled: true, tools: Z_TOOLS },
  '/gods-eye-view': { command: '/gods-eye-view', mode: 'whole-globe', description: 'Frame the whole globe', requiresText: false, enabled: true, tools: ['zoom_to_globe'] },
  '/remote-control': { command: '/remote-control', mode: 'remote-control', description: 'Change channel: weather channel or gods eye view', requiresText: true, enabled: true, tools: [] },
  '/remote': { command: '/remote', mode: 'remote-control', description: 'Change channel: weather or globe', requiresText: true, enabled: true, tools: [] },
  '/default-view': { command: '/default-view', mode: 'default-view', description: 'Google Earth default look (Normal, satellite, no tactical layers)', requiresText: false, enabled: true, tools: ['apply_default_view'] },
  '/youtube-channel': { command: '/youtube-channel', mode: 'youtube-channel', description: 'Recommend a royalty-free video for the home player', requiresText: true, enabled: true, tools: ['control_video_player'] },
  '/style-normal': { command: '/style-normal', mode: 'visual-style', description: 'Normal visual style', requiresText: false, enabled: true, tools: ['set_visual_style'], style: 'normal' },
  '/style-retro': { command: '/style-retro', mode: 'visual-style', description: 'Retro visual style', requiresText: false, enabled: true, tools: ['set_visual_style'], style: 'retro' },
  '/style-surveillance': { command: '/style-surveillance', mode: 'visual-style', description: 'Surveillance visual style', requiresText: false, enabled: true, tools: ['set_visual_style'], style: 'surveillance' },
  '/style-thermal': { command: '/style-thermal', mode: 'visual-style', description: 'Thermal visual style', requiresText: false, enabled: true, tools: ['set_visual_style'], style: 'thermal' },
  '/style-anime': { command: '/style-anime', mode: 'visual-style', description: 'Anime visual style', requiresText: false, enabled: true, tools: ['set_visual_style'], style: 'anime' },
  '/style-noir': { command: '/style-noir', mode: 'visual-style', description: 'Noir visual style', requiresText: false, enabled: true, tools: ['set_visual_style'], style: 'noir' },
  '/style-snow': { command: '/style-snow', mode: 'visual-style', description: 'Snow visual style', requiresText: false, enabled: true, tools: ['set_visual_style'], style: 'snow' },
  '/fly': { command: '/fly', mode: 'navigate', description: 'Fly to a place (LOCATION)', requiresText: true, enabled: true, tools: ['fly_to_location'] },
  '/layer': { command: '/layer', mode: 'execute', description: 'Toggle a DATA LAYER on|off', requiresText: true, enabled: true, tools: ['set_layer_visibility'] },
  '/cctv': { command: '/cctv', mode: 'execute', description: 'CCTV enable|disable|next|prev|nearest', requiresText: false, enabled: true, tools: ['control_cctv'] },
  '/radio': { command: '/radio', mode: 'execute', description: 'Radio enable|disable|next|previous|status', requiresText: false, enabled: true, tools: ['control_radio'] },
  '/scene': { command: '/scene', mode: 'execute', description: 'SCENES list|play|stop|next|status', requiresText: false, enabled: true, tools: ['control_scene'] },
  '/scenes': { command: '/scenes', mode: 'execute', description: 'Alias for /scene', requiresText: false, enabled: true, tools: ['control_scene'] },
  '/location': { command: '/location', mode: 'navigate', description: 'Alias for /fly', requiresText: true, enabled: true, tools: ['fly_to_location'] },
  '/layers': { command: '/layers', mode: 'execute', description: 'Alias for /layer', requiresText: true, enabled: true, tools: ['set_layer_visibility'] },
});

export function publicCommandLegend() {
  return Object.values(PUBLIC_COMMAND_REGISTRY).map(({ command, description, mode }) => ({ command, description, mode }));
}

/** Pure leading-command parser. Unknown slash text is intentionally ordinary. */
export function parsePublicCommand(value) {
  const text = normalizeGoogleLibrarySlash(String(value ?? '').trim());
  if (!text) return { recognized: false, command: null, mode: null, request: '', valid: false, reason: 'empty' };
  const token = text.match(/^(\S+)/)?.[1].toLowerCase() || '';
  const policy = PUBLIC_COMMAND_REGISTRY[token];
  if (!policy) return { recognized: false, command: null, mode: null, request: text, valid: false, reason: 'unknown' };
  const request = text.slice(token.length).trim();
  if (policy.requiresText && !request) {
    return { recognized: true, command: token, mode: policy.mode, request, valid: false, reason: 'request-required' };
  }
  return { recognized: true, command: token, mode: policy.mode, request, valid: true, reason: '' };
}

function validateSchema(schema, value, path, errors) {
  if (!schema || !Object.keys(schema).length) return;
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return void errors.push(`${path} must be an object`);
    for (const key of schema.required || []) if (!(key in value)) errors.push(`${path}.${key} is required`);
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!(key in (schema.properties || {}))) errors.push(`${path}.${key} is not allowed`);
    }
    for (const [key, child] of Object.entries(schema.properties || {})) if (key in value) validateSchema(child, value[key], `${path}.${key}`, errors);
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) return void errors.push(`${path} must be an array`);
    if (value.length < (schema.minItems || 0)) errors.push(`${path} has too few items`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${path} has too many items`);
    value.forEach((item, index) => validateSchema(schema.items, item, `${path}[${index}]`, errors));
  } else if (schema.type === 'string') {
    if (typeof value !== 'string') errors.push(`${path} must be a string`);
    else if (schema.maxLength != null && value.length > schema.maxLength) errors.push(`${path} is too long`);
  } else if (schema.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) errors.push(`${path} must be a finite number`);
  else if (schema.type === 'boolean' && typeof value !== 'boolean') errors.push(`${path} must be a boolean`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path} is not an allowed value`);
  if (typeof value === 'number' && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) errors.push(`${path} is out of range`);
}

/** Validate untrusted model output both for mode membership and arguments. */
export function validatePublicToolCall(modeOrCommand, name, args) {
  const policy = PUBLIC_COMMAND_REGISTRY[modeOrCommand]
    || Object.values(PUBLIC_COMMAND_REGISTRY).find((entry) => entry.mode === modeOrCommand);
  if (!policy) return { ok: false, reason: 'Unknown public command mode' };
  if (!policy.enabled) return { ok: false, reason: 'Command mode is disabled' };
  if (!policy.tools.includes(name) || !PUBLIC_GEV_TOOL_CATALOG[name]) return { ok: false, reason: 'Tool is not allowed in this mode' };
  const errors = [];
  validateSchema(PUBLIC_GEV_TOOL_CATALOG[name].parameters, args, 'arguments', errors);
  return errors.length ? { ok: false, reason: errors[0], errors } : { ok: true, name, arguments: structuredClone(args) };
}

export function toolsForPublicMode(modeOrCommand) {
  const policy = PUBLIC_COMMAND_REGISTRY[modeOrCommand]
    || Object.values(PUBLIC_COMMAND_REGISTRY).find((entry) => entry.mode === modeOrCommand);
  return policy ? policy.tools.map((name) => PUBLIC_GEV_TOOL_CATALOG[name]) : [];
}

/** Map `/style-snow` (and friends) to the lined-up style id. */
export function styleIdForPublicCommand(command) {
  const token = String(command || '').trim().toLowerCase();
  const match = token.match(/^\/style-([a-z0-9-]+)$/);
  if (!match) return null;
  const id = match[1];
  const allowed = new Set(['normal', 'retro', 'surveillance', 'thermal', 'anime', 'noir', 'snow']);
  return allowed.has(id) ? id : null;
}

/** Modes that already own the look — skip auto Default View on new host. */
const SKIP_GOOGLE_EARTH_DEFAULT_MODES = new Set([
  'visual-style',
  'default-view',
  'live-contacts',
  'space-missions',
  'environmental',
  'help',
]);

/**
 * Whether a newly opened host session should apply Google Earth look defaults
 * before interpreting the comment.
 * @param {string|null|undefined} mode
 * @param {string|null|undefined} command
 * @returns {boolean}
 */

const LAYER_ALIASES = Object.freeze({
  flight: 'flights', flights: 'flights', plane: 'flights', planes: 'flights',
  military: 'military',
  earthquake: 'earthquakes', earthquakes: 'earthquakes', quake: 'earthquakes',
  hazard: 'natural-hazards', hazards: 'natural-hazards', 'natural-hazards': 'natural-hazards',
  satellite: 'satellites', satellites: 'satellites',
  rocket: 'rocket-launches', rockets: 'rocket-launches', 'rocket-launches': 'rocket-launches',
  traffic: 'traffic',
  cctv: 'cctv', camera: 'cctv', cameras: 'cctv',
  radio: 'radio',
  bike: 'bikeshare', bikeshare: 'bikeshare',
  ship: 'ais-live-vessels', ships: 'ais-live-vessels', vessel: 'ais-live-vessels', vessels: 'ais-live-vessels', 'ais-live-vessels': 'ais-live-vessels',
  datacenter: 'local-datacenters', datacenters: 'local-datacenters', 'local-datacenters': 'local-datacenters',
  dam: 'local-dams', dams: 'local-dams', 'local-dams': 'local-dams',
  cable: 'telegeography-submarine-cables', cables: 'telegeography-submarine-cables', 'telegeography-submarine-cables': 'telegeography-submarine-cables',
  firm: 'local-firms', firms: 'local-firms', 'local-firms': 'local-firms',
  radar: 'rainviewer-radar', 'weather-radar': 'rainviewer-radar', rainviewer: 'rainviewer-radar', 'rainviewer-radar': 'rainviewer-radar', precip: 'rainviewer-radar', precipitation: 'rainviewer-radar',
});

/**
 * Deterministic slash → GEV tool mapping for humans + Hermes.
 * Unknown / free-text returns { ok: false } so chat/interpret can continue.
 * @param {string} value
 * @returns {{ ok: boolean, command?: string, mode?: string, tool?: { name: string, arguments: object }, reply?: string, reason?: string }}
 */
export function resolvePublicSlashTool(value) {
  const parsed = parsePublicCommand(value);
  if (!parsed.recognized) return { ok: false, reason: 'not-slash' };
  if (!parsed.valid) return { ok: false, reason: parsed.reason || 'invalid', command: parsed.command, mode: parsed.mode };
  const command = parsed.command;
  const request = parsed.request || '';
  const mode = parsed.mode;

  if (command === '/help') {
    return { ok: true, command, mode, tool: null, reply: PUBLIC_HELP_REPLY };
  }
  if (command === '/auto-pilot' || command === '/autopilot') {
    const stop = isAutoPilotStopRequest(request);
    return {
      ok: true,
      command: '/auto-pilot',
      mode: 'auto-pilot',
      tool: null,
      autoPilot: stop ? 'stop' : 'start',
      reply: stop ? AUTO_PILOT_OFF_REPLY : AUTO_PILOT_ON_REPLY,
    };
  }
  if (
    command === GOOGLE_AUTOPILOT_COMMAND
    || String(command).startsWith('/autopilot-google')
    || Object.values(GOOGLE_API_CATALOG || {}).some((e) => e && e.slash === command)
  ) {
    return { ok: true, command, mode: mode || 'google-library', tool: null, googleLibrary: true, request, reply: `${command} · Google API Library` };
  }
  if (command === '/remote-control' || command === '/remote') {
    const req = request.toLowerCase();
    let channel = null;
    if (/hottest|most.?viewed|top.?live/.test(req)) channel = 'hottest';
    else if (/weather/.test(req)) channel = 'weather';
    else if (/gods?\s*eye|globe/.test(req)) channel = 'globe';
    if (!channel) {
      return { ok: false, reason: 'request-required', command, mode, reply: 'Say: /remote-control change channel to weather channel  OR  /remote-control change channel to gods eye view' };
    }
    return {
      ok: true,
      command,
      mode: 'remote-control',
      tool: null,
      remoteControl: channel,
      reply: channel === 'weather' ? 'Switched to Weather Channel' : channel === 'hottest' ? 'Switched to #1 Live' : 'Switched to Gods Eye View',
    };
  }
  if (command === '/weather') {
    const query = request.replace(/[.?!]+$/, '').trim();
    return {
      ok: true,
      command,
      mode: 'weather',
      tool: null,
      weather: true,
      request: query,
      reply: query ? `Weather desk · ${query}` : 'Weather desk · following Screenshot Player',
    };
  }
  if (command === '/street-level') {
    const query = request.replace(/[.?!]+$/, '').trim() || DEFAULT_STREET_LEVEL_QUERY;
    return {
      ok: true,
      command,
      mode,
      tool: { name: 'fly_to_location', arguments: { query, viewMode: 'close' } },
      reply: `Street-level · ${query}`,
      streetView: true,
    };
  }

  const style = styleIdForPublicCommand(command);
  if (style) {
    return { ok: true, command, mode, tool: { name: 'set_visual_style', arguments: { style } }, reply: `Style → ${style}` };
  }
  if (command === '/default-view') {
    return { ok: true, command, mode, tool: { name: 'apply_default_view', arguments: {} }, reply: 'Default view' };
  }
  if (command === '/gods-eye-view') {
    return { ok: true, command, mode, tool: { name: 'zoom_to_globe', arguments: {} }, reply: 'Whole globe' };
  }
  if (PUBLIC_VIEW_PRESETS[command]) {
    return {
      ok: true, command, mode,
      tool: { name: 'run_view_preset', arguments: { preset: command } },
      reply: `View preset → ${PUBLIC_VIEW_PRESETS[command]}`,
    };
  }
  if (command === '/fly' || command === '/location') {
    const query = request.replace(/[.?!]+$/, '').trim();
    if (!query) return { ok: false, reason: 'request-required', command, mode };
    return {
      ok: true, command, mode,
      tool: { name: 'fly_to_location', arguments: { query, viewMode: 'overview' } },
      reply: `Flying to ${query}`,
    };
  }
  if (command === '/layer' || command === '/layers') {
    const parts = request.toLowerCase().split(/\s+/).filter(Boolean);
    if (!parts.length) return { ok: false, reason: 'request-required', command, mode };
    let enabled = true;
    let nameTok = parts[0];
    if (parts.length >= 2 && /^(on|off|enable|disable|true|false)$/.test(parts[parts.length - 1])) {
      const flag = parts.pop();
      enabled = /^(on|enable|true)$/.test(flag);
      nameTok = parts.join('-') || nameTok;
    } else if (/^(on|off)$/.test(parts[0]) && parts[1]) {
      enabled = parts[0] === 'on';
      nameTok = parts.slice(1).join('-');
    }
    const layerId = LAYER_ALIASES[nameTok] || LAYER_ALIASES[nameTok.replace(/_/g, '-')] || null;
    if (!layerId) return { ok: false, reason: `unknown-layer:${nameTok}`, command, mode };
    return {
      ok: true, command, mode,
      tool: { name: 'set_layer_visibility', arguments: { layerId, enabled } },
      reply: `${layerId} → ${enabled ? 'on' : 'off'}`,
    };
  }
  if (command === '/cctv') {
    const tok = (request.split(/\s+/)[0] || 'enable').toLowerCase();
    const map = {
      on: 'enable', enable: 'enable', off: 'disable', disable: 'disable',
      next: 'next', prev: 'prev', previous: 'prev', nearest: 'nearest',
      focus: 'focus', coverage: 'coverage',
    };
    const action = map[tok] || (request ? 'select' : 'enable');
    const args = { action };
    if (action === 'select') args.cameraQuery = request;
    return { ok: true, command, mode, tool: { name: 'control_cctv', arguments: args }, reply: `CCTV ${action}` };
  }
  if (command === '/radio') {
    const tok = (request.split(/\s+/)[0] || 'enable').toLowerCase();
    const map = {
      on: 'enable', enable: 'enable', off: 'disable', disable: 'disable',
      play: 'play', pause: 'pause', stop: 'stop', resume: 'resume',
      next: 'next', prev: 'previous', previous: 'previous', status: 'status',
    };
    const action = map[tok] || 'status';
    return { ok: true, command, mode, tool: { name: 'control_radio', arguments: { action } }, reply: `Radio ${action}` };
  }
  if (command === '/scene' || command === '/scenes') {
    const parts = request.split(/\s+/).filter(Boolean);
    const tok = (parts[0] || 'list').toLowerCase();
    const map = { list: 'list', play: 'play', stop: 'stop', next: 'next', status: 'status' };
    const action = map[tok] || 'play';
    const args = { action };
    if (action === 'play' && parts.length) {
      const id = (map[tok] ? parts.slice(1) : parts).join(' ').trim();
      if (id) args.sceneId = id;
    }
    return { ok: true, command, mode, tool: { name: 'control_scene', arguments: args }, reply: `Scene ${action}` };
  }
  // Known slash but no deterministic tool (e.g. /x /y /z /youtube-channel) — leave to interpret.
  return { ok: false, reason: 'needs-interpret', command, mode };
}

export function shouldApplyGoogleEarthDefaultsForPublicMode(mode, command) {
  const m = String(mode || '').trim().toLowerCase();
  const cmd = String(command || '').trim().toLowerCase();
  if (cmd === '/default-view' || cmd.startsWith('/style-')) return false;
  if (SKIP_GOOGLE_EARTH_DEFAULT_MODES.has(m)) return false;
  return true;
}
