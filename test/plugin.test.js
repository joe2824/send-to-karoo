'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const { test, before, after, beforeEach, mock } = require('node:test');
const Module = require('node:module');
const manifest = require('../trek-plugin.json');
const { buildGpx, gpxFilename, previewPath } = require('../server/gpx.js');
const db = require('../server/db.js');
// The plugin's own pace would slow every test down; the rate limit test sets it back.
const PACE = { ...db.pace };
Object.assign(db.pace, { burst: 1e9, perSecond: 1e9 });

const LINE = JSON.stringify([[50.35, 8.75, 130], [50.36, 8.76, 142.5], [50.37, 8.78]]);
const realFetch = globalThis.fetch;
let plugin;
let createMockHost;
let server;
let calls;
let answer;
let now = Date.now();

// Stands in for api.hammerhead.io and records the multipart bodies that arrive.
before(async () => {
  // The CommonJS build of trek-plugin-sdk 1.10.0 throws on require, so the ESM
  // build is injected, the same way TREK injects the SDK at runtime.
  const sdk = await import('trek-plugin-sdk');
  createMockHost = sdk.createMockHost;
  const load = Module._load;
  Module._load = (request, ...rest) => (request === 'trek-plugin-sdk' ? sdk : load(request, ...rest));
  plugin = require('../server/index.js');

  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const call = { method: req.method, url: req.url, auth: req.headers.authorization, body: Buffer.concat(chunks).toString() };
      calls.push(call);
      // An answer may be a promise, to hold Hammerhead back while the test does something else.
      Promise.resolve(answer(call)).then(({ status, body }) => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body || {}));
      });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = (url, init) => realFetch(String(url).replace('https://api.hammerhead.io', base), init);
});
after(() => {
  globalThis.fetch = realFetch;
  server.close();
});
beforeEach(() => {
  mock.timers.reset();
  // Each test starts an hour after the one before, as the plugin remembers its last look.
  now += 60 * 60 * 1000;
  mock.timers.enable({ apis: ['Date'], now });
  calls = [];
  answer = () => ({ status: 201, body: { id: 'r-1' } });
});

const CLIENT = { oauth_client_id: 'id', oauth_client_secret: 'secret' };

async function setup({ connected = true, trip = { end_date: '2999-01-01' }, members = [1], geometry = LINE, config = CLIENT, engine = 'sqlite', extraTrips = {} } = {}) {
  const places = [
    { id: 11, trip_id: 1, name: 'Vogelsberg & "Süd"', route_geometry: geometry },
    { id: 12, trip_id: 1, name: 'Hotel', route_geometry: null },
  ];
  const days = [
    { id: 5, day_number: 1, date: '2027-05-01', assignments: [{ place_id: 11 }, { place_id: 12 }] },
    { id: 6, day_number: 2, date: null, assignments: [] },
  ];
  const host = createMockHost({
    grants: manifest.permissions,
    actingUserId: 1,
    config,
    trips: { 1: { members, data: { id: 1, user_id: 1, ...trip }, places, days }, ...extraTrips },
  });
  // The mock host keeps no rows, so the plugin gets a real in-memory SQLite.
  const db = new DatabaseSync(':memory:');
  const migrations = {};
  // On Postgres every "?" must have become $1, $2, ..., one per value; SQLite reads those as ?1, ?2.
  const prepare = (sql, args) => {
    if (engine !== 'postgres') return db.prepare(sql);
    assert.doesNotMatch(sql.replace(/'(?:[^']|'')*'/g, ''), /\?/, `a "?" left for Postgres: ${sql}`);
    const numbers = [...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
    assert.equal(Math.max(0, ...numbers), args.length, `placeholders do not fit the values: ${sql}`);
    return db.prepare(sql.replace(/\$(\d+)/g, '?$1'));
  };
  Object.assign(host.ctx.db, {
    engine: async () => engine,
    migrate: async (id, sql) => {
      migrations[id] = sql;
      db.exec(sql);
    },
    query: async (sql, ...args) => prepare(sql, args).all(...args),
    exec: async (sql, ...args) => prepare(sql, args).run(...args),
  });
  await plugin.onLoad(host.ctx);
  const call = async (method, path, extra) => {
    const route = plugin.routes.find((r) => r.method === method && r.path === path);
    const res = await route.handler({ method, path, query: {}, body: null, user: { id: 1 }, ...extra }, host.ctx);
    return { status: res.status, location: res.headers.location, body: res.body ? JSON.parse(res.body) : null };
  };
  const app = {
    host,
    migrations,
    places,
    list: (user = { id: 1 }) => call('GET', '/tours', { query: { tripId: '1', origin: 'https://trek.example' }, user }),
    callback: (query, user = { id: 1 }) => call('GET', '/callback', { query, user }),
    disconnect: () => call('POST', '/disconnect'),
    autoSync: (enabled, user = { id: 1 }) => call('POST', '/auto-sync', { body: { tripId: 1, enabled }, user }),
    setDefault: (autoSync, user = { id: 1 }) => call('POST', '/preferences', { body: { autoSync }, user }),
    checkRemoved: () => call('POST', '/removed'),
    later: (minutes) => mock.timers.tick(minutes * 60 * 1000),
    openTrip: async () => {
      assert.deepEqual(await plugin.hooks.warningProvider.getWarnings(1, host.ctx), []);
      await new Promise((resolve) => setTimeout(resolve, 60));
    },
    check: (isAdmin = true) => call('POST', '/check', { body: { origin: 'https://t' }, user: { id: 1, isAdmin } }),
    send: (placeId = 11) => call('POST', '/send', { body: { tripId: 1, placeId } }),
  };
  if (connected) {
    await login(app);
    calls = [];
  }
  return app;
}

const state = async (app, user) => new URL((await app.list(user)).body.loginUrl).searchParams.get('state');

async function login(app, tokens = { access_token: 'tok', refresh_token: 'ref', expires_in: 3600 }, user = { id: 1 }) {
  const before = answer;
  answer = () => ({ status: 200, body: tokens });
  const res = await app.callback({ code: 'a b', state: await state(app, user) }, user);
  answer = before;
  return res;
}

test('lists only tours, with distance and state', async () => {
  const { body } = await (await setup()).list();
  assert.equal(body.connected, true);
  assert.equal(body.tours.length, 1);
  assert.equal(body.tours[0].state, 'new');
  assert.deepEqual(body.tours[0].days, [{ number: 1, date: '2027-05-01' }]);
  assert.ok(body.tours[0].distance > 2500 && body.tours[0].distance < 3500);
});

test('uploads the GPX, then replaces it instead of duplicating it', async () => {
  const app = await setup();
  assert.deepEqual((await app.send()).body, { ok: true });
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, '/v1/api/routes/file');
  assert.equal(calls[0].auth, 'Bearer tok');
  assert.match(calls[0].body, /name="file"; filename="Vogelsberg & Süd\.gpx"/);
  assert.match(calls[0].body, /<name>Vogelsberg &amp; &quot;Süd&quot;<\/name>/);
  assert.match(calls[0].body, /<trkpt lat="50\.36" lon="8\.76"><ele>142\.5<\/ele><\/trkpt>/);
  assert.equal((await app.list()).body.tours[0].state, 'sent');

  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  assert.equal((await app.list()).body.tours[0].state, 'changed');
  answer = () => ({ status: 200, body: { id: 'r-1' } });
  await app.send();
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[1].url, '/v1/api/routes/r-1/file');
  assert.equal((await app.list()).body.tours[0].state, 'sent');
});

test('creates the route again when it was deleted at Hammerhead', async () => {
  const app = await setup();
  await app.send();
  answer = (c) => (c.method === 'PUT' ? { status: 404 } : { status: 201, body: { id: 'r-2' } });
  assert.deepEqual((await app.send()).body, { ok: true });
  answer = () => ({ status: 200 });
  await app.send();
  assert.equal(calls.at(-1).url, '/v1/api/routes/r-2/file');
});

test('deletes and creates the route when Hammerhead refuses to update it', async () => {
  const app = await setup();
  await app.send();
  calls = [];
  const old = { status: 204 };
  answer = (c) => (c.method === 'PUT' ? { status: 403 } : c.method === 'DELETE' ? old : { status: 201, body: { id: 'r-2' } });
  assert.deepEqual((await app.send()).body, { ok: true });
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), ['PUT /v1/api/routes/r-1/file', 'DELETE /v1/api/routes/r-1', 'POST /v1/api/routes/file']);

  // An old route that cannot be deleted stays the only one.
  calls = [];
  old.status = 403;
  assert.equal((await app.send()).body.detail, 'PUT: HTTP 403 {}, DELETE: HTTP 403 {}');
  assert.deepEqual(calls.map((c) => c.method), ['PUT', 'DELETE']);
});

test('reports failures and keeps the tour unsent', async () => {
  const app = await setup();
  for (const [status, code] of [[401, 'reconnect'], [403, 'forbidden'], [422, 'rejected'], [429, 'rate_limited'], [503, 'unavailable']]) {
    answer = () => ({ status });
    assert.deepEqual((await app.send()).body, { ok: false, code, detail: `POST: HTTP ${status} {}` });
    // A refused login is forgotten, so the tab offers to connect again.
    assert.equal((await app.list()).body.connected, code !== 'reconnect');
    if (code === 'reconnect') await login(app);
  }
  assert.equal((await app.list()).body.tours[0].state, 'new');
});

test('a double click sends once', async () => {
  const app = await setup();
  const results = await Promise.all([app.send(), app.send()]);
  assert.deepEqual(results.map((r) => r.body), [{ ok: true }, { ok: false, code: 'busy' }]);
  assert.equal(calls.length, 1);
});

test('sends nothing without a connection, a route or a tour', async () => {
  const offline = await setup({ connected: false });
  assert.equal((await offline.list()).body.connected, false);
  assert.equal((await offline.send()).body.code, 'reconnect');
  const empty = await setup({ geometry: null });
  assert.deepEqual((await empty.list()).body.tours, []);
  assert.equal((await empty.send()).status, 404);
  assert.equal((await (await setup()).send(12)).status, 404);
  assert.equal(calls.length, 0);
});

test('says whether the admin set it up, without handing out the client', async () => {
  assert.equal((await (await setup()).list()).body.configured, true);
  const { body } = await (await setup({ config: { oauth_client_id: 'id' }, connected: false })).list();
  assert.equal(body.configured, false);
  assert.ok(!JSON.stringify((await (await setup()).list()).body).includes('secret'));
});

test('tells an accepted secret from a wrong one, for administrators only', async () => {
  const app = await setup();
  answer = (c) => (c.body.includes('client_secret=secret') ? { status: 400, body: { error: 'invalid_grant' } } : { status: 401, body: { error: 'invalid_client' } });
  assert.deepEqual((await app.check()).body, { result: 'accepted', detail: 'HTTP 400 invalid_grant' });
  assert.match(calls[0].body, /redirect_uri=https%3A%2F%2Ft%2Fapi%2Fplugins%2Fsend-to-karoo%2Fcallback/);
  answer = () => ({ status: 401, body: { message: 'bad client' } });
  assert.deepEqual((await app.check()).body, { result: 'same', detail: 'HTTP 401 bad client' });
  answer = () => ({ status: 401, body: { message: 'invalid_auth_request' } });
  assert.equal((await app.check()).body.result, 'address', 'the Client ID or the redirect URL is not the one at Hammerhead');
  assert.equal((await (await setup({ config: {}, connected: false })).check()).body.result, 'missing');
  assert.equal((await app.check(false)).status, 403);
});

test('checks the credentials from the instance settings as well', async () => {
  assert.deepEqual(manifest.actions.map((a) => [a.key, a.scope]), [['checkCredentials', 'instance']]);
  const app = await setup();
  answer = (c) => (c.body.includes('client_secret=secret') ? { status: 400, body: { error: 'invalid_grant' } } : { status: 401, body: { error: 'invalid_client' } });
  // Hammerhead tells the secrets apart only for the redirect URL entered there, and the button has
  // no browser page to ask: it waits for the address an administrator's browser reports.
  const before = calls.length;
  await app.list({ id: 1 });
  const unknown = await plugin.actions.checkCredentials(app.host.ctx);
  assert.deepEqual([unknown.ok, calls.length], [false, before], 'a rider cannot set the address');
  assert.match(unknown.message, /Settings > Plugins/);
  await app.list({ id: 1, isAdmin: true });
  assert.equal((await plugin.actions.checkCredentials(app.host.ctx)).ok, true);
  assert.match(calls.at(-1).body, /redirect_uri=https%3A%2F%2Ftrek\.example%2Fapi%2Fplugins%2Fsend-to-karoo%2Fcallback/);
  answer = () => ({ status: 401, body: { error: 'invalid_client' } });
  const refused = await plugin.actions.checkCredentials(app.host.ctx);
  assert.match(refused.message, /wrong secret/);
  answer = () => ({ status: 401, body: { message: 'invalid_auth_request' } });
  const address = await plugin.actions.checkCredentials(app.host.ctx);
  assert.match(address.message, /redirect URL/);
  for (const { ok, message } of [unknown, refused, address]) assert.ok(!ok && message.length <= 200, message);
  const count = calls.length;
  const empty = await setup({ config: {}, connected: false });
  assert.deepEqual([(await plugin.actions.checkCredentials(empty.host.ctx)).ok, calls.length], [false, count]);
});

test('tells the settings page whether the admin set it up', async () => {
  const prefs = (app) => plugin.routes.find((r) => r.path === '/preferences' && r.method === 'GET').handler({ user: { id: 1 }, query: {} }, app.host.ctx);
  assert.equal(JSON.parse((await prefs(await setup())).body).configured, true);
  const signIn = (app) => plugin.routes.find((r) => r.path === '/preferences' && r.method === 'GET').handler({ user: { id: 1 }, query: { origin: 'https://trek.example' } }, app.host.ctx);
  const offline = JSON.parse((await signIn(await setup({ connected: false }))).body);
  assert.match(offline.loginUrl, /redirect_uri=https%3A%2F%2Ftrek\.example%2Fapi%2Fplugins%2Fsend-to-karoo%2Fcallback/);
  assert.equal(JSON.parse((await prefs(await setup({ connected: false }))).body).loginUrl, null, 'no login without a browser address');
  assert.equal(JSON.parse((await prefs(await setup({ config: {}, connected: false }))).body).configured, false);
});

test('signs in the way the Hammerhead API documents it', async () => {
  const app = await setup({ connected: false });
  const url = new URL((await app.list()).body.loginUrl);
  assert.equal(url.origin + url.pathname, 'https://api.hammerhead.io/v1/auth/oauth/authorize');
  assert.match(url.search, /&scope=route%3Aread%20route%3Awrite&/);
  assert.deepEqual([...url.searchParams.keys()], ['client_id', 'redirect_uri', 'response_type', 'scope', 'state']);
  assert.equal((await login(app)).location, '/plugin-frame/send-to-karoo/login.html?ok');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].body)), {
    client_id: 'id',
    client_secret: 'secret',
    grant_type: 'authorization_code',
    code: 'a+b',
    redirect_uri: 'https://trek.example/api/plugins/send-to-karoo/callback',
  });
  const { body } = await app.list();
  assert.equal(body.connected, true);
  await app.disconnect();
  assert.equal((await app.list()).body.connected, false);
});

test('shows why a login failed', async () => {
  const app = await setup({ connected: false });
  answer = () => ({ status: 401, body: { error: 'invalid_token_request' } });
  assert.equal((await app.callback({ code: 'c', state: await state(app) })).location, '/plugin-frame/send-to-karoo/login.html?failed');
  assert.equal((await app.list()).body.loginError, 'HTTP 401 invalid_token_request');
  await app.callback({ error: 'access_denied', state: await state(app) });
  assert.equal((await app.list()).body.loginError, 'access_denied');
  await login(app);
  assert.equal((await app.list()).body.loginError, null);
});

test('refuses a forged login or one started by another user', async () => {
  const app = await setup({ connected: false });
  const mine = await state(app);
  for (const [value, user] of [[mine, { id: 2 }], [`${mine}x`, { id: 1 }], ['a.b.c', { id: 1 }], [undefined, { id: 1 }]]) {
    assert.match((await app.callback({ code: 'c', state: value }, user)).location, /failed$/);
  }
  assert.equal(calls.length, 0);
});

test('renews an expired token once and keeps the refresh token', async () => {
  const app = await setup({ connected: false });
  await login(app, { access_token: 'old', refresh_token: 'ref', expires_in: 1 });
  calls = [];
  answer = (c) => (c.url.endsWith('/token') ? { status: 200, body: { access_token: 'new', expires_in: 1 } } : { status: 201, body: { id: 'r' } });
  await app.send();
  assert.match(calls[0].body, /grant_type=refresh_token&refresh_token=ref$/);
  assert.equal(calls[1].auth, 'Bearer new');
  answer = () => ({ status: 503 });
  assert.equal((await app.send()).body.code, 'unavailable');
  assert.equal((await app.list()).body.connected, true);
  answer = () => ({ status: 400, body: { error: 'invalid_grant' } });
  assert.equal((await app.send()).body.code, 'reconnect');
  assert.equal((await app.list()).body.connected, false);
});

test('auto-sync sends new and changed tours, and nothing twice', async () => {
  const app = await setup();
  await app.openTrip();
  assert.equal(calls.length, 0);
  await app.setDefault(true);
  assert.equal((await app.list()).body.autoSync, true);
  await app.openTrip();
  await app.openTrip();
  assert.deepEqual(calls.map((c) => c.method), ['POST']);
  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  await app.openTrip();
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'GET', 'PUT']);
  assert.equal((await app.list()).body.tours[0].state, 'sent');
});

test('the choice for a trip beats the default', async () => {
  const app = await setup();
  await app.setDefault(true);
  await app.autoSync(false);
  await app.openTrip();
  assert.equal(calls.length, 0);
  await app.setDefault(false);
  await app.autoSync(true);
  await app.openTrip();
  assert.equal(calls.length, 1);
});

test('auto-sync leaves trips alone that are over or archived', async () => {
  for (const trip of [{ end_date: '2001-01-01' }, { is_archived: 1 }]) {
    const app = await setup({ trip });
    await app.setDefault(true);
    await app.openTrip();
    assert.equal(calls.length, 0);
    assert.equal((await app.list()).body.autoSync, null);
  }
});

test('notices a route deleted at Hammerhead and leaves it alone until it is sent again', async () => {
  const app = await setup();
  await app.autoSync(true);
  await app.send();
  let listed = ['r-1'];
  answer = (c) => (c.method === 'GET'
    ? { status: 200, body: { totalPages: 2, data: c.url.includes('page=2&') ? listed.map((id) => ({ id })) : [{ id: 'other' }] } }
    : { status: 201, body: { id: 'r-2' } });
  app.later(5);
  assert.deepEqual((await app.checkRemoved()).body.look, { ok: true, listed: 2, found: 0 });
  listed = [];
  assert.equal((await app.checkRemoved()).body.look, null, 'asks at most every 15 seconds');
  app.later(1);
  assert.deepEqual((await app.checkRemoved()).body.look, { ok: true, listed: 1, found: 1 });
  let [tour] = (await app.list()).body.tours;
  assert.equal(tour.state, 'removed');
  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  calls = [];
  await app.openTrip();
  assert.deepEqual(calls.filter((c) => c.method !== 'GET'), []);
  await app.autoSync(true);
  await app.openTrip();
  [tour] = (await app.list()).body.tours;
  assert.equal(tour.state, 'sent');
});

test('concludes nothing from a failed list or a route that is brand new', async () => {
  const app = await setup();
  await app.send();
  answer = () => ({ status: 200, body: { totalPages: 1, data: [] } });
  app.later(1);
  assert.equal((await app.checkRemoved()).body.look.found, 0);
  app.later(5);
  answer = () => ({ status: 403 });
  assert.deepEqual((await app.checkRemoved()).body.look, { ok: false, code: 'forbidden', detail: 'GET: HTTP 403 {}' });
  app.later(5);
  answer = (c) => (c.url.includes('page=2&') ? { status: 503 } : { status: 200, body: { totalPages: 2, data: [] } });
  assert.equal((await app.checkRemoved()).body.look.ok, false);
  assert.equal((await app.list()).body.tours[0].state, 'sent');
});

test('auto-sync serves all members who want it, but nobody who left the trip', async () => {
  const members = [1, 2];
  const app = await setup({ members });
  const second = { id: 2 };
  await login(app, { access_token: 'tok2', refresh_token: 'ref2', expires_in: 3600 }, second);
  await app.setDefault(true, second);
  calls = [];
  await app.openTrip();
  assert.deepEqual(calls.map((c) => c.auth), ['Bearer tok2']);
  members.pop();
  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  await app.openTrip();
  assert.equal(calls.length, 1);
});

test('the preview fits its box, north up', () => {
  const at = (lat, lng) => ({ lat, lng, ele: null });
  assert.equal(previewPath([at(0, 0), at(1, 1)]), 'M0.0 100.0L100.0 0.0');
  assert.equal(previewPath([at(1, 1), at(1, 1)]), 'M50.0 50.0L50.0 50.0');
  const long = previewPath(Array.from({ length: 12000 }, (_, i) => at(50 + i / 1e5, 8)));
  assert.ok(long.length < 1200 && long.endsWith('L50.0 0.0'));
});

test('file names and XML stay valid', () => {
  assert.equal(gpxFilename('A/B: "C"\r\n'), 'A B C.gpx');
  assert.equal(gpxFilename('///'), 'Tour.gpx');
  assert.ok(!buildGpx('a\u0001<b>', [{ lat: 1, lng: 2, ele: null }]).includes('\u0001'));
});

test('the preview never starts below zero, which the Karoo tab cannot read', () => {
  const at = ([lat, lng]) => ({ lat, lng, ele: null });
  // Found by search: before the fix this gave "L63.5 -0.0".
  const path = previewPath([[45.4542, 8.7282], [55.3299, 9.5546], [44.7555, 5.4981]].map(at));
  assert.equal(path, 'M58.0 93.4L63.5 0.0L36.5 100.0');
});

test('a login Hammerhead refuses while reading the list is forgotten, so the tab does not ask forever', async () => {
  const app = await setup();
  await app.send();
  app.later(5);
  answer = () => ({ status: 401 });
  assert.equal((await app.checkRemoved()).body.look.code, 'reconnect');
  assert.equal((await app.list()).body.connected, false);
});

test('an update that deleted the old route but failed to create one leaves the tour unsent, not deleted', async () => {
  const app = await setup();
  await app.autoSync(true);
  await app.send();
  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  answer = (c) => (c.method === 'PUT' ? { status: 403 } : c.method === 'DELETE' ? { status: 204 } : { status: 503 });
  assert.equal((await app.send()).body.code, 'unavailable');
  app.later(5);
  answer = () => ({ status: 200, body: { totalPages: 1, data: [] } });
  assert.equal((await app.checkRemoved()).body.look.found, 0);
  assert.equal((await app.list()).body.tours[0].state, 'changed');
  calls = [];
  answer = () => ({ status: 201, body: { id: 'r-2' } });
  await app.openTrip();
  assert.deepEqual(calls.map((c) => c.method), ['POST'], 'creates it at once, with no update of the deleted route');
  assert.equal((await app.list()).body.tours[0].state, 'sent');
});

test('auto-sync asks for the route list once when Hammerhead cannot list it', async () => {
  const app = await setup();
  app.places.push({ id: 13, trip_id: 1, name: 'Rhön', route_geometry: JSON.stringify([[50.5, 9.9], [50.6, 10]]) });
  await app.setDefault(true);
  await app.openTrip();
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'POST']);
  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  app.places[2].route_geometry = JSON.stringify([[50.5, 9.9], [50.7, 10]]);
  app.later(11);
  calls = [];
  answer = () => ({ status: 503 });
  await app.openTrip();
  assert.deepEqual(calls.map((c) => c.method), ['GET']);
});

test('a route created without an id is reported and not created again by auto-sync', async () => {
  const app = await setup();
  answer = () => ({ status: 201, body: {} });
  assert.equal((await app.send()).body.code, 'rejected');
  await app.setDefault(true);
  calls = [];
  await app.openTrip();
  assert.equal(calls.length, 0);
});

test('a login disconnected while its token is renewed stays disconnected', async () => {
  const app = await setup({ connected: false });
  await login(app, { access_token: 'old', refresh_token: 'ref', expires_in: 1 });
  calls = [];
  let release;
  answer = (c) => (c.url.endsWith('/token')
    ? new Promise((resolve) => { release = () => resolve({ status: 200, body: { access_token: 'new', expires_in: 3600 } }); })
    : { status: 201, body: { id: 'r' } });
  const sending = app.send();
  while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
  await app.disconnect();
  release();
  assert.equal((await sending).body.code, 'reconnect');
  assert.equal((await app.list()).body.connected, false);
  assert.deepEqual(calls.map((c) => c.url), ['/v1/auth/oauth/token'], 'sends nothing for a login that is gone');
});

test('an error while auto-sync reads a trip does not break the trip or the dashboard', async () => {
  const app = await setup();
  await app.setDefault(true);
  app.host.ctx.trips.getById = async () => { throw new Error('no access'); };
  await app.openTrip();
  assert.deepEqual(await plugin.hooks.tripCardProvider.getCards([1], app.host.ctx), []);
  assert.equal(calls.length, 0);
});

test('sent_at holds a time in milliseconds on Postgres too', async () => {
  const app = await setup();
  assert.match(app.migrations['005_sent_at'], /\bsent_at BIGINT\b/);
  // Past the 2^31 an INTEGER column of Postgres takes.
  assert.ok(Date.now() > 2 ** 31);
});

test('works on Postgres, with $1 placeholders', async () => {
  const app = await setup({ engine: 'postgres' });
  assert.deepEqual((await app.send()).body, { ok: true });
  assert.equal((await app.list()).body.tours[0].state, 'sent');
  await app.setDefault(true);
  await app.autoSync(true);
  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  answer = (c) => (c.method === 'GET' ? { status: 200, body: { totalPages: 1, data: [{ id: 'r-1' }] } } : { status: 200, body: { id: 'r-1' } });
  app.later(11);
  calls = [];
  await app.openTrip();
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'PUT']);
  assert.equal((await app.checkRemoved()).body.look, null);
  assert.equal((await app.list()).body.tours[0].state, 'sent');
  assert.equal((await (await setup({ engine: 'postgres' })).list()).body.connected, true);
  await app.disconnect();
  await plugin.deleteUserData({ userId: 1 }, app.host.ctx);
});

/** TREK's limit on ctx calls, a burst of 60 and then `perSecond`: a call past it is refused. */
function rateLimit(ctx, perSecond) {
  const stats = { calls: 0, refused: 0 };
  let tokens = 60;
  let filled = performance.now();
  const gate = () => {
    const now = performance.now();
    tokens = Math.min(60, tokens + ((now - filled) / 1000) * perSecond);
    filled = now;
    stats.calls += 1;
    if (tokens < 1) {
      stats.refused += 1;
      throw new Error('HOST_ERROR: rate limit exceeded — slow down ctx.* calls');
    }
    tokens -= 1;
  };
  for (const [target, names] of [[ctx.db, ['query', 'exec']], [ctx.trips, ['getById', 'members', 'getPlaces', 'getDays']]]) {
    for (const name of names) {
      const call = target[name].bind(target);
      target[name] = async (...args) => {
        gate();
        return call(...args);
      };
    }
  }
  return stats;
}

/** Waits until the plugin has made no call for a while, so the sends of a sync are done. */
async function settle(stats) {
  for (let last = -1; last !== stats.calls; ) {
    last = stats.calls;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

function moreTrips(count) {
  const trips = {};
  for (let id = 2; id <= count; id += 1) {
    trips[id] = {
      members: [1],
      data: { id, user_id: 1, end_date: '2999-01-01' },
      places: [{ id: 1000 + id, trip_id: id, name: `Tour ${id}`, route_geometry: JSON.stringify([[50 + id / 100, 8], [50 + id / 100, 8.1]]) }],
      days: [],
    };
  }
  return trips;
}

test('the dashboard with 40 active trips stays within TREK\'s rate limit and sends every tour once', async () => {
  // TREK's 20 a second and the plugin's own pace, both ten times faster so the test is quick.
  const SPEED = 10;
  Object.assign(db.pace, { burst: PACE.burst, perSecond: PACE.perSecond * SPEED });
  try {
    const app = await setup({ extraTrips: moreTrips(40) });
    await app.setDefault(true);
    const tripIds = Array.from({ length: 40 }, (_, i) => i + 1);
    const stats = rateLimit(app.host.ctx, 20 * SPEED);
    let id = 0;
    answer = () => ({ status: 201, body: { id: `r-${++id}` } });
    const uploads = () => calls.filter((c) => c.method === 'POST').length;
    let rounds = 0;
    while (uploads() < 40 && rounds < 10) {
      rounds += 1;
      const before = stats.calls;
      assert.deepEqual(await plugin.hooks.tripCardProvider.getCards(tripIds, app.host.ctx), []);
      assert.ok(stats.calls - before <= 30, `a dashboard look made ${stats.calls - before} calls`);
      await settle(stats);
    }
    assert.equal(stats.refused, 0, 'no call past the limit');
    assert.equal(rounds, 5, '9 trips a look');
    const names = calls.map((c) => /filename="([^"]+)"/.exec(c.body)[1]);
    assert.equal(new Set(names).size, 40, 'each tour once');
    calls = [];
    await plugin.hooks.tripCardProvider.getCards(tripIds, app.host.ctx);
    await settle(stats);
    assert.equal(calls.length, 0);
  } finally {
    Object.assign(db.pace, { burst: 1e9, perSecond: 1e9 });
  }
});

test('a trip that cannot be read does not keep the others from syncing', async () => {
  const app = await setup({ extraTrips: moreTrips(3) });
  await app.setDefault(true);
  const getById = app.host.ctx.trips.getById.bind(app.host.ctx.trips);
  app.host.ctx.trips.getById = async (tripId) => {
    if (tripId === 2) throw new Error('trip 2 is broken');
    return getById(tripId);
  };
  await plugin.hooks.tripCardProvider.getCards([1, 2, 3], app.host.ctx);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(calls.map((c) => /filename="([^"]+)"/.exec(c.body)[1]).sort(), ['Tour 3.gpx', 'Vogelsberg & Süd.gpx']);
});

test('the dashboard does not read a trip that is over every time, but opening an extended trip syncs it', async () => {
  const app = await setup({ extraTrips: moreTrips(2) });
  await app.setDefault(true);
  let archived = 1;
  let reads = 0;
  const getById = app.host.ctx.trips.getById.bind(app.host.ctx.trips);
  app.host.ctx.trips.getById = async (tripId) => {
    const trip = await getById(tripId);
    if (tripId !== 1) return trip;
    reads += 1;
    return { ...trip, is_archived: archived };
  };
  const openDashboard = async () => {
    await plugin.hooks.tripCardProvider.getCards([1, 2], app.host.ctx);
    await new Promise((resolve) => setTimeout(resolve, 60));
  };
  const sent = () => calls.filter((c) => /filename="Vogelsberg/.test(c.body)).length;
  await openDashboard();
  await openDashboard();
  assert.equal(reads, 1);
  assert.equal(sent(), 0);
  archived = 0;
  await app.openTrip();
  assert.equal(sent(), 1);
  await openDashboard();
  assert.equal(reads, 3, 'the dashboard reads the trip again as well');
});

test('a save refused for the rate limit after an upload is tried again, so no second route appears', async () => {
  const app = await setup();
  const exec = app.host.ctx.db.exec;
  let refused = 0;
  app.host.ctx.db.exec = async (sql, ...args) => {
    if (/^INSERT INTO sent_routes/.test(sql) && !refused++) throw new Error('HOST_ERROR: rate limit exceeded — slow down ctx.* calls');
    return exec(sql, ...args);
  };
  assert.deepEqual((await app.send()).body, { ok: true });
  assert.equal(refused, 2, 'refused once, then saved');
  assert.equal((await app.list()).body.tours[0].state, 'sent');
  app.places[0].route_geometry = JSON.stringify([[50.35, 8.75], [50.4, 8.8]]);
  answer = () => ({ status: 200, body: { id: 'r-1' } });
  await app.send();
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'PUT']);
});
