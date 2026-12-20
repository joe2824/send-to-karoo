'use strict';

const { createHash } = require('node:crypto');
const { definePlugin } = require('trek-plugin-sdk');
const { parseGeometry, buildGpx, gpxFilename, distanceMeters, previewPath } = require('./gpx.js');
const { sendRoute, checkClient, HammerheadError } = require('./hammerhead.js');
const { CALLBACK_PATH, client, loginUrl, readLogin, finishLogin, forgetLogin, accessToken } = require('./login.js');

const { readDefault, saveDefault, saveChoice, wantsAutoSync, isOver, dueTours, forgetLooks } = require('./auto-sync.js');
const { markRemoved } = require('./removed.js');
const { useEngine, query, exec, paced, isRateLimited, retrying } = require('./db.js');

const inFlight = new Set();
// The context of onLoad: it outlives the call that started a sync.
let background = null;

const json = (status, body) => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

// ctx.trips.getPlaces does not say which places are tours, but only tours carry a line.
async function loadTours(ctx, tripId) {
  const places = await paced(() => ctx.trips.getPlaces(tripId));
  return places
    .map((place) => ({ place, points: parseGeometry(place.route_geometry) }))
    .filter(({ points }) => points.length > 1)
    .map(({ place, points }) => {
      const gpx = buildGpx(place.name, points);
      return {
        id: place.id,
        name: place.name,
        gpx,
        points,
        color: place.route_color || null,
        distance: distanceMeters(points),
        hash: createHash('sha256').update(gpx).digest('hex'),
      };
    });
}

/** The trip's days, as the days each place is planned on: placeId -> [{ number, date }]. */
async function loadPlannedDays(ctx, tripId) {
  const planned = new Map();
  for (const day of await paced(() => ctx.trips.getDays(tripId))) {
    for (const assignment of day.assignments || []) {
      const days = planned.get(assignment.place_id) || [];
      days.push({ number: day.day_number, date: day.date || null });
      planned.set(assignment.place_id, days);
    }
  }
  return planned;
}

function tourState(tour, sent) {
  if (!sent) return 'new';
  if (sent.removed) return 'removed';
  return sent.hash === tour.hash ? 'sent' : 'changed';
}

async function listTours(req, ctx) {
  const tripId = Number(req.query.tripId);
  if (!Number.isInteger(tripId)) return json(400, { error: 'invalid tripId' });
  const [trip, tours, plannedDays, sentRows, login, autoSync] = await Promise.all([
    paced(() => ctx.trips.getById(tripId)),
    loadTours(ctx, tripId),
    loadPlannedDays(ctx, tripId),
    query(ctx, 'SELECT place_id, hash, removed FROM sent_routes WHERE user_id = ?', req.user.id),
    readLogin(ctx, req.user.id),
    wantsAutoSync(ctx, req.user.id, tripId),
  ]);
  await rememberOrigin(ctx, req.user, req.query.origin);
  const app = client(ctx);
  const sentByPlace = new Map(sentRows.map((row) => [Number(row.place_id), row]));
  return json(200, {
    // Whether the admin entered the Hammerhead client; the values themselves stay on the server.
    configured: Boolean(app),
    connected: Boolean(login.tokens),
    loginUrl: app ? loginUrl(app, req.user.id, req.query.origin) : null,
    loginError: login.error,
    // Null for a trip that is over, which is never synced.
    autoSync: isOver(trip || {}) ? null : autoSync,
    tours: tours.map((tour) => ({
      id: tour.id,
      name: tour.name,
      distance: tour.distance,
      days: plannedDays.get(tour.id) || [],
      state: tourState(tour, sentByPlace.get(tour.id)),
      color: tour.color,
      preview: previewPath(tour.points),
      version: tour.hash,
    })),
  });
}

async function saveSent(ctx, userId, placeId, routeId, hash) {
  await exec(
    ctx,
    `INSERT INTO sent_routes (user_id, place_id, route_id, hash, sent_at, removed) VALUES (?, ?, ?, ?, ?, 0)
     ON CONFLICT (user_id, place_id) DO UPDATE SET
       route_id = excluded.route_id, hash = excluded.hash, sent_at = excluded.sent_at, removed = 0`,
    userId,
    placeId,
    routeId,
    hash,
    Date.now(),
  );
}

/**
 * Sends one tour to one user's Hammerhead account: { ok } or { ok: false, code, detail }.
 * With `unlessSent`, for auto-sync, a tour that is sent as it is now, or deleted by the rider, is
 * left alone: another sync may have sent it since this one read what is due.
 */
async function deliver(ctx, userId, tour, { unlessSent = false } = {}) {
  const lock = `${userId}:${tour.id}`;
  if (inFlight.has(lock)) return { ok: false, code: 'busy' };
  inFlight.add(lock);
  try {
    const token = await accessToken(ctx, userId);
    if (!token) return { ok: false, code: 'reconnect' };
    const [sent] = await query(ctx, 'SELECT route_id, hash, removed FROM sent_routes WHERE user_id = ? AND place_id = ?', userId, tour.id);
    if (unlessSent && sent && (sent.hash === tour.hash || Number(sent.removed))) return { ok: true };
    const routeId = await sendRoute(token, sent && sent.route_id, gpxFilename(tour.name), tour.gpx);
    // The route is at Hammerhead now. Were it not noted, the next send would create a second one,
    // so a save refused for TREK's rate limit is tried again.
    await retrying(() => saveSent(ctx, userId, tour.id, routeId, tour.hash));
    return { ok: true };
  } catch (err) {
    if (!(err instanceof HammerheadError)) throw err;
    ctx.log.warn(err.message);
    if (err.routeGone) {
      // The old route is deleted and no new one exists: the tour is unsent, not deleted by the rider.
      await retrying(() => exec(ctx, "UPDATE sent_routes SET route_id = NULL, hash = '' WHERE user_id = ? AND place_id = ?", userId, tour.id));
    }
    // The route exists, so a retry would only add a copy; the rider sees the failure.
    if (err.createdWithoutId) await retrying(() => saveSent(ctx, userId, tour.id, null, tour.hash));
    // Hammerhead no longer accepts the login, for example because the rider removed the app there.
    if (err.code === 'reconnect') await forgetLogin(ctx, userId);
    return { ok: false, code: err.code, detail: err.detail };
  } finally {
    inFlight.delete(lock);
  }
}

async function sendTour(req, ctx) {
  const { tripId, placeId } = req.body || {};
  if (!Number.isInteger(tripId) || !Number.isInteger(placeId)) return json(400, { error: 'invalid ids' });
  const tour = (await loadTours(ctx, tripId)).find((t) => t.id === placeId);
  if (!tour) return json(404, { error: 'tour not found' });
  return json(200, await deliver(ctx, req.user.id, tour));
}

/** Reads what is due while the caller may read the trips, then sends it after they got their answer. */
async function syncTrips(ctx, tripIds) {
  let due;
  try {
    // At most about 30 calls to TREK, whatever the number of trips; dueTours skips a trip it cannot read.
    due = await dueTours(ctx, tripIds, loadTours);
  } catch (err) {
    // The hook that called shows nothing either way; the next opening tries again.
    ctx.log.error('Auto-sync could not read the trips', { error: err.message });
    return;
  }
  sendInTurn(due).catch((err) => background.log.error('Auto-sync failed', { error: err.message }));
}

// Further tours of the user would meet the same problem; the next sync tries again.
const STOPS_USER = ['reconnect', 'rate_limited', 'unavailable'];

/**
 * Whether a tour's route should be left alone: 'removed' when the rider deleted it at Hammerhead,
 * 'stop' when Hammerhead cannot be asked now. Asks there only when the tour was sent before.
 */
async function checkRoute(userId, placeId) {
  const read = () => query(background, 'SELECT removed FROM sent_routes WHERE user_id = ? AND place_id = ?', userId, placeId);
  const [row] = await read();
  if (!row) return null;
  const look = await markRemoved(background, userId, 10 * 60 * 1000);
  if (look && !look.ok && STOPS_USER.includes(look.code)) return 'stop';
  // Only a look that found deleted routes can have changed the row.
  const removed = look && look.found ? (await read())[0].removed : row.removed;
  return Number(removed) ? 'removed' : null;
}

async function sendInTurn(due) {
  const failed = new Set();
  for (const { userId, tour } of due) {
    if (failed.has(userId)) continue;
    try {
      const route = await checkRoute(userId, tour.id);
      if (route === 'stop') failed.add(userId);
      if (route) continue;
      const { ok, code } = await deliver(background, userId, tour, { unlessSent: true });
      if (!ok && STOPS_USER.includes(code)) failed.add(userId);
    } catch (err) {
      // One tour that fails does not stop the others; past TREK's rate limit, the next sync goes on.
      background.log.error('Auto-sync could not send a tour', { error: err.message });
      if (isRateLimited(err)) return;
    }
  }
}

/** Asked by the Karoo tab after it has drawn the list, as Hammerhead may take a while to answer. */
async function checkRemoved(req, ctx) {
  return json(200, { look: await markRemoved(ctx, req.user.id, 15 * 1000) });
}

async function setAutoSync(req, ctx) {
  const { tripId, enabled } = req.body || {};
  if (!Number.isInteger(tripId)) return json(400, { error: 'invalid tripId' });
  const tours = await loadTours(ctx, tripId);
  await saveChoice(ctx, req.user.id, tripId, Boolean(enabled));
  // Switching it on asks for the whole trip, so routes deleted at Hammerhead come back as well.
  if (enabled) {
    for (const tour of tours) {
      await exec(
        ctx,
        "UPDATE sent_routes SET removed = 0, hash = '' WHERE user_id = ? AND place_id = ? AND removed = 1",
        req.user.id,
        tour.id,
      );
    }
  }
  return json(200, { ok: true });
}

async function getPreferences(req, ctx) {
  await rememberOrigin(ctx, req.user, req.query.origin);
  const [autoSync, login] = await Promise.all([readDefault(ctx, req.user.id), readLogin(ctx, req.user.id)]);
  const app = client(ctx);
  return json(200, {
    autoSync,
    connected: Boolean(login.tokens),
    configured: Boolean(app),
    // As in the Karoo tab, so that a rider can sign in from the settings as well.
    loginUrl: app ? loginUrl(app, req.user.id, req.query.origin) : null,
    loginError: login.error,
  });
}

async function setPreferences(req, ctx) {
  await saveDefault(ctx, req.user.id, Boolean((req.body || {}).autoSync));
  return json(200, { ok: true });
}

// Where an administrator's browser has TREK open. The server is not told its own address, and the
// button in the instance settings has no browser page of the plugin to ask.
let trekOrigin = null;

/** Notes the address an administrator's browser reports, for the check in the instance settings. */
async function rememberOrigin(ctx, user, origin) {
  if (!user.isAdmin || origin === trekOrigin || !/^https?:\/\/[a-z0-9.:[\]-]+$/i.test(origin || '')) return;
  trekOrigin = origin;
  // Not worth failing the page for: the check then asks with what the last start knew.
  await exec(
    ctx,
    "INSERT INTO facts (name, value) VALUES ('origin', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value",
    origin,
  ).catch(() => {});
}

async function checkSetup(req, ctx) {
  if (!req.user.isAdmin) return json(403, { error: 'administrators only' });
  const origin = String((req.body || {}).origin || '');
  await rememberOrigin(ctx, req.user, origin);
  const app = client(ctx);
  if (!app) return json(200, { result: 'missing', detail: '' });
  return json(200, await checkClient(app, origin + CALLBACK_PATH));
}

const CHECK_MESSAGE = {
  accepted: 'Hammerhead accepts the Client ID and the Client Secret.',
  same: 'Hammerhead answers just as it does to a wrong secret. Copy the Client ID and the Client Secret again and save them.',
  address: 'Hammerhead does not know this Client ID with the redirect URL of this TREK. Enter the URL from the guide at Hammerhead exactly as it is, and copy the Client ID again.',
  unreachable: 'Your TREK server cannot reach Hammerhead.',
};

/** The same check as in the guide, as a button in the instance settings, next to the two fields. */
async function checkCredentials(ctx) {
  const app = client(ctx);
  if (!app) return { ok: false, message: 'Enter the Client ID and the Client Secret and save them first.' };
  if (!trekOrigin) {
    const [fact] = await query(ctx, "SELECT value FROM facts WHERE name = 'origin'");
    trekOrigin = fact ? fact.value : null;
  }
  // Hammerhead only tells the secrets apart for the redirect URL that is entered there.
  if (!trekOrigin) return { ok: false, message: 'Open Settings > Plugins once in the browser, so that the plugin learns the address of this TREK. Then check again.' };
  const { result } = await checkClient(app, trekOrigin + CALLBACK_PATH);
  return { ok: result === 'accepted', message: CHECK_MESSAGE[result] };
}

/** Hammerhead sends the rider back here, in a browser tab of its own. */
async function loginCallback(req, ctx) {
  const ok = await finishLogin(ctx, req.user.id, req.query);
  return { status: 302, headers: { location: `/plugin-frame/send-to-karoo/login.html?${ok ? 'ok' : 'failed'}` } };
}

async function disconnect(req, ctx) {
  await forgetLogin(ctx, req.user.id);
  return json(200, { ok: true });
}

module.exports = definePlugin({
  async onLoad(ctx) {
    background = ctx;
    trekOrigin = null;
    forgetLooks();
    // Asked once: every call to TREK counts toward the rate limit.
    await useEngine(ctx);
    await ctx.db.migrate(
      '001_sent_routes',
      `CREATE TABLE IF NOT EXISTS sent_routes (
        user_id INTEGER NOT NULL,
        place_id INTEGER NOT NULL,
        route_id TEXT,
        hash TEXT NOT NULL,
        PRIMARY KEY (user_id, place_id)
      )`,
    );
    await ctx.db.migrate(
      '002_logins',
      'CREATE TABLE IF NOT EXISTS logins (user_id INTEGER PRIMARY KEY, tokens TEXT, error TEXT)',
    );
    await ctx.db.migrate(
      '003_preferences',
      'CREATE TABLE IF NOT EXISTS preferences (user_id INTEGER PRIMARY KEY, auto_sync INTEGER NOT NULL)',
    );
    await ctx.db.migrate(
      '004_trip_auto_sync',
      `CREATE TABLE IF NOT EXISTS trip_auto_sync (
        user_id INTEGER NOT NULL,
        trip_id INTEGER NOT NULL,
        enabled INTEGER NOT NULL,
        PRIMARY KEY (user_id, trip_id)
      )`,
    );
    await ctx.db.migrate('005_sent_at', 'ALTER TABLE sent_routes ADD COLUMN sent_at BIGINT NOT NULL DEFAULT 0');
    await ctx.db.migrate('006_removed', 'ALTER TABLE sent_routes ADD COLUMN removed INTEGER NOT NULL DEFAULT 0');
    await ctx.db.migrate('007_facts', 'CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
  },

  actions: { checkCredentials },

  routes: [
    { method: 'GET', path: '/tours', auth: true, handler: listTours },
    { method: 'POST', path: '/send', auth: true, handler: sendTour },
    { method: 'POST', path: '/check', auth: true, handler: checkSetup },
    { method: 'GET', path: '/callback', auth: true, handler: loginCallback },
    { method: 'POST', path: '/disconnect', auth: true, handler: disconnect },
    { method: 'POST', path: '/removed', auth: true, handler: checkRemoved },
    { method: 'POST', path: '/auto-sync', auth: true, handler: setAutoSync },
    { method: 'GET', path: '/preferences', auth: true, handler: getPreferences },
    { method: 'POST', path: '/preferences', auth: true, handler: setPreferences },
  ],

  // Both hooks show nothing. TREK calls them when someone opens a trip or the dashboard, which is
  // the moment a plugin may read the tours.
  hooks: {
    warningProvider: {
      async getWarnings(tripId, ctx) {
        await syncTrips(ctx, [tripId]);
        return [];
      },
    },
    tripCardProvider: {
      async getCards(tripIds, ctx) {
        await syncTrips(ctx, tripIds);
        return [];
      },
    },
  },

  async deleteUserData({ userId }, ctx) {
    for (const table of ['sent_routes', 'preferences', 'trip_auto_sync']) {
      await exec(ctx, `DELETE FROM ${table} WHERE user_id = ?`, userId);
    }
    await forgetLogin(ctx, userId);
  },

  async exportUserData({ userId }, ctx) {
    return {
      routes: await query(ctx, 'SELECT place_id, route_id FROM sent_routes WHERE user_id = ?', userId),
      autoSync: await query(ctx, 'SELECT trip_id, enabled FROM trip_auto_sync WHERE user_id = ?', userId),
      autoSyncDefault: await readDefault(ctx, userId),
    };
  },
});
