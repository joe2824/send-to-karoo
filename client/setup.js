'use strict';

// The setup guide for administrators. It is shown in the Karoo tab and under Settings > Plugins,
// so that an administrator finds it wherever they look first. The page provides #setup with
// #setup-title, #setup-intro, #setup-steps and #setup-note, and the colours --route, --outdated and --line.

const GUIDE_URL = 'https://support.hammerhead.io/hc/en-us/articles/43558376710683-Creating-a-Developer-Account';
const API_SETTINGS_URL = 'https://dashboard.hammerhead.io/settings#api_settings';
// The last answer of the credentials check: { result, detail }.
let check = null;

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

document.head.append(element('style', '', `
  #setup ol { margin: 20px 0; padding: 0; list-style: none; counter-reset: step; }
  #setup li { position: relative; padding: 4px 0 20px 46px; font-size: 15px; line-height: 1.5; counter-increment: step; }
  #setup li::before { content: counter(step); position: absolute; left: 0; top: 0; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 50%; font-size: 14px; font-weight: 700; color: var(--route); background: color-mix(in srgb, var(--route) 13%, transparent); }
  #setup li:not(:last-child)::after { content: ''; position: absolute; left: 14.5px; top: 36px; bottom: 6px; width: 1px; background: var(--line); }
  #setup li:last-child { padding-bottom: 4px; }
  #setup a { color: var(--route); font-weight: 600; text-underline-offset: 3px; }
  .copy { display: flex; gap: 8px; margin-top: 10px; }
  .copy input { flex: 1; min-width: 0; text-overflow: ellipsis; }
  .copy button { flex: none; }
  .logo { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-top: 10px; }
  .logo img { width: 56px; height: 56px; }
  .logo span { flex: 1 1 200px; font-size: 13px; color: var(--text-muted); }
  .actions { margin-top: 10px; }
  .check { margin-top: 10px; font-size: 14px; }
  .check-accepted { color: var(--route); }
  .check-same, .check-address, .check-missing, .check-unreachable, .check-failed { color: var(--outdated); }
  .check code { display: block; margin-top: 4px; font-size: 13px; color: var(--text-muted); overflow-wrap: anywhere; user-select: text; }
  .hint { padding: 12px 14px; border-radius: 12px; background: color-mix(in srgb, var(--route) 8%, transparent); }
  @media (max-width: 600px) { .copy { flex-direction: column; } }
`));

/** Where the browser has TREK open. The TREK phone app has an origin of its own, which Hammerhead cannot return to. */
function trekOrigin(context) {
  return /^https?:\/\/(?!localhost$)/.test((context && context.hostOrigin) || '') ? context.hostOrigin : '';
}

/** The address Hammerhead returns to after the login. */
function redirectUrl(context) {
  return `${trekOrigin(context) || 'https://<trek>'}/api/plugins/send-to-karoo/callback`;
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

async function checkSetup(context, redraw) {
  check = { result: 'running', detail: '' };
  redraw();
  try {
    const answer = await trek.invoke('/check', { method: 'POST', body: { origin: trekOrigin(context) } });
    // An answer without a result is a refusal, such as the one for a user who is no administrator.
    check = answer && answer.result ? answer : { result: 'failed', detail: '' };
  } catch {
    check = { result: 'failed', detail: '' };
  }
  redraw();
}

/** Whether the last check found something to fix. */
function checkFailed() {
  return Boolean(check && check.result !== 'accepted' && check.result !== 'running');
}

/** Asks once by itself, so that an administrator who saved the credentials sees at once whether they work. */
function autoCheck(context, redraw) {
  if (check === null) checkSetup(context, redraw);
}

/** Forgets a failed check: the administrator may have fixed its cause in another tab. */
function forgetFailedCheck() {
  if (checkFailed()) check = null;
}

function checkField(t, context, redraw) {
  const row = element('div', 'actions');
  const button = element('button', 'trek-btn trek-btn--secondary', t.check);
  button.disabled = Boolean(check && check.result === 'running');
  button.addEventListener('click', () => checkSetup(context, redraw));
  row.append(button);
  if (check) {
    const result = element('p', `check check-${check.result}`, t.checks[check.result]);
    if (check.detail) result.append(element('code', '', check.detail));
    row.append(result);
  }
  return row;
}

/** A link the host opens in a tab of its own: the frame may not navigate. */
function externalLink(words, url) {
  const link = element('a', '', words);
  link.href = url;
  link.addEventListener('click', (event) => {
    event.preventDefault();
    trek.openExternal(url);
  });
  return link;
}

/**
 * Shows or hides the guide. `t` is the `setup` part of the texts, `redraw` renders the page again
 * after a check, and `lastStep` replaces the last step where the rider cannot sign in on the page itself.
 */
function renderSetup(visible, context, t, redraw, lastStep) {
  const setup = document.getElementById('setup');
  setup.hidden = !visible;
  if (!visible) return;
  document.getElementById('setup-title').textContent = t.title;
  document.getElementById('setup-intro').textContent = t.intro;
  document.getElementById('setup-note').textContent = t.note;
  const steps = lastStep ? [...t.steps.slice(0, -1), [lastStep]] : t.steps;
  document.getElementById('setup-steps').replaceChildren(...steps.map(([words, extra]) => {
    const item = element('li', '', words);
    if (extra === 'link') item.append(externalLink(t.link, GUIDE_URL));
    if (extra === 'api') item.append(externalLink(t.api, API_SETTINGS_URL));
    if (extra === 'logo') item.append(logoField(t));
    if (extra === 'admin') item.append(adminField(t));
    if (extra === 'check') item.append(checkField(t, context, redraw));
    // In the TREK app the address is not known, and a placeholder must not end up at Hammerhead.
    if (extra === 'redirect') item.append(trekOrigin(context) ? copyField(redirectUrl(context), t) : element('p', 'check check-missing', t.redirectUnknown));
    return item;
  }));
}
