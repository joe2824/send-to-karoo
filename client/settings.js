'use strict';

const byId = (id) => document.getElementById(id);
let words = TEXT.en.defaults;
let connected = null;

function render() {
  byId('title').textContent = words.title;
  byId('hint').textContent = words.hint;
  byId('account').hidden = connected === null;
  byId('dot').classList.toggle('on', Boolean(connected));
  byId('account-title').textContent = connected ? words.connected : words.notConnected;
  byId('account-hint').textContent = connected ? words.connectedHint : words.notConnectedHint;
  byId('disconnect').textContent = words.disconnect;
  byId('disconnect').hidden = !connected;
}

async function load() {
  let preferences;
  try {
    preferences = await trek.invoke('/preferences');
  } catch {
    trek.notify('error', words.loadFailed);
    return;
  }
  byId('auto').checked = preferences.autoSync;
  byId('auto').disabled = false;
  connected = preferences.connected;
  render();
}

trek.onContext((context) => {
  const german = /^de/i.test(context.locale || '');
  words = (german ? TEXT.de : TEXT.en).defaults;
  document.documentElement.lang = german ? 'de' : 'en';
  render();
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

byId('disconnect').addEventListener('click', async () => {
  try {
    await trek.invoke('/disconnect', { method: 'POST' });
  } catch {
    trek.notify('error', words.failed);
  }
  await load();
});

load();
