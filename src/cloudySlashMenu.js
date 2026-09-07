/**
 * Cloudy / Hermes composer slash picker.
 * Default row is `/autopilot-google-maps-weather`.
 * `/auto-pilot` stays hidden; `/autopilot` is available but not default.
 * @module cloudySlashMenu
 */

import { PUBLIC_COMMAND_REGISTRY } from './youtubePublicCommandPolicy.js';

const HIDDEN_SLASHES = new Set(['/auto-pilot', '/scenes', '/location', '/layers']);
const DEFAULT_SLASH = '/autopilot-google-maps-weather';

function matchesQuery(query, entry) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || q === '/') return true;
  const hay = `${entry.command} ${entry.description || ''}`.toLowerCase();
  const needle = q.startsWith('/') ? q : `/${q}`;
  return hay.includes(q) || entry.command.startsWith(needle);
}

export function cloudySlashMenuItems(registry = PUBLIC_COMMAND_REGISTRY, query = '') {
  const rows = [];
  const weatherAp = registry[DEFAULT_SLASH];
  if (weatherAp && matchesQuery(query, weatherAp)) {
    rows.push({
      group: 'default',
      groupLabel: 'Google Weather',
      command: DEFAULT_SLASH,
      description: weatherAp.description,
      default: true,
    });
  }
  for (const entry of Object.values(registry)) {
    if (!entry?.command || HIDDEN_SLASHES.has(entry.command)) continue;
    if (entry.command === DEFAULT_SLASH) continue;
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

export function cloudySlashMenuDefault(registry = PUBLIC_COMMAND_REGISTRY) {
  return registry[DEFAULT_SLASH]?.command || registry['/autopilot']?.command || '/help';
}
