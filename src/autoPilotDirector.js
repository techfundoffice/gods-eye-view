/**
 * Hermes Auto-Pilot director — worldwide traveler show (random cities, rotating GEV abilities).
 * Spine is a scheduler + existing GEV tool calls. Hermes bubbles are copy only;
 * optional LLM banter is never required to keep the show moving.
 *
 * @module autoPilotDirector
 */

import {
  AUTO_PILOT_OFF_REPLY,
  AUTO_PILOT_ON_REPLY,
  isAutoPilotStopRequest,
  parsePublicCommand,
  resolvePublicSlashTool,
} from './youtubePublicCommandPolicy.js';

export { AUTO_PILOT_OFF_REPLY, AUTO_PILOT_ON_REPLY };

/** Hardcoded seed playlist (YouTube chat queue comes later). */
/** Worldwide traveler playlist — random pick, avoid recent repeats. */
export const AUTO_PILOT_SEED_CITIES = Object.freeze([
  Object.freeze({ id: 'nyc', label: 'New York', query: 'New York', streetQuery: 'Times Square, New York', latitude: 40.7580, longitude: -73.9855, vibe: 'neon midnight snack run' }),
  Object.freeze({ id: 'tokyo', label: 'Tokyo', query: 'Tokyo', streetQuery: 'Shibuya Crossing, Tokyo', latitude: 35.6595, longitude: 139.7004, vibe: 'ramen steam and crosswalk theater' }),
  Object.freeze({ id: 'paris', label: 'Paris', query: 'Paris', streetQuery: 'Eiffel Tower, Paris', latitude: 48.8584, longitude: 2.2945, vibe: 'bakery weather and iron lace' }),
  Object.freeze({ id: 'london', label: 'London', query: 'London', streetQuery: 'Tower Bridge, London', latitude: 51.5055, longitude: -0.0754, vibe: 'fog tea and river traffic' }),
  Object.freeze({ id: 'sf', label: 'San Francisco', query: 'San Francisco', streetQuery: 'Golden Gate Bridge, San Francisco', latitude: 37.8199, longitude: -122.4783, vibe: 'cold bay wind and sourdough' }),
  Object.freeze({ id: 'dubai', label: 'Dubai', query: 'Dubai', streetQuery: 'Burj Khalifa, Dubai', latitude: 25.1972, longitude: 55.2744, vibe: 'desert heat meets glass towers' }),
  Object.freeze({ id: 'sydney', label: 'Sydney', query: 'Sydney', streetQuery: 'Sydney Opera House, Sydney', latitude: -33.8568, longitude: 151.2153, vibe: 'harbor light and flat whites' }),
  Object.freeze({ id: 'rio', label: 'Rio de Janeiro', query: 'Rio de Janeiro', streetQuery: 'Christ the Redeemer, Rio de Janeiro', latitude: -22.9519, longitude: -43.2105, vibe: 'sugarloaf sky and beach drums' }),
  Object.freeze({ id: 'cairo', label: 'Cairo', query: 'Cairo', streetQuery: 'Giza Pyramids, Cairo', latitude: 29.9792, longitude: 31.1342, vibe: 'desert dust and ancient geometry' }),
  Object.freeze({ id: 'mumbai', label: 'Mumbai', query: 'Mumbai', streetQuery: 'Gateway of India, Mumbai', latitude: 18.9220, longitude: 72.8347, vibe: 'monsoon spice and sea wall' }),
  Object.freeze({ id: 'lagos', label: 'Lagos', query: 'Lagos', streetQuery: 'Victoria Island, Lagos', latitude: 6.4281, longitude: 3.4219, vibe: 'Atlantic energy and street food smoke' }),
  Object.freeze({ id: 'nairobi', label: 'Nairobi', query: 'Nairobi', streetQuery: 'Nairobi National Park, Nairobi', latitude: -1.3733, longitude: 36.8580, vibe: 'savanna edge of a capital' }),
  Object.freeze({ id: 'singapore', label: 'Singapore', query: 'Singapore', streetQuery: 'Marina Bay Sands, Singapore', latitude: 1.2834, longitude: 103.8607, vibe: 'hawker heat and garden towers' }),
  Object.freeze({ id: 'seoul', label: 'Seoul', query: 'Seoul', streetQuery: 'Gyeongbokgung Palace, Seoul', latitude: 37.5796, longitude: 126.9770, vibe: 'kimchi nights and neon alleys' }),
  Object.freeze({ id: 'bangkok', label: 'Bangkok', query: 'Bangkok', streetQuery: 'Grand Palace, Bangkok', latitude: 13.7500, longitude: 100.4913, vibe: 'canal steam and street noodles' }),
  Object.freeze({ id: 'mexico', label: 'Mexico City', query: 'Mexico City', streetQuery: 'Zocalo, Mexico City', latitude: 19.4326, longitude: -99.1332, vibe: 'high-altitude tacos and volcano air' }),
  Object.freeze({ id: 'lima', label: 'Lima', query: 'Lima', streetQuery: 'Miraflores, Lima', latitude: -12.1196, longitude: -77.0349, vibe: 'Pacific mist and ceviche counters' }),
  Object.freeze({ id: 'buenos', label: 'Buenos Aires', query: 'Buenos Aires', streetQuery: 'Obelisco, Buenos Aires', latitude: -34.6037, longitude: -58.3816, vibe: 'steak nights and tango streets' }),
  Object.freeze({ id: 'reykjavik', label: 'Reykjavik', query: 'Reykjavik', streetQuery: 'Hallgrimskirkja, Reykjavik', latitude: 64.1420, longitude: -21.9266, vibe: 'north wind and geothermal steam' }),
  Object.freeze({ id: 'oslo', label: 'Oslo', query: 'Oslo', streetQuery: 'Oslo Opera House, Oslo', latitude: 59.9075, longitude: 10.7530, vibe: 'fjord light and crisp air' }),
  Object.freeze({ id: 'istanbul', label: 'Istanbul', query: 'Istanbul', streetQuery: 'Hagia Sophia, Istanbul', latitude: 41.0086, longitude: 28.9802, vibe: 'two continents, one spice market' }),
  Object.freeze({ id: 'athens', label: 'Athens', query: 'Athens', streetQuery: 'Acropolis, Athens', latitude: 37.9715, longitude: 23.7267, vibe: 'marble heat and island wind' }),
  Object.freeze({ id: 'marrakech', label: 'Marrakech', query: 'Marrakech', streetQuery: 'Jemaa el-Fnaa, Marrakech', latitude: 31.6258, longitude: -7.9891, vibe: 'souk smoke and desert dusk' }),
  Object.freeze({ id: 'cape', label: 'Cape Town', query: 'Cape Town', streetQuery: 'Table Mountain, Cape Town', latitude: -33.9628, longitude: 18.4098, vibe: 'ocean cliffs and wine-country air' }),
  Object.freeze({ id: 'vancouver', label: 'Vancouver', query: 'Vancouver', streetQuery: 'Stanley Park, Vancouver', latitude: 49.3043, longitude: -123.1443, vibe: 'rainforest city meets Pacific' }),
  Object.freeze({ id: 'chicago', label: 'Chicago', query: 'Chicago', streetQuery: 'Millennium Park, Chicago', latitude: 41.8826, longitude: -87.6226, vibe: 'lake wind and deep-dish skyline' }),
  Object.freeze({ id: 'miami', label: 'Miami', query: 'Miami', streetQuery: 'South Beach, Miami', latitude: 25.7826, longitude: -80.1341, vibe: 'hurricane season gossip and neon' }),
  Object.freeze({ id: 'honolulu', label: 'Honolulu', query: 'Honolulu', streetQuery: 'Waikiki Beach, Honolulu', latitude: 21.2793, longitude: -157.8292, vibe: 'trade winds and poke counters' }),
  Object.freeze({ id: 'auckland', label: 'Auckland', query: 'Auckland', streetQuery: 'Sky Tower, Auckland', latitude: -36.8485, longitude: 174.7633, vibe: 'volcano city and harbor ferries' }),
  Object.freeze({ id: 'hongkong', label: 'Hong Kong', query: 'Hong Kong', streetQuery: 'Victoria Peak, Hong Kong', latitude: 22.2711, longitude: 114.1499, vibe: 'harbor fog and dumpling steam' }),
  Object.freeze({ id: 'taipei', label: 'Taipei', query: 'Taipei', streetQuery: 'Taipei 101, Taipei', latitude: 25.0330, longitude: 121.5654, vibe: 'night market weather' }),
  Object.freeze({ id: 'berlin', label: 'Berlin', query: 'Berlin', streetQuery: 'Brandenburg Gate, Berlin', latitude: 52.5163, longitude: 13.3777, vibe: 'cold history and currywurst' }),
  Object.freeze({ id: 'prague', label: 'Prague', query: 'Prague', streetQuery: 'Charles Bridge, Prague', latitude: 50.0865, longitude: 14.4114, vibe: 'river mist and castle stone' }),
  Object.freeze({ id: 'moscow', label: 'Moscow', query: 'Moscow', streetQuery: 'Red Square, Moscow', latitude: 55.7539, longitude: 37.6208, vibe: 'winter light and onion domes' }),
  Object.freeze({ id: 'delhi', label: 'New Delhi', query: 'New Delhi', streetQuery: 'India Gate, New Delhi', latitude: 28.6129, longitude: 77.2295, vibe: 'monsoon dust and chai stalls' }),
  Object.freeze({ id: 'jakarta', label: 'Jakarta', query: 'Jakarta', streetQuery: 'Monas, Jakarta', latitude: -6.1754, longitude: 106.8272, vibe: 'equator rain and street grill' }),
  Object.freeze({ id: 'manila', label: 'Manila', query: 'Manila', streetQuery: 'Intramuros, Manila', latitude: 14.5896, longitude: 120.9747, vibe: 'bay breeze and jeepney nights' }),
  Object.freeze({ id: 'santiago', label: 'Santiago', query: 'Santiago', streetQuery: 'San Cristobal Hill, Santiago', latitude: -33.4253, longitude: -70.6344, vibe: 'Andes backdrop and city wine' }),
  Object.freeze({ id: 'bogota', label: 'Bogota', query: 'Bogota', streetQuery: 'Monserrate, Bogota', latitude: 4.6055, longitude: -74.0565, vibe: 'high-altitude coffee weather' }),
  Object.freeze({ id: 'lisbon', label: 'Lisbon', query: 'Lisbon', streetQuery: 'Belem Tower, Lisbon', latitude: 38.6916, longitude: -9.2160, vibe: 'atlantic tiles and pastel de nata' }),
]);


/** Famous close-up hooks. Thermal is a look, not a stacked garnish. */
export const AUTO_PILOT_HOOKS = Object.freeze([
  Object.freeze({
    id: 'times-square',
    kind: 'street',
    query: 'Times Square, New York',
    label: 'Times Square',
    latitude: 40.7580,
    longitude: -73.9855,
    line: 'Hook: Times Square at street level. Chat, drop a city.',
  }),
  Object.freeze({
    id: 'eiffel-thermal',
    kind: 'thermal',
    query: 'Eiffel Tower, Paris',
    label: 'Eiffel Tower',
    latitude: 48.8584,
    longitude: 2.2945,
    line: 'Hook: thermal on the Tower. Warm iron over the Seine.',
  }),
  Object.freeze({
    id: 'shibuya-street',
    kind: 'street',
    query: 'Shibuya Crossing, Tokyo',
    label: 'Shibuya Crossing',
    latitude: 35.6595,
    longitude: 139.7004,
    line: 'Hook: Shibuya at shoe-leather height.',
  }),
  // GEV_AP_HOOK_VARIETY_V1: soft-orbit removed from engagement rotation (recovery bubbles keep it).
  // Extra landmarks so REMEMBER=12 anti-repeat still has a fresh pool.
  Object.freeze({
    id: 'christ-street',
    kind: 'street',
    query: 'Christ the Redeemer, Rio de Janeiro',
    label: 'Christ the Redeemer',
    latitude: -22.9519,
    longitude: -43.2105,
    line: 'Hook: Christ the Redeemer at street level. Chat your next summit.',
  }),
  Object.freeze({
    id: 'colosseum-street',
    kind: 'street',
    query: 'Colosseum, Rome',
    label: 'Colosseum',
    latitude: 41.8902,
    longitude: 12.4922,
    line: 'Hook: Colosseum cobbles. Drop a city in chat.',
  }),
  Object.freeze({
    id: 'bigben-noir',
    kind: 'street',
    query: 'Big Ben, London',
    label: 'Big Ben',
    latitude: 51.5007,
    longitude: -0.1246,
    line: 'Hook: Big Ben at shoe-leather height. Comment your river city.',
  }),
  Object.freeze({
    id: 'petra-thermal',
    kind: 'thermal',
    query: 'Petra, Jordan',
    label: 'Petra',
    latitude: 30.3285,
    longitude: 35.4444,
    line: 'Hook: thermal on Petra rose stone. Warm cliffs, open chat.',
  }),
  Object.freeze({
    id: 'machu-street',
    kind: 'street',
    query: 'Machu Picchu, Peru',
    label: 'Machu Picchu',
    latitude: -13.1631,
    longitude: -72.5450,
    line: 'Hook: Machu Picchu ridge walk. Chat a mountain city.',
  }),
  Object.freeze({
    id: 'gg-thermal',
    kind: 'thermal',
    query: 'Golden Gate Bridge, San Francisco',
    label: 'Golden Gate Bridge',
    latitude: 37.8199,
    longitude: -122.4783,
    line: 'Hook: thermal on the Gate. Orange steel, cold bay.',
  }),
  Object.freeze({
    id: 'burj-street',
    kind: 'street',
    query: 'Burj Khalifa, Dubai',
    label: 'Burj Khalifa',
    latitude: 25.1972,
    longitude: 55.2744,
    line: 'Hook: Burj at street level. Desert glass, open chat.',
  }),
  Object.freeze({
    id: 'opera-street',
    kind: 'street',
    query: 'Sydney Opera House, Sydney',
    label: 'Sydney Opera House',
    latitude: -33.8568,
    longitude: 151.2153,
    line: 'Hook: Opera House shoreline. Comment your harbor city.',
  }),
]);

/** Rotate god-mode abilities from left-nav / GEV — one per episode, never stack. */
export const AUTO_PILOT_GARNISHES = Object.freeze([
  Object.freeze({ kind: 'style', id: 'thermal', tool: 'set_visual_style', args: { style: 'thermal' }, line: 'Thermal pass — heat map over the city.', traveler: 'Weather-nerd mode: thermal tells the truth about the streets.' }),
  Object.freeze({ kind: 'style', id: 'noir', tool: 'set_visual_style', args: { style: 'noir' }, line: 'Noir grade — travelogue after midnight.', traveler: 'Food-travel night shoot. Shadows do the seasoning.' }),
  Object.freeze({ kind: 'style', id: 'anime', tool: 'set_visual_style', args: { style: 'anime' }, line: 'Anime grade — cartoon skyline flex.', traveler: 'YouTuber thumbnail energy unlocked.' }),
  Object.freeze({ kind: 'style', id: 'surveillance', tool: 'set_visual_style', args: { style: 'surveillance' }, line: 'Surveillance look — ops overlay.', traveler: 'God-mode HUD: we are watching the watchers.' }),
  Object.freeze({ kind: 'style', id: 'retro', tool: 'set_visual_style', args: { style: 'retro' }, line: 'Retro grade — vintage postcard Earth.', traveler: 'Old-film travel channel vibes.' }),
  Object.freeze({ kind: 'style', id: 'snow', tool: 'set_visual_style', args: { style: 'snow' }, line: 'Snow grade — cold-front fantasy.', traveler: 'Weather follower fantasy: instant blizzard aesthetic.' }),
  Object.freeze({ kind: 'layer', id: 'flights', tool: 'set_layer_visibility', args: { layerId: 'flights', enabled: true }, line: 'Flights layer on — sky full of stories.', traveler: 'Every plane is someone else\'s layover.' }),
  Object.freeze({ kind: 'layer', id: 'traffic', tool: 'set_layer_visibility', args: { layerId: 'traffic', enabled: true }, line: 'Traffic layer — pulse of the streets.', traveler: 'Rush hour is the real local cuisine of movement.' }),
  Object.freeze({ kind: 'layer', id: 'vessels', tool: 'set_layer_visibility', args: { layerId: 'ais-live-vessels', enabled: true }, line: 'Live vessels — harbor gossip.', traveler: 'Ships carry spice, weather, and plot twists.' }),
  Object.freeze({ kind: 'layer', id: 'earthquakes', tool: 'set_layer_visibility', args: { layerId: 'earthquakes', enabled: true }, line: 'Earthquakes layer — planet pulse.', traveler: 'Weather follower adjacent: the ground has opinions too.' }),
  Object.freeze({ kind: 'layer', id: 'firms', tool: 'set_layer_visibility', args: { layerId: 'local-firms', enabled: true }, line: 'FIRMS heat — fire weather watch.', traveler: 'Smoke plumes are tonight\'s travel advisory.' }),
  Object.freeze({ kind: 'layer', id: 'radar', tool: 'set_layer_visibility', args: { layerId: 'rainviewer-radar', enabled: true }, line: 'Live RainViewer radar — free precip over the globe.', traveler: 'Green blobs mean pack a jacket; yellow means cancel the picnic.' }),
  Object.freeze({ kind: 'layer', id: 'satellites', tool: 'set_layer_visibility', args: { layerId: 'satellites', enabled: true }, line: 'Satellites on — orbital neighbors.', traveler: 'Look up: we are not alone in the sky.' }),
  Object.freeze({ kind: 'layer', id: 'military', tool: 'set_layer_visibility', args: { layerId: 'military', enabled: true }, line: 'Military air picture — rare ops glance.', traveler: 'God-eye caution tape: brief look only.' }),
  Object.freeze({ kind: 'preset', id: 'space-missions', tool: 'run_view_preset', args: { preset: '/space-missions' }, line: 'Space missions board.', traveler: 'From street food to orbital tracks in one cut.' }),
  Object.freeze({ kind: 'preset', id: 'live-contacts', tool: 'run_view_preset', args: { preset: '/live-contacts' }, line: 'Live contacts board.', traveler: 'Who else is moving on this board with us?' }),
  Object.freeze({ kind: 'preset', id: 'environmental', tool: 'run_view_preset', args: { preset: '/environmental' }, line: 'Environmental view.', traveler: 'Climate chapter: the planet is the main character.' }),
  Object.freeze({ kind: 'radio', id: 'radio', tool: 'control_radio', args: { action: 'enable' }, line: 'Local radio bed — ear to the city.', traveler: 'Food travel audio: let the dial cook.' }),
  Object.freeze({ kind: 'cctv', id: 'cctv', tool: 'control_cctv', args: { action: 'nearest' }, line: 'Nearest CCTV if the city has eyes.', traveler: 'Street cam snack — skip if the feed is empty.' }),
  Object.freeze({ kind: 'scene', id: 'scene', tool: 'control_scene', args: { action: 'next' }, line: 'Scene next — cinematic cut.', traveler: 'Director mode: one more shot for the vlog.' }),
]);



/** WMO weathercode → short traveler label (Open-Meteo). */
export const OPEN_METEO_CODE_LABELS = Object.freeze({
  0: 'clear skies',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'rime fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  80: 'rain showers',
  81: 'rain showers',
  82: 'violent rain showers',
  95: 'thunderstorms',
  96: 'thunderstorms with hail',
  99: 'severe thunderstorms',
});

/**
 * Fetch live weather for a lat/lon from Open-Meteo (free, no API key).
 * @param {{latitude?: number, longitude?: number, label?: string}} place
 * @param {{fetchImpl?: typeof fetch, timeoutMs?: number}} [opts]
 * @returns {Promise<{ok: boolean, line?: string, error?: string, tempC?: number, windKmh?: number, code?: number}>}
 */

/** WMO codes with precip / thunder — turn RainViewer radar on for the desk. */
export function isPrecipWeatherCode(code) {
  const c = Number(code);
  if (!Number.isFinite(c)) return false;
  return (c >= 51 && c <= 67)
    || (c >= 71 && c <= 77)
    || (c >= 80 && c <= 82)
    || (c >= 85 && c <= 86)
    || (c >= 95 && c <= 99);
}

export const __gevWxCache = new Map();
const GEV_WX_CACHE_TTL_MS = 45 * 60 * 1000;

function __gevWxCacheKey(lat, lon) {
  return `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
}

function __gevWxCacheGet(lat, lon) {
  const key = __gevWxCacheKey(lat, lon);
  const hit = __gevWxCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > GEV_WX_CACHE_TTL_MS) {
    __gevWxCache.delete(key);
    return null;
  }
  return hit.value;
}

function __gevWxCacheSet(lat, lon, value) {
  __gevWxCache.set(__gevWxCacheKey(lat, lon), { at: Date.now(), value });
  try {
    const pack = { at: Date.now(), value };
    globalThis.window?.sessionStorage?.setItem?.(
      `gev-wx:${__gevWxCacheKey(lat, lon)}`,
      JSON.stringify(pack),
    );
  } catch { /* ignore */ }
}

function __gevWxCacheGetSession(lat, lon) {
  try {
    const raw = globalThis.window?.sessionStorage?.getItem?.(`gev-wx:${__gevWxCacheKey(lat, lon)}`);
    if (!raw) return null;
    const pack = JSON.parse(raw);
    if (!pack || Date.now() - Number(pack.at || 0) > GEV_WX_CACHE_TTL_MS) return null;
    return pack.value || null;
  } catch {
    return null;
  }
}

/** Map wttr.in / WorldWeatherOnline codes toward Open-Meteo-ish precip band. */
function __gevWttrToApproxWmo(code, desc) {
  const c = Number(code);
  const d = String(desc || '').toLowerCase();
  if (d.includes('thunder') || d.includes('storm')) return 95;
  if (d.includes('snow') || d.includes('blizzard') || d.includes('sleet')) return 71;
  if (d.includes('rain') || d.includes('drizzle') || d.includes('shower')) return 61;
  if (Number.isFinite(c)) {
    if (c >= 200 && c < 300) return 95;
    if (c >= 300 && c < 400) return 51;
    if (c >= 500 && c < 600) return 61;
    if (c >= 600 && c < 700) return 71;
  }
  return 2;
}

async function __gevFetchWithTimeout(fetchImpl, url, timeoutMs, headers = {}) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? globalThis.setTimeout?.(() => ctrl.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, {
      method: 'GET',
      signal: ctrl?.signal,
      headers: { Accept: 'application/json', ...headers },
    });
  } finally {
    if (timer) globalThis.clearTimeout?.(timer);
  }
}

async function fetchOpenMeteoWeather(place, opts = {}) {
  const lat = Number(place?.latitude);
  const lon = Number(place?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ok: false, error: 'no-coords' };
  }
  const cached = __gevWxCacheGet(lat, lon) || __gevWxCacheGetSession(lat, lon);
  if (cached?.ok) return cached;

  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'no-fetch' };
  }
  const timeoutMs = Math.max(2000, Number(opts.timeoutMs) || 8000);
  const placeName = place.label || place.query || 'here';

  const finish = (value) => {
    if (value?.ok) __gevWxCacheSet(lat, lon, value);
    return value;
  };

  // 1) Open-Meteo (free). Shared Replit egress often 429s — fall through.
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m&temperature_unit=celsius&wind_speed_unit=kmh`;
    const res = await __gevFetchWithTimeout(fetchImpl, url, timeoutMs);
    if (res?.ok) {
      const data = await res.json();
      if (!(data && data.error)) {
        const cur = data?.current || {};
        const tempC = Number(cur.temperature_2m);
        const windKmh = Number(cur.wind_speed_10m);
        const humidity = Number(cur.relative_humidity_2m);
        const code = Number(cur.weather_code);
        const label = OPEN_METEO_CODE_LABELS[code] || 'mixed conditions';
        const tempBit = Number.isFinite(tempC) ? `${Math.round(tempC)}°C` : '';
        const windBit = Number.isFinite(windKmh) ? `${Math.round(windKmh)} km/h wind` : '';
        const humidBit = Number.isFinite(humidity) ? `${Math.round(humidity)}% humidity` : '';
        const bits = [tempBit, label, windBit, humidBit].filter(Boolean);
        const line = bits.length
          ? `Live weather in ${placeName}: ${bits.join(', ')}.`
          : `Live weather in ${placeName}: checking the sky…`;
        return finish({ ok: true, line, tempC, windKmh, humidity, code, label, source: 'open-meteo' });
      }
    }
  } catch { /* fall through */ }

  // 2) wttr.in fallback (no key) — keeps the Fox Weather desk alive on Open-Meteo 429.
  // Prefer lat/lon first so the reading matches the camera aperture (named queries can
  // resolve a city centroid that disagrees with the fly lock by several °C).
  const wttrHeaders = { 'User-Agent': 'gods-eye-view-autopilot/1.0' };
  const parseWttr = (data, source) => {
    const cur = data?.current_condition?.[0] || {};
    const tempC = Number(cur.temp_C);
    const windKmh = Number(cur.windspeedKmph);
    const humidity = Number(cur.humidity);
    const desc = cur?.weatherDesc?.[0]?.value || '';
    const code = __gevWttrToApproxWmo(cur.weatherCode, desc);
    const label = desc || OPEN_METEO_CODE_LABELS[code] || 'mixed conditions';
    const tempBit = Number.isFinite(tempC) ? `${Math.round(tempC)}°C` : '';
    const windBit = Number.isFinite(windKmh) ? `${Math.round(windKmh)} km/h wind` : '';
    const humidBit = Number.isFinite(humidity) ? `${Math.round(humidity)}% humidity` : '';
    const bits = [tempBit, String(label).toLowerCase(), windBit, humidBit].filter(Boolean);
    const line = bits.length
      ? `Live weather in ${placeName}: ${bits.join(', ')}.`
      : `Live weather in ${placeName}: checking the sky…`;
    return { ok: true, line, tempC, windKmh, humidity, code, label, source };
  };

  try {
    const url = `https://wttr.in/${lat},${lon}?format=j1`;
    const res = await __gevFetchWithTimeout(fetchImpl, url, timeoutMs, wttrHeaders);
    if (res?.ok) {
      const data = await res.json();
      return finish(parseWttr(data, 'wttr-ll'));
    }
  } catch { /* fall through */ }

  // Named query only if lat/lon wttr failed
  try {
    const q = place.query || place.label || `${lat},${lon}`;
    const url = `https://wttr.in/${encodeURIComponent(String(q))}?format=j1`;
    const res = await __gevFetchWithTimeout(fetchImpl, url, timeoutMs, wttrHeaders);
    if (res?.ok) {
      const data = await res.json();
      return finish(parseWttr(data, 'wttr'));
    }
  } catch { /* ignore */ }

  return { ok: false, error: 'weather-all-sources-failed' };
}



/**
 * Parse a chat/YouTube line into a weather-city request.
 * Examples: "weather in Tokyo", "what's the weather in Lagos", "WEATHER Paris"
 * @param {string} value
 * @returns {{query: string, raw: string}|null}
 */
export function parseWeatherCityRequest(value) {
  const raw = String(value || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  // GEV_AP_WX_SELFFEED_V1: ignore Cloudy/owner show narration that would self-feed the desk.
  if (/(?:^|\b)(?:queued weather hop|asked for weather in|live weather in|next stop:|soft orbit|taking us there|comment another city|comment the next city|comment:\s*weather|cloudy takes you there|like \+ subscribe for 24\/7)/i.test(raw)) {
    return null;
  }
  const patterns = [
    /\bweather\s+(?:in|for|at)\s+(.+)$/i,
    /\b(?:what(?:'s| is)|how(?:'s| is))\s+(?:the\s+)?weather\s+(?:in|for|at)\s+(.+)$/i,
    /\bforecast\s+(?:in|for|at)\s+(.+)$/i,
    /^weather\s*[:\-]\s*(.+)$/i,
    // YouTube / chat city hops (same desk queue as weather-in)
    /\b(?:navigate to|take me to|go to|fly to|zoom to|focus on|look at|show me|find|locate)\s+(?:me\s+)?(.+)$/i,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (!m) continue;
    let query = String(m[1] || '').trim().replace(/[?!.,]+$/g, '').trim();
    // strip trailing CTA junk
    query = query.replace(/\b(please|now|asap|thanks|thx)\b/gi, '').trim();
    if (query.length < 2 || query.length > 80) return null;
    if (/^(?:it|this|that|there|something|anything)$/i.test(query)) return null;
    return { query, raw };
  }
  return null;
}

/**
 * Resolve a free-form place name via Open-Meteo geocoding (no key).
 * Falls back to seed-city label match.
 */
export async function resolveWeatherPlace(query, opts = {}) {
  const q = String(query || '').trim();
  if (!q) return null;
  const seeds = opts.cities || AUTO_PILOT_SEED_CITIES;
  const lower = q.toLowerCase();
  const hit = seeds.find((c) =>
    c.label.toLowerCase() === lower
    || c.query.toLowerCase() === lower
    || c.id === lower
    || c.label.toLowerCase().includes(lower)
    || lower.includes(c.label.toLowerCase())
  );
  if (hit) {
    return {
      id: `wx-${hit.id}`,
      label: hit.label,
      query: hit.query,
      streetQuery: hit.streetQuery || hit.query,
      latitude: hit.latitude,
      longitude: hit.longitude,
      vibe: hit.vibe || 'viewer weather request',
      fromChat: true,
    };
  }
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return null;
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=en&format=json`;
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (!res?.ok) return null;
    const data = await res.json();
    const row = (data?.results || [])[0];
    if (!row) return null;
    const label = [row.name, row.admin1, row.country].filter(Boolean).join(', ');
    return {
      id: `wx-${row.id || `${row.latitude},${row.longitude}`}`,
      label: label || q,
      query: label || q,
      streetQuery: label || q,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      vibe: 'viewer weather request',
      fromChat: true,
    };
  } catch {
    return null;
  }
}


const ENGAGE_QUESTIONS = Object.freeze([
  (city) => `Comment a city if you want live weather next — we just checked ${city}.`,
  (city) => `Where should we pull the weather after ${city}? Drop a place in chat.`,
  (city) => `Weather desk is open. Comment any city on Earth after ${city}.`,
  (city) => `Fox-style weather hop: comment a city and we fly the forecast.`,
  (city) => `Still over ${city}. Comment WEATHER + a city name for the next stop.`,
]);

/** YouTube growth + weather-desk CTAs — like / subscribe / comment a city for weather. */
export const AUTO_PILOT_YT_CTAS = Object.freeze([
  (city) => `Want live weather somewhere else? Comment the city — we fly it 24/7.`,
  (city) => `Like if ${city}'s forecast slapped. Subscribe + comment your city for weather.`,
  (city) => `Comment: weather in <city>. Cloudy takes you there with live Open-Meteo.`,
  (city) => `Subscribe for all-day Earth weather. Comment your hometown under ${city}.`,
  (city) => `Smash like for ${city}. Comment another city if you need the weather now.`,
  (city) => `24/7 weather desk: comment a city name. We land + read the sky.`,
  (city) => `Comment your city for a live weather check — next hop after ${city}.`,
  (city) => `Like + subscribe if this beats staring at a weather map. Comment where next.`,
]);



/** Live-show beat (~3.5–5 min including camera travel). Tests inject shorter values.
 * GEV_AP_HOLD_TRIM_V1: trim holds so soft-fly episodes finish under the 6.5m hop budget
 * (median hops were timing out at ~420s with "after a long hop" wraps). */
export const AUTO_PILOT_TIMINGS = Object.freeze({
  hookHoldMs: 18_000,
  cityHoldMs: 12_000,
  streetHoldMs: 22_000,
  garnishHoldMs: 24_000,
  engageMs: 16_000,
  orbitFillerMs: 12_000,
});

const START_NL = /\b(?:run\s+on|start|enable|begin|go\s+on)\s+auto[-\s]?pilot\b/i;
const STOP_NL = /\b(?:stop|disable|end|cancel|quit)\s+auto[-\s]?pilot\b|\bauto[-\s]?pilot\s+off\b|\bturn\s+off\s+auto[-\s]?pilot\b/i;

/**
 * Map slash or natural-language text to start/stop. Unknown text is null.
 * @param {string} value
 * @returns {'start'|'stop'|null}
 */
export function parseAutoPilotIntent(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const slash = resolvePublicSlashTool(text);
  if (slash.ok && slash.autoPilot) return slash.autoPilot;
  const parsed = parsePublicCommand(text);
  if (parsed.recognized && (parsed.command === '/auto-pilot' || parsed.command === '/autopilot')) {
    return isAutoPilotStopRequest(parsed.request) ? 'stop' : 'start';
  }
  if (STOP_NL.test(text)) return 'stop';
  if (START_NL.test(text)) return 'start';
  return null;
}

/**
 * Pure episode plan for the seed playlist.
 * @param {number} index
 * @param {{cities?: object[], garnishes?: object[], hooks?: object[]}} [lists]
 * @returns {{index: number, city: object, garnish: object, hook: object, reset: 'default-view'|'gods-eye-view', question: string}}
 */
export function pickAvoiding(list, recentIds = [], rand = Math.random, preferUnusedIds = null) {
  const items = Array.isArray(list) ? list : [];
  if (!items.length) return null;
  const recent = new Set((recentIds || []).filter(Boolean));
  let base = items;
  if (Array.isArray(preferUnusedIds) && preferUnusedIds.length) {
    const used = new Set(preferUnusedIds.filter(Boolean));
    const never = items.filter((item) => item && item.id && !used.has(item.id));
    if (never.length) base = never;
  }
  const fresh = base.filter((item) => !recent.has(item.id));
  const pool = fresh.length ? fresh : base;
  const idx = Math.floor(rand() * pool.length) % pool.length;
  return pool[Math.max(0, idx)];
}

/**
 * Pure episode plan — random worldwide city + ability, avoiding recent repeats.
 * @param {number} index
 * @param {{cities?: object[], garnishes?: object[], hooks?: object[], recentCityIds?: string[], recentGarnishIds?: string[], recentHookIds?: string[], rand?: function}} [lists]
 */
export function planEpisode(index, lists = {}) {
  const cities = lists.cities || AUTO_PILOT_SEED_CITIES;
  const garnishes = lists.garnishes || AUTO_PILOT_GARNISHES;
  const hooks = lists.hooks || AUTO_PILOT_HOOKS;
  const rand = typeof lists.rand === 'function' ? lists.rand : Math.random;
  const i = Math.max(0, Number(index) || 0);
  const city = pickAvoiding(cities, lists.recentCityIds || [], rand) || cities[0];
  const garnish = pickAvoiding(garnishes, lists.recentGarnishIds || [], rand, lists.usedGarnishIds || null) || garnishes[0];
  // GEV_AP_HOOK_AVOID_V1 — landmark hooks (esp. Eiffel thermal) were pure-random
  // and could fire back-to-back; avoid recentHookIds like cities/garnishes.
  const hook = pickAvoiding(hooks, lists.recentHookIds || [], rand) || hooks[0];
  const reset = rand() < 0.5 ? 'default-view' : 'gods-eye-view';
  const question = ENGAGE_QUESTIONS[Math.floor(rand() * ENGAGE_QUESTIONS.length) % ENGAGE_QUESTIONS.length](city.label);
  const cta = AUTO_PILOT_YT_CTAS[Math.floor(rand() * AUTO_PILOT_YT_CTAS.length) % AUTO_PILOT_YT_CTAS.length](city.label);
  return { index: i, city, garnish, hook, reset, question, cta };
}

/**
 * Empty / FALLBACK CCTV or traffic results — skip with one line, no retry.
 * @param {object|null|undefined} result
 * @returns {boolean}
 */
export function isEmptyOrFallbackResult(result) {
  if (!result) return true;
  if (result.ok === false) return true;
  if (result.cancelled) return true;
  if (Number(result.cameraCount) === 0) return true;
  const blob = [
    result.error, result.reason, result.source, result.fallback,
    result.state, result.feed, result.label,
  ].filter(Boolean).join(' ');
  return /fallback|unavailable|no camera|empty|key required|no traffic/i.test(blob);
}

function text(value, max = 240) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * @param {object} [options]
 * @param {function} [options.runner]
 * @param {function} [options.say]
 * @param {function} [options.sleep]
 * @param {function} [options.streetView]
 * @param {object} [options.timings]
 * @returns {{start: function, stop: function, isRunning: function, getState: function, configure: function}}
 */
export function createAutoPilotDirector(options = {}) {
  let runner = options.runner;
  let say = options.say;
  let streetView = options.streetView;
  let timings = { ...AUTO_PILOT_TIMINGS, ...(options.timings || {}) };
  const sleepFn = options.sleep || ((ms) => new Promise((resolve) => {
    const t = globalThis.setTimeout?.(resolve, ms);
    if (t == null) resolve();
  }));

  let running = false;
  let generation = 0;
  let episode = 0;
  let previousGarnish = null;
  let currentStop = null;
  let loopPromise = null;
  const recentCityIds = [];
  const recentGarnishIds = [];
  const recentHookIds = [];
  const visitLog = [];
  const weatherQueue = [];
  let cctvKnownDead = false;
  let cctvNapAnnounced = false;
  const REMEMBER = 12;
  const hydrateVisitMemory = () => {
    try {
      const raw = globalThis.window?.localStorage?.getItem?.('gev-auto-pilot-visit-log');
      if (!raw) return;
      const rows = JSON.parse(raw);
      if (!Array.isArray(rows)) return;
      for (const row of rows.slice(-40)) {
        if (!row || typeof row !== 'object') continue;
        visitLog.push(row);
        if (row.cityId) recentCityIds.push(String(row.cityId));
        if (row.garnishId) recentGarnishIds.push(String(row.garnishId));
      }
      while (visitLog.length > 80) visitLog.shift();
      while (recentCityIds.length > REMEMBER) recentCityIds.shift();
      while (recentGarnishIds.length > REMEMBER) recentGarnishIds.shift();
    } catch { /* ignore */ }
  };
  hydrateVisitMemory();

  // One traveler only: multiple same-origin tabs each boot /auto-pilot and
  // fight Cesium (soft-lock storms, frozen episodes, empty chat). Leader
  // election via localStorage + BroadcastChannel keeps a single loop alive.
  const LEADER_KEY = 'gev:auto-pilot-leader';
  const LEADER_TTL_MS = 210000; // GEV_AP_LEADER_HEARTBEAT_V1 episodes ~160s
  // GEV_AP_LOCW_OBSERVER_NOCLAIM_V1: ?locw= overwatch/observer tabs must never
  // steal the YouTube capture tab's traveler loop (25s sess TTL otherwise).
  const isLocwObserverTab = () => {
    try {
      const q = new URLSearchParams(globalThis.window?.location?.search || '');
      return q.has('locw');
    } catch {
      return false;
    }
  };
  const tabId = `ap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let leaderChannel = null;
  try { leaderChannel = new BroadcastChannel('gev-auto-pilot'); } catch { /* ignore */ }

  const readLeader = () => {
    try {
      const raw = globalThis.window?.localStorage?.getItem?.(LEADER_KEY);
      if (!raw) return null;
      const row = JSON.parse(raw);
      if (!row || typeof row !== 'object' || !row.tabId) return null;
      return row;
    } catch {
      return null;
    }
  };

  const writeLeader = (row) => {
    try { globalThis.window?.localStorage?.setItem?.(LEADER_KEY, JSON.stringify(row)); } catch { /* ignore */ }
    try { leaderChannel?.postMessage?.({ type: 'claim', ...row }); } catch { /* ignore */ }
  };

  const clearLeaderIfOurs = () => {
    const cur = readLeader();
    if (cur?.tabId === tabId) {
      try { globalThis.window?.localStorage?.removeItem?.(LEADER_KEY); } catch { /* ignore */ }
      try { leaderChannel?.postMessage?.({ type: 'release', tabId }); } catch { /* ignore */ }
    }
  };

  const heartbeatLeader = () => {
    const cur = readLeader();
    if (cur?.tabId === tabId) writeLeader({ tabId, at: Date.now() });
  };

  const claimLeadership = () => {
    if (isLocwObserverTab()) {
      return { ok: false, reason: 'locw-observer' };
    }
    const cur = readLeader();
    const age = cur?.at != null ? Date.now() - Number(cur.at) : Infinity;
    // HMR remount leaves a ghost leader tabId with no loop. Session wants
    // the show on — steal after 25s so the traveler does not go dark.
    let ttl = LEADER_TTL_MS;
    try {
      if (globalThis.window?.sessionStorage?.getItem?.('gev:auto-pilot') === 'on') {
        ttl = Math.min(ttl, 25000);
      }
    } catch { /* ignore */ }
    if (cur?.tabId && cur.tabId !== tabId && Number.isFinite(age) && age < ttl) {
      return { ok: false, reason: 'other-leader', leader: cur };
    }
    writeLeader({ tabId, at: Date.now() });
    return { ok: true };
  };

  const yieldToOtherLeader = (reason = 'yielded') => {
    if (!running) return;
    running = false;
    generation += 1;
    previousGarnish = null;
    void stopOrbit();
    // Stay quiet — the winning tab already narrates.
    try { globalThis.window?.sessionStorage?.setItem?.('gev:auto-pilot', 'on'); } catch { /* ignore */ }
    void reason;
  };

  try {
    leaderChannel?.addEventListener?.('message', (ev) => {
      const data = ev?.data;
      if (!data || data.tabId === tabId) return;
      if (data.type === 'claim' && running) yieldToOtherLeader('broadcast-claim');
    });
  } catch { /* ignore */ }
  try {
    globalThis.window?.addEventListener?.('storage', (ev) => {
      if (ev?.key !== LEADER_KEY || !running) return;
      try {
        const next = ev.newValue ? JSON.parse(ev.newValue) : null;
        if (next?.tabId && next.tabId !== tabId) yieldToOtherLeader('storage-claim');
      } catch { /* ignore */ }
    });
  } catch { /* ignore */ }

  const maxEpisodes = Number.isFinite(Number(options.maxEpisodes))
    ? Math.max(1, Number(options.maxEpisodes))
    : Infinity;

  const configure = (next = {}) => {
    if (typeof next.runner === 'function') runner = next.runner;
    if (typeof next.say === 'function') say = next.say;
    if (typeof next.streetView === 'function') streetView = next.streetView;
    if (next.timings && typeof next.timings === 'object') {
      timings = { ...timings, ...next.timings };
    }
  };

  const alive = (gen) => running && gen === generation;

  const bubble = (message) => {
    const line = text(message, 280);
    if (!line) return;
    try { say?.(line); } catch { /* ignore */ }
  };

  const withTimeout = (promise, ms, label) => {
    const wait = Math.max(1000, Number(ms) || 20000);
    let timer = null;
    const tag = label || 'tool';
    return Promise.race([
      Promise.resolve(promise).finally(() => { if (timer != null) globalThis.clearTimeout?.(timer); }),
      new Promise((resolve) => {
        timer = globalThis.setTimeout?.(() => {
          resolve({ ok: false, error: tag + ' timed out after ' + wait + 'ms', timedOut: true });
        }, wait);
      }),
    ]);
  };

  const runTool = async (name, args) => {
    if (typeof runner !== 'function') {
      return { ok: false, error: 'No globe runner' };
    }
    try {
      const call = runner(name, args);
      // fly_to_location waitForArrival can hang forever if Cesium never settles.
      if (name === 'fly_to_location') {
        // Globe-crossing hops (e.g. Vancouver→Mumbai) often need >42s to arrive.
        // Soft-lock overs still leave Cesium en route; give street pass more runway.
        return await withTimeout(call, 56000, name);
      }
      // Street Traffic / Overpass (and other layers) can block enable forever on
      // "REFRESHING LIVE DATA" — never let a garnish freeze the traveler loop.
      if (name === 'set_layer_visibility') {
        const layerId = String(args?.layerId || '');
        const ms = layerId === 'traffic' ? 8000 : 12000;
        return await withTimeout(call, ms, name);
      }
      if (name === 'control_cctv' || name === 'control_radio' || name === 'control_scene') {
        return await withTimeout(call, 12000, name);
      }
      return await withTimeout(call, 15000, name);
    } catch (error) {
      return { ok: false, error: error?.message || `${name} failed` };
    }
  };

  const pause = async (gen, ms) => {
    const wait = Math.max(0, Number(ms) || 0);
    if (!wait || !alive(gen)) return;
    // Keep leader lease fresh during long city holds (~160s episodes).
    const slice = 15000;
    let left = wait;
    while (left > 0 && alive(gen)) {
      heartbeatLeader();
      const step = Math.min(slice, left);
      await sleepFn(step);
      left -= step;
    }
  };

  const lockDistanceKm = (result, city) => {
    const lat1 = Number(result?.latitude);
    const lon1 = Number(result?.longitude);
    const lat2 = Number(city?.latitude);
    const lon2 = Number(city?.longitude);
    if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const flyLocked = (result, city, maxKm = 750) => {
    if (!result || result.ok === false) return false;
    if (result.timedOut) return false;
    // fly_to_location with waitForArrival:false echoes request lat/lon immediately.
    // Trust lock only when the runner reports arrived (or omits the field after a wait).
    if (result.arrived === false) return false;
    const d = lockDistanceKm(result, city);
    if (d == null) {
      const label = String(result.label || '').toLowerCase();
      const cityLabel = String(city?.label || city?.query || '').toLowerCase();
      const key = cityLabel.split(',')[0].trim();
      return !!key && label.includes(key);
    }
    return d <= maxKm;
  };

  const showStreet = (result, fallback) => {
    const dest = {
      latitude: Number(result?.latitude ?? fallback?.latitude),
      longitude: Number(result?.longitude ?? fallback?.longitude),
      label: result?.label || fallback?.label || fallback?.query,
    };
    if (!Number.isFinite(dest.latitude) || !Number.isFinite(dest.longitude)) {
      if (!dest.label) return;
    }
    try { streetView?.(dest); } catch { /* ignore */ }
  };

  const skipEmpty = (result, cityLabel) => {
    if (!isEmptyOrFallbackResult(result)) return false;
    bubble(`Cameras are napping in ${cityLabel} — we will take the streets ourselves.`);
    return true;
  };

  const clearGarnish = async (garnish) => {
    if (!garnish) return;
    if (garnish.kind === 'style') {
      await runTool('set_visual_style', { style: 'normal' });
      return;
    }
    if (garnish.kind === 'layer') {
      await runTool('set_layer_visibility', { layerId: garnish.args.layerId, enabled: false });
      return;
    }
    if (garnish.kind === 'preset') {
      await runTool('set_context_mode', { mode: 'off' });
      return;
    }
    if (garnish.kind === 'radio') {
      await runTool('control_radio', { action: 'disable' });
      return;
    }
    if (garnish.kind === 'cctv') {
      await runTool('control_cctv', { action: 'disable' });
      return;
    }
    if (garnish.kind === 'scene') {
      await runTool('control_scene', { action: 'stop' });
    }
  };

  const applyGarnish = async (garnish) => {
    await clearGarnish(previousGarnish);
    previousGarnish = null;
    if (!garnish) return;
    // CCTV nearest needs the layer enabled first; enable alone can still report enabled:false.
    if (garnish.kind === 'cctv') {
      if (cctvKnownDead) {
        previousGarnish = garnish;
        return { ok: false, error: 'cctv-unavailable', cameraCount: 0 };
      }
      const en = await runTool('control_cctv', { action: 'enable' });
      if (en?.enabled !== true) {
        cctvKnownDead = true;
        previousGarnish = garnish;
        return en || { ok: false, error: 'cctv-enable-failed', cameraCount: 0 };
      }
      const result = await runTool('control_cctv', { action: 'nearest' });
      previousGarnish = garnish;
      return result;
    }
    // Traffic Overpass can sit on REFRESHING LIVE DATA for minutes — soft-enable.
    if (garnish.kind === 'layer' && garnish.args?.layerId === 'traffic') {
      const result = await runTool('set_layer_visibility', { layerId: 'traffic', enabled: true });
      previousGarnish = garnish;
      if (result?.timedOut) {
        bubble('Street traffic is still warming — we keep moving.');
      }
      return result;
    }
    const result = await runTool(garnish.tool, garnish.args);
    // Radio enable leaves stationId null / audio stopped — pick a station and play.
    if (garnish.kind === 'radio' && result?.ok !== false) {
      if (!result?.stationId || result?.audioState === 'stopped') {
        const next = await runTool('control_radio', { action: 'next' });
        previousGarnish = garnish;
        return next || result;
      }
    }
    previousGarnish = garnish;
    return result;
  };

  const stopOrbit = async () => {
    await runTool('move_camera', { motion: 'stop' });
  };

  const runHook = async (gen, plan) => {
    const hook = plan.hook;
    if (hook.kind === 'orbit') {
      await runTool('move_camera', {
        motion: 'orbit', direction: 'right', speed: 'slow', mode: 'continuous',
      });
      bubble(hook.line);
      await pause(gen, timings.orbitFillerMs);
      if (alive(gen)) await stopOrbit();
      return;
    }
    // GEV_AP_SOFT_FLY_FIRST_V1: landmark hooks rarely settle within the 56s arrival wait
    // under dual-puppeteer stream load — non-blocking fly + short settle saves ~1m/hop.
    const hasHookCoords = Number.isFinite(Number(hook.latitude)) && Number.isFinite(Number(hook.longitude));
    const hookArgs = hasHookCoords
      ? { latitude: Number(hook.latitude), longitude: Number(hook.longitude), viewMode: 'close', waitForArrival: false }
      : { query: hook.query, viewMode: 'close', waitForArrival: false };
    let fly = await runTool('fly_to_location', hookArgs);
    if (hasHookCoords) {
      fly = {
        ok: true,
        softLock: true,
        latitude: Number(hook.latitude),
        longitude: Number(hook.longitude),
        label: hook.label || hook.query,
      };
    }
    if (!alive(gen)) return;
    if (hook.kind === 'thermal') {
      await runTool('set_visual_style', { style: 'thermal' });
    }
    showStreet(fly, hook);
    bubble(hook.line);
    await pause(gen, Math.min(timings.hookHoldMs, 12_000));
    if (hook.kind === 'thermal' && alive(gen)) {
      await runTool('set_visual_style', { style: 'normal' });
    }
  };

  const runEpisode = async (gen, plan) => {
    await runHook(gen, plan);
    if (!alive(gen)) return;

    const vibe = plan.city.vibe ? ` — ${plan.city.vibe}` : '';
    bubble(`Next stop: ${plan.city.label}${vibe}.`);
    const hasCoords = Number.isFinite(Number(plan.city.latitude)) && Number.isFinite(Number(plan.city.longitude));
    // GEV_AP_SOFT_FLY_FIRST_V1: under dual-puppeteer YT load, waitForArrival overview
    // timed out on nearly every city (chat full of "Still settling") and burned ~56s
    // before the soft-lock fallback — which pushed median hops over the 390s budget.
    let overview;
    if (hasCoords) {
      await runTool('fly_to_location', {
        latitude: Number(plan.city.latitude),
        longitude: Number(plan.city.longitude),
        viewMode: 'overview',
        waitForArrival: false,
      });
      overview = {
        ok: true,
        softLock: true,
        latitude: Number(plan.city.latitude),
        longitude: Number(plan.city.longitude),
        label: plan.city.label,
        arrived: true,
      };
      bubble(`Opening over ${plan.city.label} — traveler overview.`);
      await pause(gen, 8000);
      // GEV_AP_SOFT_FLY_CAMCHECK_OW0153: soft-fly fabricates arrived=true; if the
      // Cesium render loop was latched off, the camera never left the prior city.
      // Verify lock against the live camera and hard-snap when still far.
      try {
        const v = globalThis.window?.__godsEyeView?.viewer;
        const Cesium = globalThis.window?.Cesium || globalThis.window?.__CESIUM__;
        const cart = v?.camera?.positionCartographic;
        if (cart && Number.isFinite(Number(plan.city.latitude)) && Number.isFinite(Number(plan.city.longitude))) {
          const camLat = (cart.latitude * 180) / Math.PI;
          const camLon = (cart.longitude * 180) / Math.PI;
          const d = lockDistanceKm(
            { ok: true, arrived: true, latitude: camLat, longitude: camLon },
            plan.city,
          );
          if (d != null && d > 750) {
            bubble(`Camera lag over ${plan.city.label} — hard lock.`);
            try {
              const widget = v.cesiumWidget || v._cesiumWidget;
              if (widget) widget._renderLoopRunning = false;
              v.useDefaultRenderLoop = true;
              if (widget) widget.useDefaultRenderLoop = true;
              v.clock.shouldAnimate = true;
              v.clock.canAnimate = true;
            } catch { /* ignore */ }
            const retry = await runTool('fly_to_location', {
              latitude: Number(plan.city.latitude),
              longitude: Number(plan.city.longitude),
              viewMode: 'overview',
              waitForArrival: true,
            });
            let d2 = null;
            try {
              const c2 = v.camera.positionCartographic;
              d2 = lockDistanceKm(
                { ok: true, arrived: true, latitude: (c2.latitude * 180) / Math.PI, longitude: (c2.longitude * 180) / Math.PI },
                plan.city,
              );
            } catch { /* ignore */ }
            if ((d2 == null || d2 > 750) && Cesium && v?.camera?.setView) {
              v.camera.cancelFlight?.();
              v.camera.setView({
                destination: Cesium.Cartesian3.fromDegrees(
                  Number(plan.city.longitude),
                  Number(plan.city.latitude),
                  28000,
                ),
              });
              overview = {
                ok: true,
                softLock: true,
                hardSnap: true,
                latitude: Number(plan.city.latitude),
                longitude: Number(plan.city.longitude),
                label: plan.city.label,
                arrived: true,
              };
            } else if (retry && retry.ok !== false) {
              overview = { ...overview, ...(retry || {}), softLock: false };
            }
          }
        }
      } catch { /* ignore camera check */ }
    } else {
      overview = await runTool('fly_to_location', {
        query: plan.city.query,
        viewMode: 'overview',
        waitForArrival: true,
      });
      if (!alive(gen)) return;
      if (!flyLocked(overview, plan.city) && plan.city.query) {
        overview = await runTool('fly_to_location', {
          query: plan.city.query,
          viewMode: 'overview',
          waitForArrival: true,
        });
      }
      if (!alive(gen)) return;
      if (!flyLocked(overview, plan.city)) {
        bubble(`Could not lock ${plan.city.label} — skipping ahead.`);
        return false;
      }
    }
    if (!alive(gen)) return;
    const overviewSoft = overview?.softLock === true;
    await pause(gen, timings.cityHoldMs);
    if (!alive(gen)) return;

    // Live Open-Meteo weather for this stop (free public API, no key).
    let stormRadarOn = false;
    try {
      const wx = await fetchOpenMeteoWeather(plan.city);
      if (alive(gen) && wx?.ok && wx.line) bubble(wx.line);
      else if (alive(gen) && wx && !wx.ok) {
        bubble(`Weather feed hiccup over ${plan.city.label} — flying on vibes.`);
      }
      if (alive(gen) && wx?.ok && isPrecipWeatherCode(wx.code)) {
        const radar = await runTool('set_layer_visibility', {
          layerId: 'rainviewer-radar',
          enabled: true,
        });
        if (radar?.ok !== false) {
          stormRadarOn = true;
          bubble(`RainViewer live radar on — precip showing over ${plan.city.label}.`);
        }
      }
    } catch { /* ignore */ }
    if (!alive(gen)) return;

    // Prefer seed lat/lon for street pass; wait for arrival so shoes match the HUD.
    let street;
    // Soft-lock overview already means arrival waits will likely fail — go straight
    // to seed thumbs + non-blocking close fly instead of another 56–112s stack.
    if (overviewSoft && hasCoords) {
      await runTool('fly_to_location', {
        latitude: Number(plan.city.latitude),
        longitude: Number(plan.city.longitude),
        viewMode: 'close',
        waitForArrival: false,
      });
      street = {
        ok: true,
        softLock: true,
        latitude: Number(plan.city.latitude),
        longitude: Number(plan.city.longitude),
        label: plan.city.label,
      };
    } else {
      street = hasCoords
        ? await runTool('fly_to_location', {
            latitude: Number(plan.city.latitude),
            longitude: Number(plan.city.longitude),
            viewMode: 'close',
            waitForArrival: true,
          })
        : await runTool('fly_to_location', {
            query: plan.city.streetQuery || plan.city.query,
            viewMode: 'close',
            waitForArrival: true,
          });
      if (!flyLocked(street, plan.city) && (plan.city.streetQuery || plan.city.query) && !(street?.timedOut && hasCoords)) {
        if (street?.timedOut) await pause(gen, 3000);
        street = await runTool('fly_to_location', {
          query: plan.city.streetQuery || plan.city.query,
          viewMode: 'close',
          waitForArrival: true,
        });
      }
      if (!flyLocked(street, plan.city) && hasCoords && (street?.ok === false || street?.timedOut || !flyLocked(street, plan.city))) {
        await runTool('fly_to_location', {
          latitude: Number(plan.city.latitude),
          longitude: Number(plan.city.longitude),
          viewMode: 'close',
          waitForArrival: false,
        });
        street = {
          ok: true,
          softLock: true,
          latitude: Number(plan.city.latitude),
          longitude: Number(plan.city.longitude),
          label: plan.city.label,
        };
      }
    }
    if (!alive(gen)) return;
    showStreet(street, plan.city);
    if (flyLocked(street, plan.city) || street?.ok !== false) {
      if (street?.softLock) {
        bubble(`Street thumbs over ${plan.city.label} — camera catching up.`);
      } else {
        bubble(`Street-level in ${plan.city.label}. Shoes on the ground.`);
      }
    } else {
      bubble(`Street pass soft-miss over ${plan.city.label} — holding the overview.`);
    }
    if (plan.index % 2 === 1) {
      bubble(`Quick hit: like if ${plan.city.label} looks worth the trip — comment your take.`);
    }

    // Street cam snack: enable then nearest. If the layer will not arm, say so once per session.
    if (!cctvKnownDead) {
      const cctvEn = await runTool('control_cctv', { action: 'enable' });
      let cctv = cctvEn;
      if (cctvEn?.enabled === true) {
        cctv = await runTool('control_cctv', { action: 'nearest' });
      } else {
        cctvKnownDead = true;
      }
      if (alive(gen)) {
        if (isEmptyOrFallbackResult(cctv) || cctvEn?.enabled !== true) {
          cctvKnownDead = true;
          if (!cctvNapAnnounced) {
            skipEmpty(cctv, plan.city.label);
            cctvNapAnnounced = true;
          }
        } else {
          bubble(`Live street cam locked in ${plan.city.label}.`);
        }
      }
    }
    await pause(gen, timings.streetHoldMs);
    if (!alive(gen)) return;

    const garnishResult = await applyGarnish(plan.garnish);
    if (!alive(gen)) return;
    if (plan.garnish.kind === 'layer' && isEmptyOrFallbackResult(garnishResult)) {
      bubble(`Traffic is a ghost town over ${plan.city.label} — one garnish was enough.`);
    } else if (plan.garnish.kind === 'cctv' && isEmptyOrFallbackResult(garnishResult)) {
      if (!cctvNapAnnounced) {
        skipEmpty(garnishResult, plan.city.label);
        cctvNapAnnounced = true;
      } else {
        bubble(`Skipping empty cams in ${plan.city.label} — street view carries this beat.`);
      }
    } else if (plan.garnish.kind === 'radio' && garnishResult?.stationId) {
      bubble(plan.garnish.traveler || plan.garnish.line);
    } else if (plan.garnish.kind === 'radio') {
      bubble(`Radio dial is quiet over ${plan.city.label} — we keep walking.`);
    } else {
      bubble(plan.garnish.traveler || plan.garnish.line);
    }
    await pause(gen, timings.garnishHoldMs);
    if (!alive(gen)) return;

    bubble(plan.question);
    await pause(gen, Math.max(8_000, Math.floor(timings.engageMs * 0.55)));
    if (!alive(gen)) return;

    // Explicit YouTube growth ask — like / subscribe / comment about this stop.
    if (plan.cta) {
      bubble(plan.cta);
      await pause(gen, Math.max(10_000, Math.floor(timings.engageMs * 0.7)));
      if (!alive(gen)) return;
    }

    await clearGarnish(previousGarnish);
    previousGarnish = null;
    if (stormRadarOn) {
      await runTool('set_layer_visibility', { layerId: 'rainviewer-radar', enabled: false });
      stormRadarOn = false;
    }
    if (plan.reset === 'gods-eye-view') {
      await runTool('zoom_to_globe', {});
      bubble('Back to the whole Earth.');
    } else {
      await runTool('apply_default_view', {});
      bubble('Default view. Next city incoming.');
    }
    await pause(gen, timings.orbitFillerMs);
    return true;
  };

  const remember = (arr, id) => {
    if (!id) return;
    arr.push(id);
    while (arr.length > REMEMBER) arr.shift();
  };

  const recordVisit = (plan) => {
    const row = {
      at: Date.now(),
      episode,
      cityId: plan.city?.id,
      city: plan.city?.label,
      garnishId: plan.garnish?.id,
      garnish: plan.garnish?.id,
      vibe: plan.city?.vibe || '',
    };
    visitLog.push(row);
    while (visitLog.length > 80) visitLog.shift();
    try {
      globalThis.window?.localStorage?.setItem?.(
        'gev-auto-pilot-visit-log',
        JSON.stringify(visitLog.slice(-40)),
      );
    } catch { /* ignore */ }
    remember(recentCityIds, plan.city?.id);
    remember(recentGarnishIds, plan.garnish?.id);
    // GEV_AP_HOOK_VARIETY_V1: keep hook memory under catalog size so pickAvoiding stays fresh.
    remember(recentHookIds, plan.hook?.id);
    while (recentHookIds.length > Math.max(4, AUTO_PILOT_HOOKS.length - 2)) recentHookIds.shift();
  };

  const loop = async (gen) => {
    try {
      while (alive(gen) && episode < maxEpisodes) {
        try {
          // Prefer garnishes missing from the last full pool window (not the
          // entire 80-deep visitLog), so styles like anime resurface every
          // rotation instead of staying starved after a single early hit.
          const coverN = Math.max(AUTO_PILOT_GARNISHES.length, REMEMBER * 2);
          let plan = planEpisode(episode, {
            recentCityIds: [...recentCityIds],
            recentGarnishIds: [...recentGarnishIds],
            recentHookIds: [...recentHookIds],
            currentStop: currentStop ? { ...currentStop } : null,
            usedGarnishIds: visitLog.slice(-coverN).map((row) => row && row.garnishId).filter(Boolean),
          });
          // Viewer weather desk: honor chat/YouTube city requests, interleaved
          // with worldwide traveler hops so a burst (or self-echo) cannot own the show.
          // GEV_AP_WX_SELFFEED_V1
          if (weatherQueue.length && (episode % 2 === 0)) {
            const req = weatherQueue.shift();
            if (req?.city) {
              plan = {
                ...plan,
                city: req.city,
                question: `You asked for weather in ${req.city.label}. Comment another city anytime.`,
                cta: `Like + subscribe for 24/7 Earth weather. Comment the next city.`,
                fromWeatherRequest: true,
                requester: req.author || '',
              };
              bubble(
                req.author
                  ? `@${String(req.author || "").replace(/^@+/, "")} asked for weather in ${req.city.label} — taking us there.`
                  : `Chat asked for weather in ${req.city.label} — taking us there.`,
              );
            }
          }
          currentStop = plan.city ? { ...plan.city } : null;
          // GEV_AP_EPISODE_BUDGET_V1: never let one hop freeze the show forever.
          // On timeout, bump generation so the hung runEpisode sees !alive and dies,
          // then relaunch a fresh loop (finally will not clear running).
          {
            // GEV_AP_HOP_BUDGET_VOICE_V1: 6.5m budget (was 5m) under dual-puppeteer load;
            // timeout bubble keeps traveler/YouTuber voice instead of sterile soft-orbit.
            const raced = await withTimeout(Promise.resolve().then(() => runEpisode(gen, plan)), 390000, "runEpisode");
            if (!alive(gen)) break;
            if (raced && raced.timedOut) {
              // GEV_AP_TIMEOUT_RECORD_VISIT_V1: still stamp the planned city so stall age
              // and garnish coverage advance even when runEpisode soft-locks.
              try {
                const city = plan?.city?.label || "the next stop";
                const vibe = plan?.city?.vibe ? ` — ${plan.city.vibe}` : "";
                // GEV_AP_WRAP_PUNCT_V1: traveler lines already end with '.' — strip before glue.
                const g = String(plan?.garnish?.traveler || plan?.garnish?.line || plan?.garnish?.id || "god-mode beat")
                  .replace(/[.!?\s]+$/u, "");
                bubble(`Wrapping ${city}${vibe} after a long hop — ${g}. Next city incoming.`);
              } catch { /* ignore */ }
              try { if (plan) recordVisit(plan); } catch { /* ignore */ }
              episode += 1;
              generation += 1;
              const nextGen = generation;
              heartbeatLeader();
              loopPromise = loop(nextGen);
              break;
            }
            heartbeatLeader();
            // GEV_AP_RECORD_SKIP_VISIT_V1: stamp visits for both lock-success (true)
            // and lock-skip (false). Only undefined (!alive early-exit) skips the stamp
            // so stall age + garnish coverage still advance after soft-miss hops.
            if (raced === true || raced === false) recordVisit(plan);
            episode += 1;
          }
        } catch (err) {
          // One bad hop must not end the live show.
          if (!alive(gen)) break;
          try {
            bubble('Soft orbit — recovering the next hop.');
          } catch { /* ignore */ }
          heartbeatLeader();
          episode += 1;
          await pause(gen, 5000);
        }
      }
    } finally {
      if (gen === generation) {
        running = false;
      }
    }
  };

  const start = () => {
    if (running) {
      return { ok: true, already: true, reply: 'Already on auto-pilot.' };
    }
    if (isLocwObserverTab()) {
      return { ok: true, already: true, yielded: true, observer: true, reply: 'Already on auto-pilot.' };
    }
    const claim = claimLeadership();
    if (!claim.ok) {
      // Another fresh tab already flies the show — do not start a rival loop.
      return { ok: true, already: true, yielded: true, reply: 'Already on auto-pilot.' };
    }
    running = true;
    generation += 1;
    // Retry CCTV each new show in case catalog/layer came back.
    cctvKnownDead = false;
    cctvNapAnnounced = false;
    const gen = generation;
    bubble(AUTO_PILOT_ON_REPLY);
    loopPromise = loop(gen);
    return { ok: true, reply: AUTO_PILOT_ON_REPLY };
  };

  const stop = () => {
    const wasRunning = running;
    running = false;
    generation += 1;
    previousGarnish = null;
    void stopOrbit();
    clearLeaderIfOurs();
    if (wasRunning) bubble(AUTO_PILOT_OFF_REPLY);
    return {
      ok: true,
      stopped: wasRunning,
      reply: AUTO_PILOT_OFF_REPLY,
    };
  };

  const enqueueWeatherRequest = async (textValue, meta = {}) => {
    // GEV_AP_WX_SELFFEED_V1
    const authorNorm = String(meta.author || '').replace(/^@+/, '').trim().toLowerCase();
    if (
      !authorNorm
      || authorNorm === 'cloudcomputerai'
      || authorNorm === 'cloudy'
      || authorNorm === 'hermes'
      || authorNorm.includes('cloudcomputer')
      || meta.fromOwner === true
      || meta.isChatOwner === true
    ) {
      // Empty author on YT owner echo is common; still reject known self handles.
      if (
        authorNorm === 'cloudcomputerai'
        || authorNorm === 'cloudy'
        || authorNorm === 'hermes'
        || authorNorm.includes('cloudcomputer')
        || meta.fromOwner === true
        || meta.isChatOwner === true
      ) {
        return { ok: false, error: 'owner-self-echo' };
      }
    }
    const parsed = parseWeatherCityRequest(textValue);
    if (!parsed) return { ok: false, error: 'not-a-weather-request' };
    const city = await resolveWeatherPlace(parsed.query);
    if (!city || !Number.isFinite(city.latitude)) {
      bubble(`Could not find weather coords for "${parsed.query}". Try another city name.`);
      return { ok: false, error: 'geocode-failed', query: parsed.query };
    }
    // Cap desk depth so self-feed / burst chat cannot starve worldwide traveler hops.
    const WEATHER_QUEUE_MAX = 4;
    if (weatherQueue.length >= WEATHER_QUEUE_MAX) {
      return { ok: false, error: 'weather-queue-full', queueLength: weatherQueue.length, city };
    }
    // Dedupe same city already waiting.
    if (weatherQueue.some((row) => row?.city?.id === city.id || row?.city?.label === city.label)) {
      return { ok: false, error: 'weather-queue-duplicate', city, queueLength: weatherQueue.length };
    }
    weatherQueue.push({
      city,
      author: String(meta.author || '').replace(/^@+/, '').slice(0, 40),
      raw: parsed.raw,
      at: Date.now(),
    });
    bubble(
      meta.author
        ? `Queued weather hop for @${String(meta.author || '').replace(/^@+/, '').slice(0, 40)} → ${city.label}.`
        : `Queued weather hop → ${city.label}. Coming up.`,
    );
    return { ok: true, city, queueLength: weatherQueue.length };
  };

  
  // GEV_AP_STALL_RESTART_V1 + GEV_AP_STALL_GEN_ANCHOR_V1:
  // running=true can hide a hung runEpisode (start no-ops). If no NEW_VISIT for
  // STALL_MS, bump generation and relaunch. Stall age is anchored to the current
  // generation start so hydrated pre-restart visitLog cannot instantly thrash gen.
  try {
    const STALL_MS = 480000; // ~8 min — live beat is ~4–5m; only unstick true hangs
    let lastStallAt = 0;
    let stallGen = generation;
    let stallAnchorAt = Date.now();
    globalThis.setInterval?.(() => {
      try {
        if (!running) return;
        if (globalThis.window?.sessionStorage?.getItem?.("gev:auto-pilot") !== "on") return;
        if (readLeader()?.tabId && readLeader().tabId !== tabId) return;
        const now = Date.now();
        if (stallGen !== generation) {
          stallGen = generation;
          stallAnchorAt = now;
          return;
        }
        if (lastStallAt && now - lastStallAt < STALL_MS) return;
        const last = visitLog[visitLog.length - 1];
        const visitAt = last?.at != null ? Number(last.at) : 0;
        const progressAt = Math.max(visitAt, stallAnchorAt);
        const age = now - progressAt;
        if (!Number.isFinite(age) || age < STALL_MS) return;
        lastStallAt = now;
        try {
          bubble("Soft orbit — unsticking a long hop.");
        } catch { /* ignore */ }
        generation += 1;
        stallGen = generation;
        stallAnchorAt = Date.now();
        const gen = generation;
        heartbeatLeader();
        loopPromise = loop(gen);
      } catch { /* ignore */ }
    }, 30000);
  } catch { /* ignore */ }

// Sess watchdog (GEV_AP_LEADER_HEARTBEAT_V1): HMR remount or ghost leader
  // can leave gev:auto-pilot=on with running=false. Reclaim after lease ages.
  try {
    globalThis.setInterval?.(() => {
      try {
        if (running) return;
        if (globalThis.window?.sessionStorage?.getItem?.('gev:auto-pilot') !== 'on') return;
        const cur = readLeader();
        const age = cur?.at != null ? Date.now() - Number(cur.at) : Infinity;
        if (cur?.tabId && cur.tabId !== tabId && Number.isFinite(age) && age < 25000) return;
        start();
      } catch { /* ignore */ }
    }, 20000);
  } catch { /* ignore */ }

  return {
    start,
    stop,
    isRunning: () => running,
    getState: () => ({
      running,
      episode,
      generation,
      tabId,
      leader: readLeader(),
      isLeader: readLeader()?.tabId === tabId,
      recentCityIds: [...recentCityIds],
      recentGarnishIds: [...recentGarnishIds],
      recentHookIds: [...recentHookIds],
      visitLog: visitLog.slice(-20),
      weatherQueueLength: weatherQueue.length,
    }),
    configure,
    enqueueWeatherRequest,
    clearWeatherQueue: () => {
      const n = weatherQueue.length;
      weatherQueue.length = 0;
      return { ok: true, cleared: n };
    },
    waitForIdle: () => loopPromise || Promise.resolve(),
  };
}
