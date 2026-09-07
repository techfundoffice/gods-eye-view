import { ReplitConnectors } from '@replit/connectors-sdk';

/**
 * Adapt Replit's attached YouTube connector to the injected caller shape used
 * by the server-only YouTube modules.
 */
export function createReplitYoutubeApiCaller({
  connectors = new ReplitConnectors(),
} = {}) {
  return async function call(resource, {
    method = 'GET',
    params = {},
    body,
  } = {}) {
    const name = String(resource || '').trim();
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) {
      throw new Error('Invalid YouTube API resource');
    }
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params || {})) {
      if (value !== undefined && value !== null && value !== '') {
        search.set(key, String(value));
      }
    }
    const query = search.toString();
    const path = `/youtube/v3/${name}${query ? `?${query}` : ''}`;
    return connectors.proxy('youtube', path, {
      method,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  };
}