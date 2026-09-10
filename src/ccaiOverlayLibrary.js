/**
 * Server-backed Cloud Computer AI weather overlay template catalog.
 * Reads .gev-cache/ccai-overlay-library.json + public/ccai-weather-overlays/.
 *
 * @module ccaiOverlayLibrary
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  OVERLAY_CATALOG_REL,
  OVERLAY_DIR_REL,
  readOverlayCatalog,
} from './ccaiPixelRebrand.js';

export function listOverlayTemplates(cwd = process.cwd()) {
  const catalog = readOverlayCatalog(cwd);
  if (catalog?.overlays?.length) {
    return {
      version: catalog.version || 1,
      updatedAt: catalog.updatedAt || null,
      brand: catalog.brand || 'Cloud Computer AI.com',
      source: 'catalog',
      overlays: catalog.overlays,
    };
  }
  // Fallback: scan disk
  const dir = path.join(cwd, OVERLAY_DIR_REL);
  const overlays = [];
  try {
    if (!fs.existsSync(dir)) {
      return { version: 1, updatedAt: null, brand: 'Cloud Computer AI.com', source: 'empty', overlays: [] };
    }
    for (const name of fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).sort()) {
      const diskPath = path.join(dir, name);
      const st = fs.statSync(diskPath);
      overlays.push({
        id: name.replace(/\.png$/i, ''),
        role: name.replace(/\.png$/i, ''),
        path: `/ccai-weather-overlays/${name}`,
        diskPath: path.join(OVERLAY_DIR_REL, name),
        width: null,
        height: null,
        bytes: st.size,
        updatedAt: st.mtime.toISOString(),
      });
    }
  } catch { /* ignore */ }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    brand: 'Cloud Computer AI.com',
    source: 'scan',
    overlays,
  };
}

export function getOverlayStatus(cwd = process.cwd()) {
  const listed = listOverlayTemplates(cwd);
  const catalogPath = path.join(cwd, OVERLAY_CATALOG_REL);
  const dirPath = path.join(cwd, OVERLAY_DIR_REL);
  return {
    ...listed,
    catalogPath: OVERLAY_CATALOG_REL,
    catalogExists: fs.existsSync(catalogPath),
    overlayDir: OVERLAY_DIR_REL,
    overlayDirExists: fs.existsSync(dirPath),
    count: listed.overlays.length,
    resetNote: 'Reset: restore PNGs under public/ccai-weather-overlays/ and .gev-cache/ccai-overlay-library.json from bak-overlay-* backups.',
  };
}

export default { listOverlayTemplates, getOverlayStatus, OVERLAY_CATALOG_REL, OVERLAY_DIR_REL };
