/**
 * Cloudy / Hermes composer slash picker. The public registry stays flat;
 * this module only groups rows for the dropdown.
 *
 * Default row is `/auto-pilot`. `/skills` is a UI group label, not a slash.
 *
 * @module cloudySlashMenu
 */

import { PUBLIC_COMMAND_REGISTRY } from './youtubePublicCommandPolicy.js';

/** Aliases stay in the flat registry but off the picker. */
const HIDDEN_SLASHES = new Set(['/autopilot', '/scenes', '/location', '/layers']);

/**
 * @param {string} query
 * @param {object} entry
 * @returns {boolean}
 */
function matchesQuery(query, entry) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || q === '/') return true;
  const hay = `${entry.command} ${entry.description || ''}`.toLowerCase();
  const needle = q.startsWith('/') ? q : `/${q}`;
  return hay.includes(q) || entry.command.startsWith(needle);
}

/**
 * Ordered picker rows: `/auto-pilot` first (default), then the Skills group.
 * @param {object} [registry]
 * @param {string} [query]
 * @returns {{group: string, groupLabel: string, command: string, description: string, default: boolean}[]}
 */
export function cloudySlashMenuItems(registry = PUBLIC_COMMAND_REGISTRY, query = '') {
  const rows = [];
  const auto = registry['/auto-pilot'];
  if (auto && matchesQuery(query, auto)) {
    rows.push({
      group: 'default',
      groupLabel: 'Auto-Pilot',
      command: auto.command,
      description: auto.description,
      default: true,
    });
  }
  for (const entry of Object.values(registry)) {
    if (!entry?.command || HIDDEN_SLASHES.has(entry.command)) continue;
    if (entry.command === '/auto-pilot') continue;
    if (!matchesQuery(query, entry)) continue;
    rows.push({
      group: 'skills',
      groupLabel: 'Skills',
      command: entry.command,
      description: entry.description,
      default: false,
    });
  }
  return rows;
}

/**
 * First picker command — `/auto-pilot` when present.
 * @param {object} [registry]
 * @returns {string}
 */
export function cloudySlashMenuDefault(registry = PUBLIC_COMMAND_REGISTRY) {
  return registry['/auto-pilot']?.command || '/help';
}
