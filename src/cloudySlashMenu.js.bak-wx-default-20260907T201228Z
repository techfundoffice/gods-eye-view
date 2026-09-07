/**
 * Cloudy / Hermes composer slash picker. The public registry stays flat;
 * this module only groups rows for the dropdown.
 *
 * Default row is `/autopilot`. `/skills` is a UI group label, not a slash.
 * `/auto-pilot` stays as a hidden alias.
 *
 * @module cloudySlashMenu
 */

import { PUBLIC_COMMAND_REGISTRY } from './youtubePublicCommandPolicy.js';

/** Aliases stay in the flat registry but off the picker. */
const HIDDEN_SLASHES = new Set(['/auto-pilot', '/scenes', '/location', '/layers']);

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
 * Ordered picker rows: `/autopilot` first (default), then Skills.
 * @param {object} [registry]
 * @param {string} [query]
 * @returns {{group: string, groupLabel: string, command: string, description: string, default: boolean}[]}
 */
export function cloudySlashMenuItems(registry = PUBLIC_COMMAND_REGISTRY, query = '') {
  const rows = [];
  const auto = registry['/autopilot'] || registry['/auto-pilot'];
  if (auto && matchesQuery(query, auto)) {
    rows.push({
      group: 'default',
      groupLabel: 'Auto-Pilot',
      command: '/autopilot',
      description: auto.description,
      default: true,
    });
  }
  for (const entry of Object.values(registry)) {
    if (!entry?.command || HIDDEN_SLASHES.has(entry.command)) continue;
    if (entry.command === '/auto-pilot' || entry.command === '/autopilot') continue;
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
 * First picker command - `/autopilot` when present.
 * @param {object} [registry]
 * @returns {string}
 */
export function cloudySlashMenuDefault(registry = PUBLIC_COMMAND_REGISTRY) {
  return registry['/autopilot']?.command || registry['/auto-pilot']?.command || '/help';
}
