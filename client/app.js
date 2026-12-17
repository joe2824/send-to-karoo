'use strict';

const GUIDE_URL = 'https://support.hammerhead.io/hc/en-us/articles/43558376710683-Creating-a-Developer-Account';
const BUTTON = { new: 'send', changed: 'update', sent: 'resend', removed: 'send' };
const STATE_ICON = { sent: 'check', changed: 'refresh', removed: 'cross' };
const ICONS = {
  bike: 'M5.5 21a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM18.5 21a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM12 17.5V14l-3-3 4-3 2 3h3M15 5h.01',
  send: 'M4 12h14M12 6l6 6-6 6',
  refresh: 'M20 11a8 8 0 0 0-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4L20 15M20 20v-5h-5',
  loading: 'M12 3a9 9 0 1 0 9 9',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  cross: 'M6 6l12 12M18 6 6 18',
  wrench: 'M14.5 6.5a4 4 0 0 1 5-1l-2.6 2.6 1 2 2 1 2.6-2.6a4 4 0 0 1-5.5 5L9 21.5 5.5 18l8-8a4 4 0 0 1 1-3.5Z',
  chevron: 'M6 9l6 6 6-6',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.6 1Z',
};

let context = null;
let data = null;
let loadFailed = false;
let loadId = 0;
let check = null;
// The last answer about which routes Hammerhead still has: { ok, listed, time } or { ok, code, detail }.
let look = null;
const sending = new Set();
// What auto-sync has already tried here, so a tour Hammerhead refuses is not sent over and over.
const tried = new Set();

const byId = (id) => document.getElementById(id);
const text = () => (/^de/i.test((context && context.locale) || '') ? TEXT.de : TEXT.en);

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function svg(tag, attributes, children = []) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const name in attributes) node.setAttribute(name, attributes[name]);
  node.append(...children);
  return node;
}

const STROKE = { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

function icon(name, size = 18) {
  const path = svg('path', { ...STROKE, d: ICONS[name], 'stroke-width': 2 });
  return svg('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' }, [path]);
}

function preview(tour) {
  // The start gets a dot; a path the pattern does not know is still drawn, only without it.
  const start = /^M(-?[\d.]+) (-?[\d.]+)/.exec(tour.preview);
  const image = svg('svg', { class: 'preview', viewBox: '-20 -20 140 140', 'aria-hidden': 'true' }, [
    svg('path', { ...STROKE, d: tour.preview, 'stroke-width': 5 }),
    ...(start ? [svg('circle', { cx: start[1], cy: start[2], r: 7, fill: 'var(--card)', stroke: 'currentColor', 'stroke-width': 5 })] : []),
  ]);
  if (/^#[0-9a-f]{6}$/i.test(tour.color || '')) image.style.color = tour.color;
  return image;
}

function formatDistance(meters) {
  const imperial = (context.formats || {}).distanceUnit === 'imperial';
  const value = meters / (imperial ? 1609.344 : 1000);
  return value.toLocaleString(context.locale, { maximumFractionDigits: 1 }) + (imperial ? ' mi' : ' km');
}

function dayTitle(day) {
  const title = text().day.replace('{n}', day.number);
  if (!day.date) return title;
  const date = new Date(`${day.date}T12:00:00`);
  return `${title} · ${date.toLocaleDateString(context.locale, { weekday: 'short', day: 'numeric', month: 'long' })}`;
}

/** [title, tours] per trip day in order, then the tours without a day. A tour on several days is listed on each. */
function toursByDay(tours) {
  const days = new Map();
  for (const tour of tours) {
    for (const day of tour.days) {
      if (!days.has(day.number)) days.set(day.number, { title: dayTitle(day), tours: [] });
      days.get(day.number).tours.push(tour);
    }
  }
  const groups = [...days.keys()].sort((a, b) => a - b).map((number) => days.get(number));
  const unplanned = tours.filter((tour) => !tour.days.length);
  // With nothing planned at all, a lone "Without a day" heading would only be noise.
  if (unplanned.length) groups.push({ title: groups.length ? text().noDay : null, tours: unplanned });
  return groups;
}

function tourCard(tour) {
  const t = text();
  const busy = sending.has(tour.id);
  const card = element('article', `panel tour tour-${tour.state}`);
  const info = element('div', 'tour-text');
  const facts = element('div', 'tour-facts');
  facts.append(element('span', '', formatDistance(tour.distance)));
  if (tour.state !== 'new') {
    const state = element('span', `state state-${tour.state}`);
    state.append(icon(STATE_ICON[tour.state], 15), t[tour.state]);
    facts.append(state);
  }
  info.append(element('div', 'tour-name', tour.name), facts);

  const button = element('button', `trek-btn trek-btn--${tour.state === 'sent' ? 'secondary' : 'primary'}`);
  const image = icon(busy ? 'loading' : BUTTON[tour.state] === 'send' ? 'send' : 'refresh', 17);
  if (busy) image.classList.add('spin');
  button.append(image, busy ? t.sending : t[BUTTON[tour.state]]);
  button.disabled = busy;
  button.addEventListener('click', () => send(tour));

  card.append(preview(tour), info, button);
  return card;
}

/** Where the browser has TREK open. The TREK phone app has an origin of its own, which Hammerhead cannot return to. */
function trekOrigin() {
  return /^https?:\/\/(?!localhost$)/.test(context.hostOrigin || '') ? context.hostOrigin : '';
}

/** The address Hammerhead returns to after the login. */
function redirectUrl() {
  return `${trekOrigin() || 'https://<trek>'}/api/plugins/send-to-karoo/callback`;
}

function copyField(value, t) {
  const row = element('div', 'copy');
  const field = element('input', 'trek-input');
  field.readOnly = true;
  field.value = value;
  field.setAttribute('aria-label', 'Redirect URL');
  const button = element('button', 'trek-btn trek-btn--secondary', t.copy);
  button.addEventListener('click', () => {
    field.select();
    // The frame has no access to navigator.clipboard.
    if (document.execCommand('copy')) trek.notify('success', t.copied);
  });
  row.append(field, button);
  return row;
}

/** The sandbox blocks downloads, so the host opens the file in a tab of its own. */
function logoField(t) {
  const url = new URL('./karoo-app-logo.svg', location.href).href;
  const row = element('div', 'logo');
  const image = element('img');
  image.src = url;
  image.alt = '';
  const button = element('button', 'trek-btn trek-btn--secondary', t.logo);
  button.addEventListener('click', () => trek.openExternal(url));
  row.append(image, button, element('span', '', t.logoHint));
  return row;
}

function adminField(t) {
  const row = element('div', 'actions');
  const open = element('button', 'trek-btn trek-btn--primary', t.admin);
  open.addEventListener('click', () => trek.navigate('/admin?tab=plugins'));
  row.append(open);
  return row;
}

async function checkSetup() {
  check = { result: 'running', detail: '' };
  render();
  try {
    check = await trek.invoke('/check', { method: 'POST', body: { origin: trekOrigin() } });
  } catch {
    check = { result: 'failed', detail: '' };
  }
  render();
}

function checkField(t) {
  const row = element('div', 'actions');
  const button = element('button', 'trek-btn trek-btn--secondary', t.check);
  button.disabled = Boolean(check && check.result === 'running');
  button.addEventListener('click', checkSetup);
  row.append(button);
  if (check) {
    const result = element('p', `check check-${check.result}`, t.checks[check.result]);
    if (check.detail) result.append(element('code', '', check.detail));
    row.append(result);
  }
  return row;
}

function guideLink(t) {
  const link = element('a', '', t.link);
  link.href = GUIDE_URL;
  link.addEventListener('click', (event) => {
    event.preventDefault();
    trek.openExternal(GUIDE_URL);
  });
  return link;
}

function renderSetup(visible) {
  const t = text().setup;
  const setup = byId('setup');
  setup.hidden = !visible;
  if (!visible) return;
  byId('setup-title').textContent = t.title;
  byId('setup-intro').textContent = t.intro;
  byId('setup-note').textContent = t.note;
  byId('setup-steps').replaceChildren(...t.steps.map(([words, extra]) => {
    const item = element('li', '', words);
    if (extra === 'link') item.append(guideLink(t));
    if (extra === 'logo') item.append(logoField(t));
    if (extra === 'admin') item.append(adminField(t));
    if (extra === 'check') item.append(checkField(t));
    if (extra === 'redirect') item.append(copyField(redirectUrl(), t));
    return item;
  }));
}

function statusMessage(t, isAdmin) {
  if (loadFailed) return t.loadFailed;
  if (!data) return t.loading;
  if (!data.configured) return isAdmin ? '' : t.notReady;
  return data.connected && !data.tours.length ? t.empty : '';
}

function render() {
  const t = text();
  const isAdmin = Boolean(context.user && context.user.isAdmin);
  const ready = Boolean(data && data.configured && data.connected);
  document.documentElement.lang = t === TEXT.de ? 'de' : 'en';
  byId('title').textContent = t.title;
  byId('subtitle').textContent = t.subtitle;
  const status = byId('status');
  status.hidden = !data || !data.configured;
  // A login that may not read routes is not enough: deleted ones would go unnoticed.
  const limited = ready && Boolean(look && look.code === 'forbidden');
  status.classList.toggle('on', ready && !limited);
  status.title = limited ? t.limited : ready ? t.connected : t.notConnected;
  status.setAttribute('aria-label', status.title);
  byId('connect-title').textContent = t.connectTitle;
  byId('connect-text').textContent = data && !data.loginUrl ? t.connectBrowser : t.connectText;
  byId('connect-button').textContent = t.connectButton;
  byId('connect-button').hidden = !data || !data.loginUrl;
  const loginError = data && data.loginError;
  byId('connect-error').hidden = !loginError;
  byId('connect-error').replaceChildren(t.loginFailed, element('code', '', loginError));
  byId('settings').title = t.settings;
  byId('settings').setAttribute('aria-label', t.settings);
  byId('connect').hidden = !data || !data.configured || data.connected;
  byId('auto').hidden = !ready || data.autoSync === null || !data.tours.length;
  byId('auto-title').textContent = t.auto;
  byId('auto-hint').textContent = t.autoHint;
  byId('auto-switch').checked = Boolean(data && data.autoSync);
  renderLook(t, ready);
  const message = statusMessage(t, isAdmin);
  byId('message').textContent = message;
  byId('message').hidden = !message;
  byId('tours').replaceChildren(...(ready ? toursByDay(data.tours) : []).flatMap((group) => [
    ...(group.title ? [element('h2', 'day', group.title)] : []),
    ...group.tours.map(tourCard),
  ]));
  // Once everything is set up the guide is only in the way; it returns when the connection is gone.
  renderSetup(isAdmin && Boolean(data) && !ready);
}

/** Says how far the list can be trusted: when Hammerhead was asked, or why it could not be. */
function renderLook(t, ready) {
  const failed = Boolean(look && !look.ok);
  byId('look').hidden = !ready || !look || !data.tours.length;
  if (!look) return;
  byId('look').classList.toggle('failed', failed);
  byId('look-text').replaceChildren(
    failed
      ? look.code === 'forbidden' ? t.lookForbidden : t.lookFailed
      : t.look.replace('{time}', look.time.toLocaleTimeString(context.locale, { hour: '2-digit', minute: '2-digit' })).replace('{n}', look.listed),
    ...(failed && look.detail ? [element('code', '', look.detail)] : []),
  );
  byId('look-button').textContent = t.signInAgain;
  byId('look-button').hidden = !failed || look.code !== 'forbidden' || !data.loginUrl;
}

/** `again` is set for the one reload after /removed, so a look never starts a chain of loads. */
async function load(again = false) {
  const id = ++loadId;
  try {
    const result = await trek.invoke(`/tours?tripId=${encodeURIComponent(context.tripId)}&origin=${encodeURIComponent(trekOrigin())}`);
    if (id !== loadId) return;
    data = result;
    loadFailed = false;
  } catch {
    if (id !== loadId) return;
    loadFailed = !data;
  }
  render();
  if (data && data.connected) {
    // Afterwards, as Hammerhead may take a while; and before auto-sync, which leaves deleted routes alone.
    const answer = await trek.invoke('/removed', { method: 'POST' }).catch(() => ({}));
    if (id !== loadId) return;
    if (answer.look) {
      look = { ...answer.look, time: new Date() };
      if (!again && (look.found || look.code === 'reconnect')) {
        await load(true);
        return;
      }
      render();
    }
  }
  await autoSend();
}

/** Sends what auto-sync has on and the Karoo does not have yet, one tour at a time. */
async function autoSend() {
  if (!data || !data.connected || !data.autoSync || sending.size) return;
  const due = data.tours.find((tour) => !['sent', 'removed'].includes(tour.state) && !tried.has(`${tour.id}:${tour.version}`));
  if (!due) return;
  tried.add(`${due.id}:${due.version}`);
  await send(due);
}

async function setAutoSync(enabled) {
  // Switching it on is a new request, also for tours that failed before.
  if (enabled) tried.clear();
  try {
    await trek.invoke('/auto-sync', { method: 'POST', body: { tripId: Number(context.tripId), enabled } });
  } catch {
    trek.notify('error', text().autoFailed);
  }
  await load();
}

async function send(tour) {
  if (sending.has(tour.id)) return;
  sending.add(tour.id);
  render();
  let result;
  try {
    result = await trek.invoke('/send', { method: 'POST', body: { tripId: Number(context.tripId), placeId: tour.id } });
  } catch {
    result = { ok: false };
  }
  sending.delete(tour.id);
  if (result.ok) {
    trek.notify('success', text().done);
    // The number of routes is out of date now.
    if (look && look.ok) look = null;
  }
  // Auto-sync on the server is sending this very tour; a later look shows the result.
  else if (result.code === 'busy') setTimeout(() => load(), 3000);
  else {
    const reason = text().errors[result.code] || text().errors.unknown;
    trek.notify('error', result.detail ? `${reason} (${result.detail})` : reason);
  }
  await load();
}

for (const slot of document.querySelectorAll('[data-icon]')) {
  slot.append(icon(slot.dataset.icon, slot.classList.contains('badge') ? 26 : 20));
}
let loginTimer = null;
function signIn() {
  trek.openExternal(data.loginUrl);
  // The login runs in another tab, so this one looks for the result for a while.
  const started = Date.now();
  clearInterval(loginTimer);
  loginTimer = setInterval(() => {
    if ((data && data.connected && !(look && !look.ok)) || Date.now() - started > 5 * 60 * 1000) clearInterval(loginTimer);
    else if (!document.hidden) load();
  }, 3000);
}
byId('connect-button').addEventListener('click', signIn);
byId('look-button').addEventListener('click', signIn);
byId('auto-switch').addEventListener('change', (event) => setAutoSync(event.target.checked));
byId('settings').addEventListener('click', () => trek.navigate('/settings?tab=plugins'));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && context) load();
});
trek.onContext((next) => {
  const tripChanged = !context || context.tripId !== next.tripId;
  context = next;
  if (tripChanged) {
    data = null;
    loadFailed = false;
  }
  render();
  if (tripChanged) load();
});
trek.onEvent((event) => {
  if (/^(place|tour|day|assignment)/.test(event)) load();
});
