'use strict';

const TOKEN_URL = 'https://api.hammerhead.io/v1/auth/oauth/token';
const ROUTES_URL = 'https://api.hammerhead.io/v1/api/routes';
// TREK ends a plugin route after 30 s, and a send can take a token, two uploads and a deletion.
const SHORT_TIMEOUT_MS = 5500;
const UPLOAD_TIMEOUT_MS = 9000;

class HammerheadError extends Error {
  constructor(code, detail = '') {
    super(`Hammerhead: ${code}${detail ? ` (${detail})` : ''}`);
    this.code = code;
    this.detail = detail;
  }
}

function errorCode(status) {
  if (status === 401) return 'reconnect';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  return 'rejected';
}

async function request(url, init, timeout) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
    return { status: res.status, ok: res.ok, text: await res.text() };
  } catch (err) {
    throw new HammerheadError('unavailable', String((err.cause && err.cause.code) || err.message));
  }
}

function parse(text) {
  try {
    return JSON.parse(text) || {};
  } catch {
    return {};
  }
}

/** Hammerhead's own words for a failure, without the secret should it be repeated there. */
function describe({ status, text }, secret) {
  const { error, error_description: description, message } = parse(text);
  const words = [error, description, message].flat().filter((part) => typeof part === 'string').join(': ') || text;
  return `HTTP ${status} ${words.split(secret).join('…').slice(0, 200)}`.trim();
}

function postToken({ id, secret }, grant) {
  return request(
    TOKEN_URL,
    {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({ client_id: id, client_secret: secret, ...grant }),
    },
    SHORT_TIMEOUT_MS,
  );
}

/** Trades a login code or a refresh token for tokens: { access, refresh, expires }. */
async function requestToken(app, grant) {
  const res = await postToken(app, grant);
  const body = parse(res.text);
  if (!res.ok) throw new HammerheadError(errorCode(res.status), describe(res, app.secret));
  if (!body.access_token) throw new HammerheadError('rejected', `HTTP ${res.status} without access_token`);
  const seconds = Number(body.expires_in);
  return {
    access: String(body.access_token),
    refresh: body.refresh_token ? String(body.refresh_token) : null,
    expires: seconds > 0 ? Date.now() + seconds * 1000 : null,
  };
}

/**
 * Asks for a token with a made-up code, once with the stored secret and once with a wrong one:
 * only a different answer shows that the stored secret is accepted. The redirect URL has to be the
 * one entered at Hammerhead: with any other, both secrets get the same answer.
 */
async function checkClient(app, redirectUri) {
  const grant = { grant_type: 'authorization_code', code: 'connection-check', redirect_uri: redirectUri };
  try {
    const [stored, wrong] = await Promise.all(
      [app, { ...app, secret: 'wrong-secret' }].map(async (a) => describe(await postToken(a, grant), a.secret)),
    );
    if (stored !== wrong) return { result: 'accepted', detail: stored };
    // Hammerhead looks at the Client ID and the redirect URL before the secret, and answers a pair
    // it does not know with "invalid_auth_request" whatever the secret is.
    return { result: /invalid_auth_request/.test(stored) ? 'address' : 'same', detail: stored };
  } catch (err) {
    return { result: 'unreachable', detail: err.detail };
  }
}

/** The ids of all routes in the account. Throws when the list cannot be read to its end. */
async function listRouteIds(token) {
  const ids = new Set();
  const started = Date.now();
  for (let page = 1; Date.now() - started < 15000; page += 1) {
    const res = await request(`${ROUTES_URL}?page=${page}&perPage=100`, { headers: { Authorization: `Bearer ${token}` } }, SHORT_TIMEOUT_MS);
    const { data, totalPages } = parse(res.text);
    if (!res.ok || !Array.isArray(data)) throw failure('GET', res, token);
    for (const route of data) ids.add(String(route.id));
    if (page >= Number(totalPages || 1)) return ids;
  }
  throw new HammerheadError('unavailable', 'GET: too many routes to read in time');
}

function upload(method, url, token, filename, gpx) {
  const form = new FormData();
  form.append('file', new Blob([gpx], { type: 'application/gpx+xml' }), filename);
  return request(url, { method, headers: { Authorization: `Bearer ${token}` }, body: form }, UPLOAD_TIMEOUT_MS);
}

function remove(url, token) {
  return request(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }, SHORT_TIMEOUT_MS);
}

function failure(step, res, token) {
  return new HammerheadError(errorCode(res.status), `${step}: ${describe(res, token)}`);
}

/**
 * Replaces the route when it was sent before, creates it otherwise. Returns the route id.
 *
 * In December 2026 Hammerhead answered every update with 403, for routes the same login had created
 * and with route:read granted too, although the API documents route:write as enough. The update is
 * still tried first, as it keeps the route's id; after a 403 the old route is deleted and created
 * again. It goes first,
 * and nothing is created while it is still there, so the Karoo never shows the tour twice.
 */
async function sendRoute(token, routeId, filename, gpx) {
  // Whether the route of `routeId` is gone, so a failure below leaves the tour without a route.
  let gone = false;
  if (routeId) {
    const url = `${ROUTES_URL}/${encodeURIComponent(routeId)}`;
    const updated = await upload('PUT', `${url}/file`, token, filename, gpx);
    if (updated.ok) return String(parse(updated.text).id || routeId);
    if (updated.status === 403) {
      const removed = await remove(url, token);
      if (!removed.ok && removed.status !== 404) {
        throw new HammerheadError('forbidden', `PUT: ${describe(updated, token)}, DELETE: ${describe(removed, token)}`);
      }
    } else if (updated.status !== 404) {
      throw failure('PUT', updated, token);
    }
    gone = true;
  }
  const created = await upload('POST', `${ROUTES_URL}/file`, token, filename, gpx);
  if (!created.ok) throw Object.assign(failure('POST', created, token), { routeGone: gone });
  const { id } = parse(created.text);
  // The route exists now, but without its id it cannot be replaced later.
  if (!id) throw Object.assign(new HammerheadError('rejected', `POST: HTTP ${created.status} without route id`), { createdWithoutId: true });
  return String(id);
}

module.exports = { HammerheadError, requestToken, checkClient, listRouteIds, sendRoute };
