'use strict';

const byId = (id) => document.getElementById(id);
let texts = TEXT.en;
let words = texts.defaults;
let context = null;
let connected = null;
// Whether the administrator entered the Hammerhead client; null until the answer is there.
let configured = null;
// Where the rider signs in, or null in the TREK app, which Hammerhead cannot return to.
let loginUrl = null;
let loginError = null;
let loginTimer = null;

function render() {
  byId('title').textContent = words.title;
  byId('hint').textContent = words.hint;
  byId('account').hidden = connected === null;
  byId('dot').classList.toggle('on', Boolean(connected));
  byId('account-title').textContent = connected ? words.connected : words.notConnected;
  const isAdmin = Boolean(context && context.user && context.user.isAdmin);
  // An administrator sees at once whether Hammerhead accepts what was saved, without pressing anything.
  if (isAdmin && configured && connected === false) autoCheck(context, render);
  const broken = isAdmin && configured && !connected && checkFailed();
  const signIn = configured ? (loginUrl ? texts.connectText : texts.connectBrowser) : words.notConnectedHint;
  const hint = configured === false ? (isAdmin ? words.setupBelow : texts.notReady) : broken ? words.checkBelow : signIn;
  byId('account-hint').textContent = connected ? words.connectedHint : hint;
  if (!connected && loginError) byId('account-hint').append(` ${texts.loginFailed}`, element('code', '', loginError));
  byId('connect').textContent = texts.connectButton;
  // No sign-in while Hammerhead refuses the setup: it would only fail there.
  byId('connect').hidden = Boolean(connected) || !loginUrl || broken;
  byId('disconnect').textContent = words.disconnect;
  byId('disconnect').hidden = !connected;
  // An administrator who looks here first finds the same guide as in the Karoo tab.
  // It leaves once the credentials are saved and Hammerhead accepts them.
  renderSetup(isAdmin && (configured === false || broken), context, texts.setup, refresh, words.setupLast);
}

/** After a check, and when the page comes back into view: the credentials may have been saved meanwhile. */
function refresh() {
  render();
  if (configured === false && !(check && check.result === 'running')) load();
}

async function load() {
  let preferences;
  try {
    preferences = await trek.invoke(`/preferences?origin=${encodeURIComponent(trekOrigin(context))}`);
  } catch {
    trek.notify('error', words.loadFailed);
    return;
  }
  byId('auto').checked = preferences.autoSync;
  byId('auto').disabled = false;
  connected = preferences.connected;
  configured = preferences.configured;
  loginUrl = preferences.loginUrl;
  loginError = preferences.loginError;
  render();
}

trek.onContext((next) => {
  // The first context starts the page: it says where TREK is open, which the server wants to know.
  const first = !context;
  context = next;
  const german = /^de/i.test(context.locale || '');
  texts = german ? TEXT.de : TEXT.en;
  words = texts.defaults;
  document.documentElement.lang = german ? 'de' : 'en';
  render();
  if (first) load();
});

byId('auto').addEventListener('change', async () => {
  const { checked } = byId('auto');
  try {
    await trek.invoke('/preferences', { method: 'POST', body: { autoSync: checked } });
  } catch {
    byId('auto').checked = !checked;
    trek.notify('error', words.failed);
  }
});

byId('connect').addEventListener('click', () => {
  trek.openExternal(loginUrl);
  // The login runs in another tab, so this page looks for the result for a while.
  const started = Date.now();
  clearInterval(loginTimer);
  loginTimer = setInterval(() => {
    if (connected || Date.now() - started > 5 * 60 * 1000) clearInterval(loginTimer);
    else if (!document.hidden) load();
  }, 3000);
});

byId('disconnect').addEventListener('click', async () => {
  try {
    await trek.invoke('/disconnect', { method: 'POST' });
  } catch {
    trek.notify('error', words.failed);
  }
  await load();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden || !context) return;
  forgetFailedCheck();
  load();
});
