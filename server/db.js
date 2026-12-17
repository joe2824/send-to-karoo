'use strict';

// Every call to TREK counts toward the plugin's rate limit: a burst of 60, then 20 a second, and
// a call past it is refused with "rate limit exceeded". TREK on Postgres takes $1, $2, ... where
// SQLite takes "?". So all SQL and trip reads of the plugin go through here.

/** The plugin's own pace, below TREK's, as TREK also counts calls the plugin does not see (logs). */
const pace = { burst: 40, perSecond: 15 };
let tokens = null;
let filled = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until the pace allows one more call to TREK. */
async function take() {
  for (;;) {
    const now = performance.now();
    tokens = tokens === null ? pace.burst : Math.min(pace.burst, tokens + ((now - filled) / 1000) * pace.perSecond);
    filled = now;
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }
    await sleep(Math.ceil(((1 - tokens) / pace.perSecond) * 1000));
  }
}

let postgres = false;

/** Asks once which engine the plugin's database runs on; the answer holds until the next load. */
async function useEngine(ctx) {
  postgres = (await ctx.db.engine()) === 'postgres';
}

/** The SQL in the engine's dialect: "?" outside string literals becomes $1, $2, ... on Postgres. */
function dialect(sql) {
  if (!postgres) return sql;
  let n = 0;
  return sql.replace(/'(?:[^']|'')*'|\?/g, (match) => (match === '?' ? `$${++n}` : match));
}

async function query(ctx, sql, ...args) {
  await take();
  return ctx.db.query(dialect(sql), ...args);
}

async function exec(ctx, sql, ...args) {
  await take();
  return ctx.db.exec(dialect(sql), ...args);
}

/** Runs a call to TREK other than SQL, such as ctx.trips.getById, at the plugin's pace. */
async function paced(call) {
  await take();
  return call();
}

/** "?, ?, ?" for an IN list of `count` values. */
const marks = (count) => Array.from({ length: count }, () => '?').join(', ');

const isRateLimited = (err) => /rate limit exceeded/i.test(String((err && err.message) || ''));

/** Runs `call` again after a short wait while TREK refuses it for the rate limit. */
async function retrying(call, waits = [300, 1000, 3000]) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call();
    } catch (err) {
      if (!isRateLimited(err) || attempt >= waits.length) throw err;
      await sleep(waits[attempt]);
    }
  }
}

module.exports = { pace, useEngine, query, exec, paced, marks, isRateLimited, retrying };
