import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WATCHER_DEFAULTS,
  clampChunkDurationSec,
  clampChunkOverlapSec,
  computeChunkWindow,
  normalizeWatcherFlags,
  shouldUseVideoIngest,
  effectivePollMs,
  normalizeDeskFromModel,
  buildVideoSystemPrompt,
  produceDeskJsonFromVideo,
} from './ccaiWatcherVideo.js';

test('watcher flag defaults are OFF / captions', () => {
  const f = normalizeWatcherFlags({});
  assert.equal(f.watcherV1Enabled, false);
  assert.equal(f.ingestMode, 'captions');
  assert.equal(f.chunkDurationSec, WATCHER_DEFAULTS.chunkDurationSec);
  assert.equal(f.chunkOverlapSec, WATCHER_DEFAULTS.chunkOverlapSec);
  assert.equal(f.deleteRemoteFilesImmediately, true);
  assert.equal(f.watcherModelId, WATCHER_DEFAULTS.watcherModelId);
});

test('clamp chunk duration to 25–30', () => {
  assert.equal(clampChunkDurationSec(10), 25);
  assert.equal(clampChunkDurationSec(27), 27);
  assert.equal(clampChunkDurationSec(40), 30);
  assert.equal(clampChunkDurationSec('29'), 29);
  assert.equal(clampChunkDurationSec('nope'), 30);
});

test('clamp overlap to 3–5 and below duration', () => {
  assert.equal(clampChunkOverlapSec(1, 30), 3);
  assert.equal(clampChunkOverlapSec(4, 30), 4);
  assert.equal(clampChunkOverlapSec(9, 30), 5);
  assert.equal(clampChunkOverlapSec(5, 25), 5);
});

test('computeChunkWindow adds lead overlap', () => {
  const w = computeChunkWindow({ chunkDurationSec: 30, chunkOverlapSec: 4 });
  assert.equal(w.durationSec, 30);
  assert.equal(w.overlapSec, 4);
  assert.equal(w.recordSec, 34);
});

test('shouldUseVideoIngest respects enable + mode', () => {
  assert.equal(shouldUseVideoIngest({ watcherV1Enabled: false, ingestMode: 'gemini_video' }), false);
  assert.equal(shouldUseVideoIngest({ watcherV1Enabled: true, ingestMode: 'captions' }), false);
  assert.equal(shouldUseVideoIngest({ watcherV1Enabled: true, ingestMode: 'gemini_video' }), true);
  assert.equal(shouldUseVideoIngest({ watcherV1Enabled: true, ingestMode: 'hybrid' }), true);
});

test('effectivePollMs aligns to chunk when watcher video on', () => {
  assert.equal(effectivePollMs(45_000, { watcherV1Enabled: false }), 45_000);
  assert.equal(
    effectivePollMs(20_000, { watcherV1Enabled: true, ingestMode: 'hybrid', chunkDurationSec: 30 }),
    30_000,
  );
  assert.equal(
    effectivePollMs(60_000, { watcherV1Enabled: true, ingestMode: 'gemini_video', chunkDurationSec: 30 }),
    60_000,
  );
});

test('normalizeDeskFromModel scrubs brand and network names', () => {
  const desk = normalizeDeskFromModel({
    headline: 'FOX Weather: storms near City 1',
    place: 'city 2',
    severity: 'WARNING',
    ticker: 'FOX · breaking',
    hermesScript: 'Hermes on CCAI covering the line.',
    bullets: ['CNN radar', 'city 3', 'gusts rising'],
    confidence: 0.8,
    changed: true,
    visualNotes: 'map swirl',
  });
  assert.match(desk.headline, /Cloud Computer AI\.com|storms/i);
  assert.equal(desk.place, 'United States');
  assert.equal(desk.severity, 'WARNING');
  assert.doesNotMatch(desk.ticker, /FOX/i);
  assert.match(desk.hermesScript, /Cloud Computer AI\.com/i);
  assert.doesNotMatch(desk.hermesScript, /\bCCAI\b/);
  assert.ok(desk.bullets.every((b) => !/^city/i.test(b)));
  assert.equal(desk.confidence, 0.8);
  assert.equal(desk.changed, true);
  assert.equal(desk.visualNotes, 'map swirl');
});

test('buildVideoSystemPrompt includes captions when provided', () => {
  const prompt = buildVideoSystemPrompt(
    { headline: 'Prior', place: 'Texas', severity: 'WATCH', ticker: 'T', hermesScript: 'H', bullets: ['b'] },
    'Severe thunderstorm warning for Dallas with 60 mph gusts',
  );
  assert.match(prompt, /MULTIMODAL RULES \(Phase 1a\)/);
  assert.match(prompt, /use VIDEO for visuals\/maps\/graphics/i);
  assert.match(prompt, /use CAPTIONS .* accurate spoken/i);
  assert.match(prompt, /CAPTIONS \(accurate spoken/);
  assert.match(prompt, /Severe thunderstorm warning for Dallas with 60 mph gusts/);
  assert.match(prompt, /PRIOR DESK JSON/);
  assert.match(prompt, /Cloud Computer AI\.com/);
  assert.doesNotMatch(prompt, /CAPTIONS: \(none this tick/);
});

test('buildVideoSystemPrompt video-only when captions empty', () => {
  const prompt = buildVideoSystemPrompt(null, '');
  assert.match(prompt, /CAPTIONS: \(none this tick — video-only\)/);
  assert.doesNotMatch(prompt, /CAPTIONS \(accurate spoken/);
  assert.match(prompt, /use VIDEO for visuals/i);
});

test('produceDeskJsonFromVideo payload includes captions when provided', async () => {
  let capturedBody = null;
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes(':generateContent')) {
      capturedBody = JSON.parse(opts.body || '{}');
      const desk = {
        headline: 'Dallas storms',
        place: 'Dallas',
        severity: 'WARNING',
        ticker: 'WARNING · Dallas storms',
        hermesScript: 'Hermes with Cloud Computer AI.com. Storms near Dallas.',
        bullets: ['gusts 60 mph', 'take cover', 'radar active'],
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: JSON.stringify(desk) }] } }],
        }),
        text: async () => '',
      };
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  const out = await produceDeskJsonFromVideo({
    apiKey: 'test-key',
    fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/abc',
    mimeType: 'video/mp4',
    modelId: 'gemini-2.5-flash',
    preferAgentic: false,
    captionText: 'Severe thunderstorm warning for Dallas',
    fetchImpl,
  });
  assert.ok(capturedBody, 'generateContent body captured');
  const parts = capturedBody?.contents?.[0]?.parts || [];
  assert.ok(parts.some((part) => part.file_data?.file_uri), 'payload has video file_data');
  const textPart = parts.find((part) => typeof part.text === 'string');
  assert.ok(textPart, 'payload has text prompt');
  assert.match(textPart.text, /Severe thunderstorm warning for Dallas/);
  assert.match(textPart.text, /CAPTIONS \(accurate spoken/);
  assert.match(textPart.text, /use VIDEO for visuals/i);
  assert.equal(out.desk.place, 'Dallas');
  assert.equal(out.processing, 'static');
});

test('produceDeskJsonFromVideo still works when captions missing', async () => {
  let capturedBody = null;
  const fetchImpl = async (url, opts = {}) => {
    if (String(url).includes(':generateContent')) {
      capturedBody = JSON.parse(opts.body || '{}');
      const desk = {
        headline: 'Update',
        place: 'United States',
        severity: 'INFO',
        ticker: 'STAND BY',
        hermesScript: 'Hermes with Cloud Computer AI.com. Stand by.',
        bullets: ['monitoring', 'radar', 'desk'],
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: JSON.stringify(desk) }] } }],
        }),
        text: async () => '',
      };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const out = await produceDeskJsonFromVideo({
    apiKey: 'test-key',
    fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/abc',
    mimeType: 'video/mp4',
    modelId: 'gemini-2.5-flash',
    preferAgentic: false,
    captionText: '',
    fetchImpl,
  });
  const textPart = (capturedBody?.contents?.[0]?.parts || []).find((part) => part.text);
  assert.match(textPart.text, /CAPTIONS: \(none this tick — video-only\)/);
  assert.equal(out.desk.severity, 'INFO');
});

