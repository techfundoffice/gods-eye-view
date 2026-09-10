/**
 * Phase 1 Pixel-Identical Rebrand (FOX-only patches)
 *
 * Keep the Watcher frame pixel-identical except where FOX / Fox Weather /
 * foxweather chrome appears. Detect blue+red Fox Weather logo tiles, cover
 * ONLY those bounding boxes, paint Cloud Computer AI.com via approved PNG
 * bug overlays when present (sharp composite), else SVG/text fallback.
 * No edge blankets, no lower-third bars, no headline cropping.
 *
 * @module ccaiPixelRebrand
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const BRAND_SPOKEN = 'Cloud Computer AI.com';
export const BRAND_MARK = 'Cloud Computer AI.com';
export const BRAND_SHORT = 'Cloud Computer AI';

export const OVERLAY_DIR_REL = path.join('public', 'ccai-weather-overlays');
export const OVERLAY_CATALOG_REL = path.join('.gev-cache', 'ccai-overlay-library.json');

const PNG_BUG_FILES = {
  // USER BAN: never use low-res navy plain-text "Cloud Computer / AI.com" SVG tiles.
  // Prefer approved hi-res art only (@2x stack 256x236, top bugs 406x76, shield).
  stack: ['bug-bot-left-stack@2x.png', 'shield-master.png'],
  topRight: ['bug-top-right@2x.png'],
  topLeft: ['bug-top-left.png', 'bug-top-right@2x.png'],
};

async function loadSharp() {
  try {
    const mod = await import('sharp');
    return mod.default || mod;
  } catch {
    return null;
  }
}

function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isPixelRebrandV1Enabled(state = {}) {
  const v = state?.pixelRebrandV1Enabled;
  if (v === false || v === 0 || v === '0' || v === 'false') return false;
  if (v === true || v === 1 || v === '1' || v === 'true') return true;
  return true;
}

export function isUniqueSlideV1Enabled(state = {}) {
  const v = state?.uniqueSlideV1Enabled;
  if (v === false || v === 0 || v === '0' || v === 'false') return false;
  if (v === true || v === 1 || v === '1' || v === 'true') return true;
  // Default OFF — enable from ADMIN when stable
  return false;
}

function isFoxBlue(r, g, b) {
  return b > 110 && b > r + 35 && b > g + 25 && r < 110 && g < 140;
}

function isFoxRed(r, g, b) {
  return r > 150 && r > g + 55 && r > b + 55 && g < 110 && b < 110;
}

/**
 * Connected components for a color predicate inside a ROI.
 */
function colorComponents(data, W, H, { x0, y0, x1, y1 }, pred, {
  minCount = 40,
  maxW = 200,
  maxH = 60,
  minW = 18,
  minH = 8,
} = {}) {
  const seen = new Uint8Array(W * H);
  const out = [];
  const stack = [];
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const id = y * W + x;
      if (seen[id]) continue;
      const i = id * 4;
      if (!pred(data[i], data[i + 1], data[i + 2])) continue;
      let minX = x;
      let minY = y;
      let maxX = x;
      let maxY = y;
      let count = 0;
      stack.length = 0;
      stack.push(id);
      seen[id] = 1;
      while (stack.length) {
        const p = stack.pop();
        const px = p % W;
        const py = (p / W) | 0;
        const ii = p * 4;
        if (!pred(data[ii], data[ii + 1], data[ii + 2])) continue;
        count += 1;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        for (const [nx, ny] of [
          [px - 1, py], [px + 1, py], [px, py - 1], [px, py + 1],
          [px - 1, py - 1], [px + 1, py - 1], [px - 1, py + 1], [px + 1, py + 1],
        ]) {
          if (nx < x0 || ny < y0 || nx >= x1 || ny >= y1) continue;
          const ni = ny * W + nx;
          if (seen[ni]) continue;
          seen[ni] = 1;
          stack.push(ni);
        }
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      if (count >= minCount && w >= minW && h >= minH && w <= maxW && h <= maxH) {
        out.push({ minX, minY, maxX, maxY, w, h, count });
      }
    }
  }
  return out.sort((a, b) => b.count - a.count);
}

function padBox(box, pad, W, H) {
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const r = Math.min(W, box.x + box.w + pad);
  const b = Math.min(H, box.y + box.h + pad);
  return { x, y, w: r - x, h: b - y, role: box.role };
}

/**
 * Detect Fox Weather logo bugs via adjacent blue+red tiles
 * (side-by-side top bug, stacked lower-left bug). Returns tight boxes only.
 *
 * @param {Buffer} rgba
 * @param {number} W
 * @param {number} H
 */
export function detectFoxLogoRegions(rgba, W, H) {
  const reds = colorComponents(
    rgba, W, H,
    { x0: 0, y0: 0, x1: W, y1: H },
    isFoxRed,
    { minCount: 40, maxW: 180, maxH: 50, minW: 20, minH: 8 },
  );

  const logos = [];
  for (const r of reds.slice(0, 12)) {
    // Side-by-side: blue FOX immediately left of red WEATHER (top bug)
    const lx0 = Math.max(0, r.minX - Math.floor(r.w * 1.6));
    const lx1 = Math.min(W, r.minX + 4);
    const ly0 = Math.max(0, r.minY - 6);
    const ly1 = Math.min(H, r.maxY + 6);
    let bCount = 0;
    let bMinX = W;
    let bMinY = H;
    let bMaxX = 0;
    let bMaxY = 0;
    for (let y = ly0; y < ly1; y += 1) {
      for (let x = lx0; x < lx1; x += 1) {
        const i = (y * W + x) * 4;
        if (!isFoxBlue(rgba[i], rgba[i + 1], rgba[i + 2])) continue;
        bCount += 1;
        if (x < bMinX) bMinX = x;
        if (y < bMinY) bMinY = y;
        if (x > bMaxX) bMaxX = x;
        if (y > bMaxY) bMaxY = y;
      }
    }
    const leftBlueW = bCount > 40 ? (bMaxX - bMinX + 1) : 0;
    const leftBlueH = bCount > 40 ? (bMaxY - bMinY + 1) : 0;
    // Side bug: blue tile should be a real block left of red (not a 1px edge).
    if (bCount > 60 && leftBlueW >= Math.max(28, Math.floor(r.w * 0.45)) && leftBlueH >= Math.max(10, Math.floor(r.h * 0.5))) {
      const box = {
        x: bMinX,
        y: Math.min(bMinY, r.minY),
        w: r.maxX - bMinX + 1,
        h: Math.max(bMaxY, r.maxY) - Math.min(bMinY, r.minY) + 1,
        role: 'fox-weather-side',
      };
      if (box.w <= 260 && box.h <= 55 && box.w >= 60) {
        logos.push(padBox(box, 4, W, H));
      }
    }

    // Stacked: blue FOX above red WEATHER (lower-left lockup)
    const ax0 = Math.max(0, r.minX - 8);
    const ax1 = Math.min(W, r.maxX + 8);
    const ay0 = Math.max(0, r.minY - Math.floor(r.h * 3.2));
    const ay1 = Math.min(H, r.minY + 4);
    let aCount = 0;
    let aMinX = W;
    let aMinY = H;
    let aMaxX = 0;
    let aMaxY = 0;
    for (let y = ay0; y < ay1; y += 1) {
      for (let x = ax0; x < ax1; x += 1) {
        const i = (y * W + x) * 4;
        if (!isFoxBlue(rgba[i], rgba[i + 1], rgba[i + 2])) continue;
        aCount += 1;
        if (x < aMinX) aMinX = x;
        if (y < aMinY) aMinY = y;
        if (x > aMaxX) aMaxX = x;
        if (y > aMaxY) aMaxY = y;
      }
    }
    if (aCount > 80) {
      // Constrain to the red WEATHER tile x-band so we do not eat the headline
      // that sits immediately to the right of the lower-left lockup.
      const bandX0 = Math.max(0, r.minX - 12);
      const bandX1 = Math.min(W - 1, r.maxX + 6);
      let cMinX = W;
      let cMinY = H;
      let cMaxX = 0;
      let cMaxY = 0;
      let cCount = 0;
      for (let y = ay0; y < ay1; y += 1) {
        for (let x = bandX0; x <= bandX1; x += 1) {
          const i = (y * W + x) * 4;
          if (!isFoxBlue(rgba[i], rgba[i + 1], rgba[i + 2])) continue;
          cCount += 1;
          if (x < cMinX) cMinX = x;
          if (y < cMinY) cMinY = y;
          if (x > cMaxX) cMaxX = x;
          if (y > cMaxY) cMaxY = y;
        }
      }
      if (cCount > 60) {
        let x = Math.min(cMinX, r.minX);
        let y = cMinY;
        // Clamp right edge to red tile (+tiny pad) so headline to the right stays intact.
        let right = Math.min(Math.max(cMaxX, r.maxX) + 2, r.maxX + 4, Math.floor(W * 0.155));
        let w = right - x + 1;
        let h = r.maxY - cMinY + 1;
        if (w < 40) {
          x = Math.max(0, r.minX - 4);
          right = Math.min(W - 1, r.maxX + 2, Math.floor(W * 0.155));
          w = right - x + 1;
        }
        const box = { x, y, w, h, role: 'fox-weather-stack' };
        if (box.w <= 140 && box.h <= 140 && box.w >= 40 && box.h >= 40) {
          logos.push(padBox(box, 2, W, H));
        }
      }
    }
  }

  // Prefer taller/stack patches when overlapping (covers full FOX+WEATHER lockup).
  logos.sort((a, b) => (b.w * b.h) - (a.w * a.h));
  const deduped = [];
  for (const box of logos) {
    const overlapIdx = deduped.findIndex((o) => {
      const ix = Math.max(0, Math.min(o.x + o.w, box.x + box.w) - Math.max(o.x, box.x));
      const iy = Math.max(0, Math.min(o.y + o.h, box.y + box.h) - Math.max(o.y, box.y));
      return ix * iy > 0.35 * Math.min(o.w * o.h, box.w * box.h);
    });
    if (overlapIdx < 0) deduped.push(box);
    else if (box.w * box.h > deduped[overlapIdx].w * deduped[overlapIdx].h) {
      deduped[overlapIdx] = box;
    }
  }
  // If no top-right side bug detected, add a tight fallback bug patch only
  // (FOX Weather chrome almost always lives there; do not blanket the frame).
  const hasTopRight = deduped.some((b) => b.x > W * 0.55 && b.y < H * 0.35);
  if (!hasTopRight) {
    const fb = fallbackFoxLogoRegions(W, H).find((b) => b.role === 'fallback-top-right-bug');
    if (fb) deduped.push(fb);
  }
  const hasBotLeft = deduped.some((b) => b.x < W * 0.35 && b.y > H * 0.55);
  if (!hasBotLeft) {
    const fb = fallbackFoxLogoRegions(W, H).find((b) => b.role === 'fallback-bot-left-stack');
    if (fb) deduped.push(fb);
  }
  return deduped;
}

/**
 * Fallback: tiny calibrated Fox Weather logo spots when color detect finds nothing.
 * Intentionally SMALL — logo bugs only, not chrome blankets.
 */
export function fallbackFoxLogoRegions(W, H) {
  return [
    // Top-right Fox Weather bug (logo-sized only)
    {
      x: Math.round(W * 0.78),
      y: Math.round(H * 0.062),
      w: Math.round(W * 0.16),
      h: Math.round(H * 0.055),
      role: 'fallback-top-right-bug',
    },
    // Bottom-left stacked Fox Weather lockup (logo-sized only; stays left of headline)
    {
      x: Math.round(W * 0.045),
      y: Math.round(H * 0.73),
      w: Math.round(W * 0.095),
      h: Math.round(H * 0.155),
      role: 'fallback-bot-left-stack',
    },
  ];
}

/**
 * Resolve overlay PNG path on disk (cwd-relative).
 */
export function resolveOverlayPng(cwd, names) {
  const list = Array.isArray(names) ? names : [names];
  const root = path.join(cwd || process.cwd(), OVERLAY_DIR_REL);
  for (const name of list) {
    const p = path.join(root, name);
    try {
      if (fs.existsSync(p) && fs.statSync(p).size > 64) return p;
    } catch { /* ignore */ }
  }
  return null;
}

function pickBugFileForRegion(region) {
  const role = String(region?.role || '');
  if (role.includes('stack') || (region?.h >= 70 && region?.w >= 70 && region?.x < 0.4)) {
    return PNG_BUG_FILES.stack;
  }
  if (role.includes('top-left') || (region?.x < 0.35 && region?.y < 0.35)) {
    return PNG_BUG_FILES.topLeft;
  }
  return PNG_BUG_FILES.topRight;
}

/**
 * Build SVG that ONLY paints opaque patches on detected FOX logo boxes.
 * No full-width bars. No edge fades. Headline/map untouched.
 */
export function buildFoxOnlyOverlaySvg(W, H, regions) {
  // USER BAN: do NOT paint low-res plain text "Cloud Computer" / "AI.com" tiles.
  // This helper only draws opaque navy covers so FOX chrome is hidden; PNG bugs
  // (approved hi-res) are composited separately by compositeFoxBugsPng.
  const patches = (regions || []).map((r) => `
  <rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="4" ry="4" fill="#0a1628"/>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  ${patches}
</svg>`;
}

/** @deprecated kept for callers; returns empty — blankets removed. */
export function defaultCoverRegions() {
  return [];
}

export function buildRebrandOverlaySvg(W, H, opts = {}) {
  const regions = opts.regions || [];
  return buildFoxOnlyOverlaySvg(W, H, regions);
}

/**
 * Prefer sharp-composite of approved PNG bugs scaled into each FOX logo box.
 * Falls back to SVG/text paint per-region when the PNG is missing.
 */
export async function compositeFoxBugsPng(sharp, inputBuf, W, H, regions, opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const layers = [];
  const used = [];
  const missing = [];

  for (const r of regions || []) {
    const names = pickBugFileForRegion(r);
    let pngPath = resolveOverlayPng(cwd, names);
    if (!pngPath) {
      // Last resort: approved shield-master (never banned plain-text SVG tile)
      pngPath = resolveOverlayPng(cwd, ['shield-master.png', 'bug-square.png']);
      if (!pngPath) {
        missing.push({ role: r.role, names });
        // Navy cover ONLY — no Cloud Computer / AI.com text paint (USER BAN)
        const coverOnly = buildFoxOnlyOverlaySvg(W, H, [r]);
        layers.push({ input: await sharp(Buffer.from(coverOnly)).png().toBuffer(), top: 0, left: 0 });
        used.push({ role: r.role, method: 'navy-cover-only', box: r });
        continue;
      }
      missing.push({ role: r.role, names, recovered: path.basename(pngPath) });
    }
    // Navy cover then PNG scaled to box (contain, centered)
    const coverSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="3" ry="3" fill="#0a1628"/>
</svg>`;
    layers.push({ input: await sharp(Buffer.from(coverSvg)).png().toBuffer(), top: 0, left: 0 });

    const pad = Math.max(1, Math.round(Math.min(r.w, r.h) * 0.06));
    const targetW = Math.max(8, r.w - pad * 2);
    const targetH = Math.max(8, r.h - pad * 2);
    const bugBuf = await sharp(pngPath, { failOn: 'none' })
      .resize(targetW, targetH, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    const meta = await sharp(bugBuf).metadata();
    const bw = meta.width || targetW;
    const bh = meta.height || targetH;
    const left = Math.round(r.x + (r.w - bw) / 2);
    const top = Math.round(r.y + (r.h - bh) / 2);
    layers.push({ input: bugBuf, left: Math.max(0, left), top: Math.max(0, top) });
    used.push({
      role: r.role,
      method: 'png-composite',
      file: path.basename(pngPath),
      box: r,
    });
  }

  const outBuf = await sharp(inputBuf, { failOn: 'none' })
    .composite(layers)
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();

  return { buffer: outBuf, used, missing };
}

/**
 * Pixel-identical rebrand: same W×H; only FOX logo pixels replaced.
 */
export async function pixelRebrandFrame(input, opts = {}) {
  const sharp = await loadSharp();
  let inputBuf;
  if (Buffer.isBuffer(input)) inputBuf = input;
  else if (typeof input === 'string') inputBuf = fs.readFileSync(input);
  else throw new Error('pixelRebrandFrame: input must be Buffer or path');
  if (!inputBuf || inputBuf.length < 64) throw new Error('pixelRebrandFrame: empty input');

  if (!sharp) throw new Error('pixelRebrandFrame: sharp required for FOX-only patches');

  const { data: rgba, info } = await sharp(inputBuf, { failOn: 'none' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  if (!W || !H) throw new Error('pixelRebrandFrame: could not read dimensions');

  let regions = detectFoxLogoRegions(rgba, W, H);
  if (!regions.length) {
    regions = fallbackFoxLogoRegions(W, H);
  }

  const cwd = opts.cwd || process.cwd();
  let outBuf;
  let pngMeta = null;
  try {
    const composed = await compositeFoxBugsPng(sharp, inputBuf, W, H, regions, { cwd });
    outBuf = composed.buffer;
    pngMeta = { used: composed.used, missing: composed.missing };
  } catch (e) {
    // Full SVG fallback if PNG path throws
    const overlaySvg = buildFoxOnlyOverlaySvg(W, H, regions);
    const overlayBuf = await sharp(Buffer.from(overlaySvg)).png().toBuffer();
    outBuf = await sharp(inputBuf, { failOn: 'none' })
      .composite([{ input: overlayBuf, top: 0, left: 0 }])
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer();
    pngMeta = { used: regions.map((r) => ({ role: r.role, method: 'navy-cover-only-all', box: r })), missing: [{ error: String(e?.message || e) }] };
  }

  const methodBase = regions.some((r) => String(r.role || '').startsWith('fallback'))
    ? 'fallback-logo-spots'
    : 'fox-blue-red-logo-detect';
  const pngUsed = (pngMeta?.used || []).some((u) => u.method === 'png-composite');

  return {
    buffer: outBuf,
    width: W,
    height: H,
    format: 'jpeg',
    regions,
    method: pngUsed ? `${methodBase}+png-bugs` : methodBase,
    pngBugs: pngMeta,
  };
}

export async function pixelRebrandToFile(inputPath, outputPath, opts = {}) {
  const result = await pixelRebrandFrame(inputPath, opts);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const tmp = `${outputPath}.${process.pid}.tmp.jpg`;
  fs.writeFileSync(tmp, result.buffer);
  fs.renameSync(tmp, outputPath);
  return { ...result, path: outputPath };
}

/**
 * Read server-backed overlay catalog (disk). Returns null if missing.
 */
export function readOverlayCatalog(cwd = process.cwd()) {
  const p = path.join(cwd, OVERLAY_CATALOG_REL);
  try {
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export default {
  BRAND_SPOKEN,
  BRAND_MARK,
  BRAND_SHORT,
  OVERLAY_DIR_REL,
  OVERLAY_CATALOG_REL,
  isPixelRebrandV1Enabled,
  isUniqueSlideV1Enabled,
  detectFoxLogoRegions,
  fallbackFoxLogoRegions,
  defaultCoverRegions,
  buildFoxOnlyOverlaySvg,
  buildRebrandOverlaySvg,
  resolveOverlayPng,
  compositeFoxBugsPng,
  pixelRebrandFrame,
  pixelRebrandToFile,
  readOverlayCatalog,
};
