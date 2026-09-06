import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_PILOT_GARNISHES, AUTO_PILOT_OFF_REPLY, AUTO_PILOT_ON_REPLY, AUTO_PILOT_SEED_CITIES, AUTO_PILOT_YT_CTAS, OPEN_METEO_CODE_LABELS, createAutoPilotDirector, fetchOpenMeteoWeather, isEmptyOrFallbackResult, parseAutoPilotIntent, parseWeatherCityRequest, pickAvoiding, planEpisode, resolveWeatherPlace } from './autoPilotDirector.js';

test('parseAutoPilotIntent maps slash and NL start/stop', () => {
  assert.equal(parseAutoPilotIntent('/auto-pilot'), 'start');
  assert.equal(parseAutoPilotIntent('/autopilot'), 'start');
  assert.equal(parseAutoPilotIntent('/auto-pilot on'), 'start');
  assert.equal(parseAutoPilotIntent('/auto-pilot off'), 'stop');
  assert.equal(parseAutoPilotIntent('/auto-pilot stop'), 'stop');
  assert.equal(parseAutoPilotIntent('run on autopilot'), 'start');
  assert.equal(parseAutoPilotIntent('start auto-pilot'), 'start');
  assert.equal(parseAutoPilotIntent('start autopilot please'), 'start');
  assert.equal(parseAutoPilotIntent('stop autopilot'), 'stop');
  assert.equal(parseAutoPilotIntent('turn off auto-pilot'), 'stop');
  assert.equal(parseAutoPilotIntent('fly to Tokyo'), null);
  assert.equal(parseAutoPilotIntent('/fly Paris'), null);
});

test('planEpisode picks cities and one garnish while avoiding recent ids', () => {
  const a = planEpisode(0, { recentCityIds: [], recentGarnishIds: [], rand: () => 0.1 });
  const b = planEpisode(1, {
    recentCityIds: [a.city.id],
    recentGarnishIds: [a.garnish.id],
    rand: () => 0.7,
  });
  assert.ok(a.city?.id);
  assert.ok(a.garnish?.id);
  assert.notEqual(a.city.id, b.city.id);
  assert.ok(AUTO_PILOT_SEED_CITIES.length >= 30);
  assert.ok(AUTO_PILOT_GARNISHES.length >= 12);
});


test('isEmptyOrFallbackResult skips empty CCTV / traffic FALLBACK', () => {
  assert.equal(isEmptyOrFallbackResult(null), true);
  assert.equal(isEmptyOrFallbackResult({ ok: false, error: 'CCTV layer unavailable' }), true);
  assert.equal(isEmptyOrFallbackResult({ ok: true, source: 'FALLBACK', cameraCount: 0 }), true);
  assert.equal(isEmptyOrFallbackResult({ ok: true, error: 'traffic FALLBACK' }), true);
  assert.equal(isEmptyOrFallbackResult({ ok: true, cameraCount: 3, action: 'control_cctv' }), false);
});

test('director start/stop posts Hermes lines and calls globe tools, not orbit-only', async () => {
  const calls = [];
  const bubbles = [];
  const director = createAutoPilotDirector({
    runner: async (name, args) => {
      calls.push({ name, args });
      if (name === 'control_cctv') {
        return { ok: false, error: 'CCTV layer unavailable' };
      }
      return { ok: true, name, latitude: 40.76, longitude: -73.98, label: args?.query || name };
    },
    say: (line) => bubbles.push(line),
    sleep: async () => {},
    maxEpisodes: 2,
    timings: {
      hookHoldMs: 0,
      cityHoldMs: 0,
      streetHoldMs: 0,
      garnishHoldMs: 0,
      engageMs: 0,
      orbitFillerMs: 0,
    },
  });

  const started = director.start();
  assert.equal(started.ok, true);
  assert.equal(started.reply, AUTO_PILOT_ON_REPLY);
  assert.equal(bubbles[0], AUTO_PILOT_ON_REPLY);
  assert.equal(director.isRunning(), true);
  assert.equal(director.start().already, true);

  await director.waitForIdle();

  const tools = calls.map((c) => c.name);
  assert.ok(tools.includes('fly_to_location'), 'must fly, not only orbit');
  assert.ok(calls.some((c) => c.name === 'fly_to_location' && c.args?.viewMode === 'close'));
  assert.ok(calls.some((c) => c.name === 'fly_to_location' && c.args?.viewMode === 'overview'));
  assert.ok(
    tools.includes('set_visual_style')
    || tools.includes('set_layer_visibility')
    || tools.includes('run_view_preset'),
    'exactly one garnish family per episode',
  );
  assert.ok(bubbles.some((line) => /napping|streets ourselves/i.test(line)));
  assert.ok(bubbles.some((line) => /Next stop:/i.test(line)));
  assert.ok(bubbles.some((line) => /Street-level/i.test(line)));

  const stopped = director.stop();
  assert.equal(stopped.reply, AUTO_PILOT_OFF_REPLY);
  assert.equal(director.isRunning(), false);
});

test('director stop ends the loop before the next city', async () => {
  let resolveSleep;
  const sleepGate = new Promise((resolve) => { resolveSleep = resolve; });
  let sleeps = 0;
  const director = createAutoPilotDirector({
    runner: async () => ({ ok: true }),
    say: () => {},
    sleep: async () => {
      sleeps += 1;
      if (sleeps === 1) await sleepGate;
    },
    timings: {
      hookHoldMs: 1,
      cityHoldMs: 1,
      streetHoldMs: 1,
      garnishHoldMs: 1,
      engageMs: 1,
      orbitFillerMs: 1,
    },
  });
  director.start();
  director.stop();
  resolveSleep();
  await director.waitForIdle();
  assert.equal(director.isRunning(), false);
  assert.ok(director.getState().episode <= 1);
});

test('planEpisode includes a YouTube like/subscribe/comment CTA', () => {
  const plan = planEpisode(0, { rand: () => 0.25 });
  assert.ok(plan.cta);
  assert.match(plan.cta, /like|subscribe|comment/i);
  assert.ok(AUTO_PILOT_YT_CTAS.length >= 6);
});

test('fetchOpenMeteoWeather formats a traveler weather line', async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      current: {
        temperature_2m: 21.4,
        weather_code: 2,
        wind_speed_10m: 12.2,
        relative_humidity_2m: 55,
      },
    }),
  });
  const wx = await fetchOpenMeteoWeather(
    { latitude: 48.85, longitude: 2.35, label: 'Paris' },
    { fetchImpl: fakeFetch },
  );
  assert.equal(wx.ok, true);
  assert.match(wx.line, /Paris/);
  assert.match(wx.line, /21°C/);
  assert.match(wx.line, /partly cloudy/);
  assert.ok(OPEN_METEO_CODE_LABELS[2]);
});

test('parseWeatherCityRequest extracts a city for the weather desk', () => {
  assert.equal(parseWeatherCityRequest('weather in Tokyo')?.query, 'Tokyo');
  assert.equal(parseWeatherCityRequest("what's the weather in Lagos")?.query, 'Lagos');
  assert.equal(parseWeatherCityRequest('hello chat'), null);
});

test('resolveWeatherPlace hits seed cities without network', async () => {
  const place = await resolveWeatherPlace('Paris');
  assert.ok(place);
  assert.equal(place.label, 'Paris');
  assert.ok(Number.isFinite(place.latitude));
});
