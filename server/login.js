'use strict';

const { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { HammerheadError, requestToken } = require('./hammerhead.js');
const { query, exec } = require('./db.js');

const AUTHORIZE_URL = 'https://api.hammerhead.io/v1/auth/oauth/authorize';
const CALLBACK_PATH = '/api/plugins/send-to-karoo/callback';
const STATE_LIFETIME_MS = 24 * 60 * 60 * 1000;
const REFRESH_EARLY_MS = 60 * 1000;

// The plugin runs the login itself: TREK's own OAuth client adds PKCE, which the Hammerhead API
// does not document, and it reports no reason when the login fails.

const refreshing = new Map();

function client(ctx) {
  const { oauth_client_id: id, oauth_client_secret: secret } = ctx.config;
  return id && secret ? { id: String(id).trim(), secret: String(secret).trim() } : null;
}

function sign(secret, userId, payload) {
  return createHmac('sha256', secret).update(`login:${userId}:${payload}`).digest('base64url');
}

/** The address of the Hammerhead login. Its state names the user, the TREK address and the time, signed. */
function loginUrl({ id, secret }, userId, origin) {
  if (!/^https?:\/\/[a-z0-9.:[\]-]+$/i.test(origin || '')) return null;
  const payload = `${Date.now().toString(36)}.${Buffer.from(origin).toString('base64url')}`;
  const url = new URL(AUTHORIZE_URL);
  const query = new URLSearchParams({
    client_id: id,
    redirect_uri: origin + CALLBACK_PATH,
    response_type: 'code',
    // route:read shows which routes the rider has deleted at Hammerhead.
    scope: 'route:read route:write',
    state: `${payload}.${sign(secret, userId, payload)}`,
  });
  // A space as %20: not every server reads the "+" of URLSearchParams as one.
  url.search = query.toString().replace(/\+/g, '%20');
  return url.href;
}

/** The redirect address the state was made for, or null when it is forged, too old or another user's. */
function redirectFromState({ secret }, userId, state) {
  const [time, origin, signature] = String(state || '').split('.');
  if (!signature) return null;
  const expected = Buffer.from(sign(secret, userId, `${time}.${origin}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Date.now() - parseInt(time, 36) > STATE_LIFETIME_MS) return null;
  return Buffer.from(origin, 'base64url').toString() + CALLBACK_PATH;
}

const cipherKey = (secret) => createHash('sha256').update(`tokens:${secret}`).digest();

function encrypt(secret, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cipherKey(secret), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** Null when the admin has entered another client since: its tokens are worthless then. */
function decrypt(secret, text) {
  try {
    const bytes = Buffer.from(text, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', cipherKey(secret), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]));
  } catch {
    return null;
  }
}

/** { tokens, error, stored }: `stored` is the encrypted row as it is, to change exactly that login later. */
async function readLogin(ctx, userId) {
  const [row] = await query(ctx, 'SELECT tokens, error FROM logins WHERE user_id = ?', userId);
  const { secret } = client(ctx) || {};
  return {
    tokens: row && row.tokens && secret ? decrypt(secret, row.tokens) : null,
    error: (row && row.error) || null,
    stored: (row && row.tokens) || null,
  };
}

async function saveLogin(ctx, userId, tokens, error) {
  await exec(
    ctx,
    `INSERT INTO logins (user_id, tokens, error) VALUES (?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET tokens = excluded.tokens, error = excluded.error`,
    userId,
    tokens && encrypt(client(ctx).secret, tokens),
    error,
  );
}

async function forgetLogin(ctx, userId) {
  await exec(ctx, 'DELETE FROM logins WHERE user_id = ?', userId);
}

/** Finishes a login. Returns whether it worked; the reason for a failure is kept for the Karoo tab. */
async function finishLogin(ctx, userId, query) {
  const app = client(ctx);
  const redirectUri = app && redirectFromState(app, userId, query.state);
  if (!redirectUri) return false;
  if (!query.code) {
    await saveLogin(ctx, userId, null, String(query.error || 'no code').slice(0, 200));
    return false;
  }
  try {
    // A "+" in the code arrives as a space when Hammerhead does not encode it.
    const code = String(query.code).replace(/ /g, '+');
    const tokens = await requestToken(app, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
    await saveLogin(ctx, userId, tokens, null);
    return true;
  } catch (err) {
    if (!(err instanceof HammerheadError)) throw err;
    ctx.log.warn('Hammerhead login failed', { error: err.detail });
    await saveLogin(ctx, userId, null, err.detail);
    return false;
  }
}

/**
 * Renews the login that was stored as `stored`. The rider may disconnect or sign in anew while
 * Hammerhead answers, so only that very row is changed: the new tokens never bring back a login
 * that was removed, nor replace a newer one. Null when the login is gone.
 */
async function refresh(ctx, userId, tokens, stored) {
  try {
    const next = await requestToken(client(ctx), { grant_type: 'refresh_token', refresh_token: tokens.refresh });
    const merged = { ...next, refresh: next.refresh || tokens.refresh };
    const { changes } = await exec(
      ctx,
      'UPDATE logins SET tokens = ?, error = NULL WHERE user_id = ? AND tokens = ?',
      encrypt(client(ctx).secret, merged),
      userId,
      stored,
    );
    return changes ? merged.access : null;
  } catch (err) {
    if (err instanceof HammerheadError && err.code !== 'unavailable' && err.code !== 'rate_limited') {
      await exec(ctx, 'DELETE FROM logins WHERE user_id = ? AND tokens = ?', userId, stored);
      throw new HammerheadError('reconnect');
    }
    throw err;
  }
}

/** A valid access token, or null without a login. */
async function accessToken(ctx, userId) {
  const { tokens, stored } = await readLogin(ctx, userId);
  if (!tokens) return null;
  if (!tokens.refresh || !tokens.expires || tokens.expires - REFRESH_EARLY_MS > Date.now()) return tokens.access;
  // A refresh token may work only once, so sends at the same time share one refresh.
  if (!refreshing.has(userId)) {
    refreshing.set(userId, refresh(ctx, userId, tokens, stored).finally(() => refreshing.delete(userId)));
  }
  return refreshing.get(userId);
}

module.exports = { CALLBACK_PATH, client, loginUrl, readLogin, finishLogin, forgetLogin, accessToken };
