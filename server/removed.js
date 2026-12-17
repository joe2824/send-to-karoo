'use strict';

const { HammerheadError, listRouteIds } = require('./hammerhead.js');
const { accessToken, forgetLogin } = require('./login.js');
const { query, exec } = require('./db.js');

// A route that was just created may not be in Hammerhead's list yet.
const NEW_ROUTE_MS = 2 * 60 * 1000;
const lastLook = new Map();

/**
 * Compares the sent routes with the list at Hammerhead and marks those the rider has deleted there.
 * Returns { ok: true, listed, found } or { ok: false, code, detail }, and null when the last look is
 * less than `pauseMs` ago. A failed look marks nothing.
 */
async function markRemoved(ctx, userId, pauseMs) {
  if (Date.now() - (lastLook.get(userId) || 0) < pauseMs) return null;
  lastLook.set(userId, Date.now());
  const before = Date.now() - NEW_ROUTE_MS;
  let ids;
  try {
    const token = await accessToken(ctx, userId);
    if (!token) return { ok: false, code: 'reconnect', detail: '' };
    ids = await listRouteIds(token);
  } catch (err) {
    if (!(err instanceof HammerheadError)) throw err;
    ctx.log.warn(`The route list could not be read. ${err.message}`);
    if (err.code === 'reconnect') {
      // Hammerhead no longer accepts the login, so the tab offers to connect again, and the
      // next look, after the new login, should not wait.
      await forgetLogin(ctx, userId);
      lastLook.delete(userId);
    }
    // Otherwise the pause holds after a failure too, so a sync does not ask again for every tour.
    // The Karoo tab waits only 15 seconds, enough to sign in again with route:read.
    return { ok: false, code: err.code, detail: err.detail };
  }
  const sent = await query(
    ctx,
    'SELECT place_id, route_id FROM sent_routes WHERE user_id = ? AND removed = 0 AND route_id IS NOT NULL AND sent_at < ?',
    userId,
    before,
  );
  const missing = sent.filter((row) => !ids.has(String(row.route_id)));
  for (const { place_id: placeId, route_id: routeId } of missing) {
    // The route id guards against a send that replaced the route in the meantime.
    await exec(
      ctx,
      'UPDATE sent_routes SET removed = 1 WHERE user_id = ? AND place_id = ? AND route_id = ?',
      userId,
      placeId,
      routeId,
    );
  }
  return { ok: true, listed: ids.size, found: missing.length };
}

module.exports = { markRemoved };
