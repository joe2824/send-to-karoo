# Karoo

Adds a **Karoo** tab to every trip in [TREK](https://github.com/liketrek/TREK). One tap sends a tour to your Hammerhead Dashboard, and your Karoo picks it up as a native route with turn-by-turn navigation.

[Deutsche Anleitung](#einrichtung-auf-deutsch)

![Tours from the Karoo tab in TREK go through Hammerhead to the Karoo, with one tap or by auto-sync](./docs/screenshot.png)

## What it does

- Lists every tour of the trip that has a line, sorted by day: planned tours and imported GPX, KML or KMZ tracks.
- Sends the whole line with its elevation through the official Hammerhead API.
- Remembers what it sent. When a tour changes in TREK, the tab says **Out of date on the Karoo**, and **Update** replaces the old route, so you never have it twice.
- Notices when you delete a route at Hammerhead. The tour then says **Deleted at Hammerhead**, and auto-sync leaves it alone until you send it or switch auto-sync on again.
- **Auto-sync** sends new and changed tours by itself. Switch it on for a trip in its Karoo tab, and choose your default for new trips under **Settings > Plugins** (the gear in the tab takes you there).
- Every TREK user signs in with their own SRAM account, which used to be called the Hammerhead account, and sees only their own status.
- English and German, light and dark, desktop and phone.

Good to know:

- Auto-sync runs when a member of the trip opens the trip, the dashboard or the Karoo tab, not at the moment a tour is saved: TREK does not let a plugin read trips in the background. It leaves trips that are over or archived alone.
- Hammerhead currently refuses to update a route in place. The plugin then deletes the old route and creates it again, so better not change a tour while you are riding it.
- Named stops are not sent as points of interest, and a tour over several days is sent as one route.
- Hammerhead tells the credentials apart only for the redirect URL that is entered there. Open TREK under that very address, without a slash at the end; a second address, such as one in your home network, needs a redirect URL of its own at Hammerhead.
- A new Client Secret signs every user out: they press **Sign in** once more.
- Deleting a tour in TREK, or disconnecting under **Settings > Plugins**, leaves its route at Hammerhead.

## Screenshots

![The Karoo tab: one tour is up to date, one is out of date, one was not sent yet](./docs/tab.png)

| Dark theme | Setup guide for administrators |
|---|---|
| ![The Karoo tab in the dark theme](./docs/dark.png) | ![The setup guide inside the Karoo tab](./docs/setup.png) |

## Permissions

| Permission | Why |
|---|---|
| `db:read:trips` | Reads the name, the days and the line of the trip's tours. |
| `http:outbound:api.hammerhead.io` | Signs each user in, uploads the routes and looks which of them still exist. No other host is contacted. |
| `db:own` | Remembers which tour belongs to which Hammerhead route, each user's auto-sync choices and their Hammerhead login, encrypted. |
| `hook:trip-warning-provider` | Starts auto-sync when a trip is opened. The plugin shows no warnings. |
| `hook:trip-card-provider` | Starts auto-sync when the dashboard is opened. The plugin adds nothing to the trip cards. |
| `hook:user-data` | Deletes or exports these records together with a TREK account. |

## Setup

Needs TREK 5 with the Tours add-on.

1. Install the plugin under **Admin > Plugins** and switch it on.
2. Open **Settings > Plugins** or the **Karoo** tab of any trip as an administrator. Both show the same guide: it walks you through the Hammerhead developer account, with the redirect URL to copy, a ready-made logo for the app and a check of your credentials.
3. Enter the Client ID and Client Secret under **Admin > Plugins > Karoo > ⋯ > Instance settings** and save. Back in the guide, the plugin asks Hammerhead by itself whether it accepts them and says what to fix if not; **Check credentials** in the instance settings does the same.
4. Every user presses **Sign in** once in the **Karoo** tab, in a browser. The TREK app cannot do the login.

The redirect URL is `https://<your-trek>/api/plugins/send-to-karoo/callback`.

The Hammerhead API licence does not allow sharing a client secret, so every TREK needs its own developer account. Riders do not need one. See [Hammerhead's guide to the developer account](https://support.hammerhead.io/hc/en-us/articles/43558376710683-Creating-a-Developer-Account).

If a login or an upload fails, the tab shows Hammerhead's answer. Administrators also find it under **Admin > Plugins > Karoo > ⋯ > View error log**.

### Einrichtung auf Deutsch

Braucht TREK 5 mit dem Touren-Add-on.

1. Das Plugin unter **Admin > Plugins** installieren und einschalten.
2. Als Admin **Einstellungen > Plugins** oder den Tab **Karoo** einer Reise öffnen. Beide zeigen dieselbe Anleitung: Sie führt dich durch den Developer-Account bei Hammerhead, mit Redirect-URL zum Kopieren, fertigem Logo für die App und einer Prüfung deiner Zugangsdaten.
3. Client ID und Client Secret unter **Admin > Plugins > Karoo > ⋯ > Instanz-Einstellungen** eintragen und speichern. Zurück in der Anleitung fragt das Plugin Hammerhead von selbst, ob es beide annimmt, und sagt sonst, was zu ändern ist; **Check credentials** in den Instanz-Einstellungen macht dasselbe.
4. Jeder Nutzer klickt einmal im Tab **Karoo** oder unter **Einstellungen > Plugins** auf **Anmelden**, und zwar im Browser. In der TREK-App geht die Anmeldung nicht.

Das Client Secret darf laut Hammerhead-Lizenz nicht geteilt werden, deshalb braucht jedes TREK einen eigenen Developer-Account. Die Nutzer brauchen keinen.

## Development

```bash
npm install
npm test          # runs against a local stand-in for the Hammerhead API
npm run check     # the checks of the TREK plugin registry
npm run pack      # writes plugin.zip, to upload under Admin > Plugins
```

## License

[MIT](./LICENSE). This is a community plugin. It is not made or endorsed by Hammerhead, SRAM or TREK, whose names belong to their owners.
