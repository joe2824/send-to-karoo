'use strict';

var TEXT = {
  en: {
    loading: 'Loading tours…', empty: 'This trip has no tours yet.', loadFailed: 'The tours could not be loaded.',
    title: 'Tours for your Karoo', subtitle: 'They arrive as native routes with turn-by-turn navigation.',
    connected: 'Connected to Hammerhead', notConnected: 'Not connected to Hammerhead', limited: 'Please sign in to Hammerhead again', day: 'Day {n}', noDay: 'Without a day',
    connectTitle: 'Connect Hammerhead',
    connectText: 'Once is enough: sign in with your SRAM account (formerly Hammerhead account), then send any tour with a tap. The login opens in a new tab; allow reading and writing routes there.',
    connectButton: 'Sign in', connectBrowser: 'Once is enough. Please open TREK in the browser for it, the app cannot do the login.',
    settings: 'Settings', auto: 'Auto-sync for this trip', autoHint: 'New and changed tours go to your Karoo by themselves.',
    look: 'Checked at {time}: you have {n} routes at Hammerhead.',
    lookForbidden: 'The plugin may not read your routes at Hammerhead, so it cannot see which ones you have deleted. Sign in again and allow it to read routes.',
    lookFailed: 'Hammerhead did not say which routes still exist.', signInAgain: 'Sign in again',
    autoFailed: 'Auto-sync could not be changed.',
    defaults: {
      title: 'Auto-sync for new trips',
      hint: 'Applies to every current or upcoming trip you have not set yourself in its Karoo tab. New and changed tours then go to your Karoo when someone opens the trip or the dashboard.',
      failed: 'The setting could not be saved.',
      loadFailed: 'The settings could not be loaded. Please reload the page.',
      connected: 'Connected to Hammerhead', notConnected: 'Not connected to Hammerhead',
      connectedHint: 'Routes you have sent stay at Hammerhead when you disconnect.',
      notConnectedHint: 'Sign in here or from the Karoo tab of any trip.',
      setupBelow: 'Sending to the Karoo is not set up yet. The steps are below.',
      checkBelow: 'Hammerhead does not accept the setup yet. Step 7 below says why.',
      setupLast: 'Sign in above with your own SRAM account. Every other user of this TREK does the same with theirs, here or in the Karoo tab of a trip.',
      disconnect: 'Disconnect'
    },
    loginFailed: 'The last login failed. Hammerhead says:',
    send: 'Send to Karoo', update: 'Update', resend: 'Send again', sending: 'Sending…',
    sent: 'Sent', changed: 'Out of date on the Karoo', removed: 'Deleted at Hammerhead',
    done: 'Sent to Hammerhead. The Karoo picks it up on its next sync.',
    notReady: 'Sending to the Karoo is not set up yet. Please ask the administrator of this TREK.',
    setup: {
      title: 'Setup for administrators',
      intro: 'Needed once for this TREK. Riders need no developer account; they sign in with their normal SRAM account.',
      steps: [
        ['Create a developer account for Hammerhead and switch on its developer settings. It is an account of its own, separate from the one on your Karoo. ', 'link'],
        ['Open the API settings in the Hammerhead dashboard and accept the API licence. ', 'api'],
        ['Enter an app name, a short description and a logo as an SVG file there. All three are up to you; this logo is ready to use:', 'logo'],
        ['Enter this redirect URL as well, exactly as it is. The webhook URLs and the Connect Url stay empty:', 'redirect'],
        ['Copy the Client ID and the Client Secret from the same page. The webhook secret is a different one.'],
        ['In TREK, open the plugin page, then Karoo → ⋯ → Instance settings. Paste both and save.', 'admin'],
        ['Come back here: the plugin asks Hammerhead by itself whether it accepts them, and says so here. To ask again:', 'check'],
        ['Sign in on this page with your own SRAM account. Every other user of this TREK does the same with theirs.']
      ],
      link: 'Open the Hammerhead guide', api: 'Open the API settings', admin: 'Open plugin page', check: 'Check credentials',
      checks: {
        running: 'Asking Hammerhead…',
        accepted: 'Hammerhead accepts the Client ID and the Client Secret.',
        same: 'Hammerhead answers just as it does to a wrong secret. Copy the Client ID and the Client Secret again and save them.',
        address: 'Hammerhead does not know this Client ID together with the redirect URL above. Enter the URL at Hammerhead exactly as it is, without a slash at the end, and copy the Client ID again.',
        missing: 'The Client ID or the Client Secret is missing.',
        unreachable: 'Your TREK server cannot reach Hammerhead.',
        failed: 'The check failed. Please try again.'
      },
      redirectUnknown: 'The TREK app does not know the address. Open TREK in a browser to see and copy it.',
      logo: 'Open logo', logoHint: 'Opens in a new tab. Save it there with Ctrl+S or ⌘S.', copy: 'Copy', copied: 'Copied.',
      note: 'Hammerhead only returns to this address, so open TREK under it when you connect. If your TREK has a second address, enter its redirect URL at Hammerhead as well. Keep the Client Secret to yourself: the licence does not allow sharing it, so every TREK needs its own.'
    },
    errors: {
      reconnect: 'Please connect Hammerhead again.',
      forbidden: 'Hammerhead refused access. Connect again and allow access to routes.',
      rate_limited: 'Too many requests to Hammerhead. Please try again later.',
      unavailable: 'Hammerhead cannot be reached right now.',
      rejected: 'Hammerhead did not accept this route.',
      busy: 'This tour is already being sent.',
      unknown: 'Sending failed.'
    }
  },
  de: {
    loading: 'Touren werden geladen…', empty: 'Diese Reise hat noch keine Touren.', loadFailed: 'Die Touren konnten nicht geladen werden.',
    title: 'Touren für deinen Karoo', subtitle: 'Sie kommen als native Routen mit Turn-by-Turn an.',
    connected: 'Mit Hammerhead verbunden', notConnected: 'Nicht mit Hammerhead verbunden', limited: 'Bitte neu bei Hammerhead anmelden', day: 'Tag {n}', noDay: 'Ohne Tag',
    connectTitle: 'Hammerhead verbinden',
    connectText: 'Einmal reicht: Melde dich mit deinem SRAM-Account (früher Hammerhead-Account) an, dann sendest du jede Tour mit einem Tipp. Die Anmeldung öffnet sich in einem neuen Tab; erlaube dort das Lesen und Schreiben von Routen.',
    connectButton: 'Anmelden', connectBrowser: 'Einmal reicht. Öffne TREK dafür bitte im Browser, in der App geht die Anmeldung nicht.',
    settings: 'Einstellungen', auto: 'Auto-Sync für diese Reise', autoHint: 'Neue und geänderte Touren gehen von selbst an deinen Karoo.',
    look: 'Um {time} geprüft: Bei Hammerhead hast du {n} Routen.',
    lookForbidden: 'Das Plugin darf deine Routen bei Hammerhead nicht lesen und erkennt deshalb nicht, welche du gelöscht hast. Melde dich neu an und erlaube das Lesen von Routen.',
    lookFailed: 'Hammerhead hat nicht gesagt, welche Routen es noch gibt.', signInAgain: 'Neu anmelden',
    autoFailed: 'Auto-Sync konnte nicht geändert werden.',
    defaults: {
      title: 'Auto-Sync für neue Reisen',
      hint: 'Gilt für alle laufenden und kommenden Reisen, die du im Karoo-Tab nicht selbst eingestellt hast. Neue und geänderte Touren gehen dann an deinen Karoo, sobald jemand die Reise oder das Dashboard öffnet.',
      failed: 'Die Einstellung konnte nicht gespeichert werden.',
      loadFailed: 'Die Einstellungen konnten nicht geladen werden. Bitte lade die Seite neu.',
      connected: 'Mit Hammerhead verbunden', notConnected: 'Nicht mit Hammerhead verbunden',
      connectedHint: 'Gesendete Routen bleiben bei Hammerhead, wenn du trennst.',
      notConnectedHint: 'Melde dich hier oder im Karoo-Tab einer Reise an.',
      setupBelow: 'Das Senden an den Karoo ist noch nicht eingerichtet. Die Schritte stehen unten.',
      checkBelow: 'Hammerhead nimmt die Einrichtung noch nicht an. Schritt 7 unten sagt, warum.',
      setupLast: 'Melde dich oben mit deinem eigenen SRAM-Account an. Alle anderen Nutzer dieses TREK machen dasselbe mit ihrem, hier oder im Karoo-Tab einer Reise.',
      disconnect: 'Trennen'
    },
    loginFailed: 'Die letzte Anmeldung ist fehlgeschlagen. Hammerhead sagt:',
    send: 'An Karoo senden', update: 'Aktualisieren', resend: 'Erneut senden', sending: 'Wird gesendet…',
    sent: 'Gesendet', changed: 'Auf dem Karoo nicht mehr aktuell', removed: 'Bei Hammerhead gelöscht',
    done: 'An Hammerhead gesendet. Der Karoo holt die Route beim nächsten Sync.',
    notReady: 'Das Senden an den Karoo ist noch nicht eingerichtet. Bitte wende dich an den Admin dieses TREK.',
    setup: {
      title: 'Einrichtung für Admins',
      intro: 'Einmal pro TREK nötig. Die Nutzer brauchen keinen Developer-Account, sie melden sich mit ihrem normalen SRAM-Account an.',
      steps: [
        ['Leg bei Hammerhead einen Developer-Account an und schalte dort die Entwickler-Einstellungen frei. Das ist ein eigener Account, getrennt von dem auf deinem Karoo. ', 'link'],
        ['Öffne im Hammerhead-Dashboard die API-Einstellungen und stimme der API-Lizenz zu. ', 'api'],
        ['Trag dort App-Name, kurze Beschreibung und ein Logo als SVG-Datei ein. Alle drei kannst du frei wählen, dieses Logo passt schon:', 'logo'],
        ['Trag unter „URLs weiterleiten“ genau diese Adresse ein. Webhook-URLs und Connect Url bleiben leer:', 'redirect'],
        ['Kopier dort Client Id und Kundengeheimnis, das ist das Client Secret. Das Webhook-Geheimnis weiter unten ist ein anderes.'],
        ['Öffne in TREK die Plugin-Seite und dort Karoo → ⋯ → Instanz-Einstellungen. Füg beides ein und speichere.', 'admin'],
        ['Komm hierher zurück: Das Plugin fragt Hammerhead von selbst, ob es beide annimmt, und zeigt es hier an. Noch einmal fragen:', 'check'],
        ['Melde dich auf dieser Seite mit deinem eigenen SRAM-Account an. Alle anderen Nutzer dieses TREK machen dasselbe mit ihrem.']
      ],
      link: 'Anleitung von Hammerhead öffnen', api: 'API-Einstellungen öffnen', admin: 'Plugin-Seite öffnen', check: 'Zugangsdaten prüfen',
      checks: {
        running: 'Hammerhead wird gefragt…',
        accepted: 'Hammerhead nimmt Client ID und Client Secret an.',
        same: 'Hammerhead antwortet genauso wie bei einem falschen Secret. Kopier Client ID und Client Secret noch einmal und speichere sie.',
        address: 'Hammerhead kennt diese Client ID nicht zusammen mit der Redirect-URL oben. Trag die URL bei Hammerhead genau so ein, ohne Schrägstrich am Ende, und kopier die Client ID noch einmal.',
        missing: 'Client ID oder Client Secret fehlt.',
        unreachable: 'Dein TREK-Server erreicht Hammerhead nicht.',
        failed: 'Die Prüfung ist fehlgeschlagen. Bitte versuch es noch einmal.'
      },
      redirectUnknown: 'Die TREK-App kennt die Adresse nicht. Öffne TREK im Browser, um sie zu sehen und zu kopieren.',
      logo: 'Logo öffnen', logoHint: 'Öffnet sich in einem neuen Tab. Dort mit Strg+S oder ⌘S speichern.', copy: 'Kopieren', copied: 'Kopiert.',
      note: 'Hammerhead leitet nur an diese Adresse zurück. Öffne TREK deshalb zum Verbinden genau darunter. Hat dein TREK eine zweite Adresse, trag deren Redirect-URL bei Hammerhead zusätzlich ein. Gib das Client Secret nicht weiter: Die Lizenz erlaubt das nicht, deshalb braucht jedes TREK ein eigenes.'
    },
    errors: {
      reconnect: 'Bitte verbinde Hammerhead neu.',
      forbidden: 'Hammerhead verweigert den Zugriff. Verbinde neu und erlaube den Zugriff auf Routen.',
      rate_limited: 'Zu viele Anfragen an Hammerhead. Bitte versuch es später noch einmal.',
      unavailable: 'Hammerhead ist gerade nicht erreichbar.',
      rejected: 'Hammerhead hat diese Route nicht angenommen.',
      busy: 'Diese Tour wird gerade schon gesendet.',
      unknown: 'Senden fehlgeschlagen.'
    }
  }
};
