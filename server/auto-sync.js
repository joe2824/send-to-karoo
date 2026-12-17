'use strict';

const { query, exec, paced, marks, isRateLimited } = require('./db.js');

// Auto-sync keeps tours on the Karoo without a tap. TREK tells a plugin neither the line of a
// changed tour nor lets it read a trip in the background, so the sync runs when somebody who may
// read the trip opens it, the dashboard or the Karoo tab. It then serves every member of the trip
// who switched it on, not only the one who opened it.

// The dashboard hands over up to 60 trips at once, and every read counts toward TREK's rate limit.
// So one look reads at most about BUDGET calls: two queries for all trips, and CALLS_PER_TRIP for
// each trip it gets to. The trips it does not get to come first next time.
const BUDGET = 30;
const CALLS_PER_TRIP = 3;
// The dashboard does not read a trip that is over again for a while. Opening the trip itself always
// does, as it may have been unarchived or extended.
const OVER_FOR_MS = 6 * 60 * 60 * 1000;
const overUntil = new Map();
const lastLook = new Map();

async function readDefault(ctx, userId) {
  const [row] = await query(ctx, 'SELECT auto_sync FROM preferences WHERE user_id = ?', userId);
  return Boolean(row && row.auto_sync);
}

async function saveDefault(ctx, userId, enabled) {
  await exec(
    ctx,
    `INSERT INTO preferences (user_id, auto_sync) VALUES (?, ?)
     ON CONFLICT (user_id) DO UPDATE SET auto_sync = excluded.auto_sync`,
    userId,
    enabled ? 1 : 0,
  );
}

async function saveChoice(ctx, userId, tripId, enabled) {
  await exec(
    ctx,
    `INSERT INTO trip_auto_sync (user_id, trip_id, enabled) VALUES (?, ?, ?)
     ON CONFLICT (user_id, trip_id) DO UPDATE SET enabled = excluded.enabled`,
    userId,
    tripId,
    enabled ? 1 : 0,
  );
}

/** Whether a user wants a trip synced: their choice for the trip, else their default. */
async function wantsAutoSync(ctx, userId, tripId) {
  const [choice] = await query(ctx, 'SELECT enabled FROM trip_auto_sync WHERE user_id = ? AND trip_id = ?', userId, tripId);
  return choice ? Boolean(choice.enabled) : readDefault(ctx, userId);
}

/** Nothing is synced for a trip that is over, so a new default never uploads years of old tours. */
function isOver(trip) {
  // A day's grace: the server's date can be ahead of the rider's.
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return Boolean(trip.is_archived || (trip.end_date && trip.end_date < yesterday));
}

const known = (value) => value !== null && value !== undefined;

/**
 * The connected users who have auto-sync on, per trip, members or not: tripId -> [userId]. One
 * query for all trips, with the same rule as wantsAutoSync.
 */
async function interestedUsers(ctx, tripIds) {
  const rows = await query(
    ctx,
    `SELECT l.user_id, p.auto_sync, c.trip_id, c.enabled FROM logins l
     LEFT JOIN preferences p ON p.user_id = l.user_id
     LEFT JOIN trip_auto_sync c ON c.user_id = l.user_id AND c.trip_id IN (${marks(tripIds.length)})
     WHERE l.tokens IS NOT NULL ORDER BY l.user_id`,
    ...tripIds,
  );
  const users = new Map();
  for (const row of rows) {
    const userId = Number(row.user_id);
    const user = users.get(userId) || { byDefault: Boolean(row.auto_sync), choices: new Map() };
    if (known(row.trip_id)) user.choices.set(Number(row.trip_id), Boolean(row.enabled));
    users.set(userId, user);
  }
  const interested = new Map();
  for (const tripId of tripIds) {
    const wanting = [...users].filter(([, user]) => (user.choices.has(tripId) ? user.choices.get(tripId) : user.byDefault));
    if (wanting.length) interested.set(tripId, wanting.map(([userId]) => userId));
  }
  return interested;
}

/**
 * The tours of the trips that are due, per user: [{ userId, tour }]. Reads at most `budget` calls,
 * the trips looked at longest ago first. A trip that cannot be read is left out, the others not.
 */
async function dueTours(ctx, tripIds, loadTours, { log = ctx.log, budget = BUDGET } = {}) {
  const now = Date.now();
  const ids = [...new Set(tripIds.map(Number))].filter((id) => Number.isInteger(id) && (tripIds.length === 1 || !(overUntil.get(id) > now)));
  if (!ids.length) return [];
  const interested = await interestedUsers(ctx, ids);
  // The longest unseen first, so the trips a look does not get to come next time.
  const waiting = [...interested.keys()].sort((a, b) => (lastLook.get(a) || 0) - (lastLook.get(b) || 0));
  // One call is spent, one is kept for the sent routes.
  let calls = 2;
  const found = [];
  for (const tripId of waiting) {
    if (calls + CALLS_PER_TRIP > budget) break;
    calls += CALLS_PER_TRIP;
    lastLook.set(tripId, now);
    try {
      const trip = await paced(() => ctx.trips.getById(tripId));
      if (!trip) continue;
      if (isOver(trip)) {
        overUntil.set(tripId, now + OVER_FOR_MS);
        continue;
      }
      overUntil.delete(tripId);
      const members = new Set([Number(trip.user_id), ...(await paced(() => ctx.trips.members(tripId))).map((member) => Number(member.id))]);
      const users = interested.get(tripId).filter((userId) => members.has(userId));
      if (!users.length) continue;
      const tours = await loadTours(ctx, tripId);
      if (tours.length) found.push({ users, tours });
    } catch (err) {
      log.warn('Auto-sync could not read a trip', { tripId, error: err.message });
      if (isRateLimited(err)) {
        // TREK refuses more calls for now: the trip comes first again next time, and so do the rest.
        lastLook.delete(tripId);
        break;
      }
    }
  }
  if (!found.length) return [];

  const userIds = [...new Set(found.flatMap(({ users }) => users))];
  const rows = await query(ctx, `SELECT user_id, place_id, hash, removed FROM sent_routes WHERE user_id IN (${marks(userIds.length)})`, ...userIds);
  const sent = new Map(rows.map((row) => [`${Number(row.user_id)}:${Number(row.place_id)}`, row]));
  const due = [];
  for (const { users, tours } of found) {
    for (const userId of users) {
      for (const tour of tours) {
        const { hash, removed } = sent.get(`${userId}:${tour.id}`) || {};
        if (!Number(removed) && hash !== tour.hash) due.push({ userId, tour });
      }
    }
  }
  return due;
}

/** Forgets what earlier looks learned, as if the plugin had just started. */
function forgetLooks() {
  overUntil.clear();
  lastLook.clear();
}

module.exports = { readDefault, saveDefault, saveChoice, wantsAutoSync, isOver, dueTours, forgetLooks };
