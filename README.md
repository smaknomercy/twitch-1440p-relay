<div align="center">

<img src="extension/icons/icon128.png" width="96" alt="">

# Twitch 1440p Relay

**Watch Twitch in 1440p from regions where it's capped at 1080p — no VPN.**

[![test](https://github.com/smaknomercy/twitch-1440p-relay/actions/workflows/test.yml/badge.svg)](https://github.com/smaknomercy/twitch-1440p-relay/actions/workflows/test.yml)
[![release](https://img.shields.io/github/v/release/smaknomercy/twitch-1440p-relay?color=9147ff)](https://github.com/smaknomercy/twitch-1440p-relay/releases)
[![license](https://img.shields.io/github/license/smaknomercy/twitch-1440p-relay?color=9147ff)](LICENSE)
[![made in Ukraine](https://img.shields.io/badge/made_in-Ukraine-ffd700?labelColor=0057b7)](https://github.com/smaknomercy/twitch-1440p-relay)
[![Stand With Ukraine](https://raw.githubusercontent.com/vshymanskyy/StandWithUkraine/main/badges/StandWithUkraine.svg)](https://github.com/vshymanskyy/StandWithUkraine/blob/main/docs/README.md)

</div>

<table>
  <tr>
    <th>Without the extension</th>
    <th>With the extension</th>
  </tr>
  <tr>
    <td><img src="docs/images/quality-before.png" width="360" alt="Twitch quality menu: 1440p greyed out with a location restriction notice"></td>
    <td valign="top"><img src="docs/images/quality-after.png" width="360" alt="Twitch quality menu: 1440p60 selected"></td>
  </tr>
</table>

A small extension for Chrome and Firefox plus a Cloudflare Worker **you deploy yourself**. Only the master playlist (a few KB) goes through the Worker; the video streams directly from Twitch, so there's no extra latency and no bandwidth cost.

> Based on [ddaccu/twitch-2k-unlocker](https://github.com/ddaccu/twitch-2k-unlocker). The original stopped working once Twitch moved playlist requests into the player's Web Worker; this version is reworked to handle that and fixes a security issue in the relay.

## How it works

Twitch decides the maximum quality when it issues the **playback access token**. The token records your IP, and for some regions it caps the stream at `FULL_HD` with reason `AUTHZ_GEO`. Twitch also grants 1440p only to **logged-in** viewers (`AUTHZ_NOT_LOGGED_IN`).

So the relay asks Twitch for the token on your behalf, from a place where Twitch doesn't cap quality (the US, by default):

```mermaid
sequenceDiagram
    participant P as Twitch player<br/>(your browser)
    participant R as Your relay<br/>(Cloudflare, US)
    participant T as Twitch
    P->>R: master playlist request
    R->>T: playback token (as you, from a US IP)
    T-->>R: token: QUAD_HD
    R->>T: master playlist with the new token
    T-->>R: playlist incl. 1440p
    R-->>P: playlist incl. 1440p
    P->>T: video segments (direct, not proxied)
```

- `extension/hook.js` runs in the page and wraps `window.Worker`, injecting a `fetch` patch into the player's worker. Only usher `.m3u8` requests are redirected to your relay. It also measures what is playing (resolution, frame rate, bitrate, dropped frames).
- `extension/bridge.js` passes the relay settings to the page and reports back to the popup and the toolbar badge.
- `extension/setup.html` deploys the relay to your Cloudflare account through the Cloudflare API, with the US placement.
- `scripts/build.mjs` makes the Chrome and Firefox packages from the same `extension/` folder.
- `relay/worker.js` requests a fresh token from Twitch GQL, swaps it into the usher URL and returns the playlist.
- The setup page and Wrangler pin the relay near `aws:us-east-1`, where Twitch doesn't cap quality. Without a placement, Cloudflare runs it in the data center closest to you. That also works if Twitch doesn't cap 1440p in that data center's country, which is often the case; the **Region** link in the popup tells you.

<details>
<summary>Proof: player stats with the extension on</summary>
<br>
<img src="docs/images/video-stats.png" width="480" alt="Twitch video stats: 2560x1440, 60 FPS, HEVC (hev1) codec">
</details>

> 1440p only appears if the **streamer** broadcasts in 1440p (Enhanced Broadcasting). Twitch uses HEVC for it, so your browser needs HEVC hardware decoding: Chrome or Firefox on a recent computer with hardware acceleration enabled, or Firefox on a phone that decodes HEVC. The popup tells you if yours can't play it.

## What this involves — read this

- **The relay receives your Twitch session token.** Twitch gives 1440p only to signed-in viewers, so the relay asks for the stream as you. It forwards the token to `gql.twitch.tv` only and never logs or stores it. **Only use a relay you deployed yourself.** Never enter someone else's relay address in the extension.
- **Setup uses a Cloudflare API token once**, with a single permission (Workers Scripts: Edit), to upload the relay. The extension keeps it in memory for that one step and doesn't store it. Give it a short expiry and delete it afterwards.
- **Your Twitch account asks for streams from the relay's address** (in the US by default) while you watch from elsewhere. It works today, but Twitch may treat it as unusual activity, and it may go against Twitch's Terms of Service. Use at your own risk.
- The relay needs its key (`RELAY_KEY`) on every request; without it, it answers `403`, so nobody else can use your Worker. The extension sends the key in the request body, so it doesn't end up in Cloudflare's request logs.
- The relay only fetches `https://usher.ttvnw.net` playlists (checked by parsed hostname) and asks Twitch for playback tokens. For the check in the popup and on the setup page it also asks `ipinfo.io` where it runs itself; nothing about you is sent there.

## Setup

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account, Chrome (or Edge, Brave, Opera) or Firefox 140+ (142+ on Android), and to be signed in to Twitch in that browser.

### 1. Install the extension

**Chrome, Edge, Brave, Opera**

1. Download `twitch-1440p-relay-chrome-*.zip` from [Releases](https://github.com/smaknomercy/twitch-1440p-relay/releases) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the unzipped folder.

**Firefox**

Open `twitch-1440p-relay-firefox-*.xpi` from [Releases](https://github.com/smaknomercy/twitch-1440p-relay/releases) in Firefox and confirm. The file is signed by Mozilla. Firefox lists the data the extension sends out: your Twitch session token and the channel you watch, which go to your own relay.

**Firefox for Android**

<img src="docs/images/android.png" width="300" align="right" alt="Quality menu of the Twitch mobile site with 1440p60 selected">

1. Download the same `twitch-1440p-relay-firefox-*.xpi` to the phone.
2. In Firefox, open **Settings** → **About Firefox** and tap the logo five times. This unlocks a hidden setting.
3. Go back to **Settings**, tap **Install extension from file** and pick the XPI.

Watch on the mobile site, `m.twitch.tv`: tap the video → ⚙️ → **1440p60**. It needs relay 4.1.0 or newer.

<br clear="right">

The setup page opens by itself. **Already have a relay**, for example from another browser? Choose **I already have a relay** and enter its address and key: they are in the popup there, under ⚙️. One relay works for all your devices. Don't deploy it again on the second one: that makes a new key, and the first device stops working until you enter the new key there.

### 2. Deploy the relay from the setup page

<img src="docs/images/setup.png" width="420" align="right" alt="Setup page: create a Cloudflare token, paste it, deploy the relay">

1. Click **Set up with Cloudflare**, then **Create token in Cloudflare**. Cloudflare opens with the one permission the relay needs already selected. If you have more than one Cloudflare account, pick the relay's account instead of *All accounts*. Set the expiry to 7 days, create the token and copy it.
2. Paste it and click **Deploy relay**. The browser asks to let the extension reach `api.cloudflare.com` and `workers.dev`: allow it.
3. The page uploads the relay, makes a key, pins the relay to the US and checks that Twitch doesn't cap quality there.

When the signal chain is green, open a stream that broadcasts in 1440p. Delete the Cloudflare token afterwards.

<br clear="right">

### Or deploy the relay with Wrangler

If you'd rather not give the extension a Cloudflare token (needs [Node.js](https://nodejs.org) 20+):

```bash
git clone https://github.com/smaknomercy/twitch-1440p-relay.git
cd twitch-1440p-relay/relay

npx wrangler login
npx wrangler deploy                 # prints https://twitch-relay.<you>.workers.dev
openssl rand -hex 16                # copy the output
npx wrangler secret put RELAY_KEY   # paste it
```

Then choose **I already have a relay** on the setup page and enter the address and key.

### Or deploy the relay from the Cloudflare dashboard

No tools and no API token. This way the relay has no US placement: it runs in the Cloudflare data center closest to you, which works if Twitch doesn't cap 1440p in that country.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages** → **Create** → **Worker**, start from **Hello World**, name it `twitch-relay` and deploy it.
2. Open **Edit code**, replace everything with the contents of [`relay/worker.js`](relay/worker.js) and click **Deploy**.
3. In the Worker's **Settings** → **Variables and Secrets**, add a variable of type **Secret** named `RELAY_KEY` with a random value of at least 16 characters (for example, the output of `openssl rand -hex 16`), and deploy.
4. Copy the Worker's `https://twitch-relay.<you>.workers.dev` address, choose **I already have a relay** on the setup page and enter the address and key.

The setup page then checks the relay. If its **Region** link is red, Twitch caps quality where the relay runs: deploy it from the setup page or with Wrangler instead, so it runs in the US. To update a dashboard relay later, paste the new `relay/worker.js` the same way.

## Using it

<img src="docs/images/popup.png" width="300" align="right" alt="Popup: 1440p60 playing, HEVC, 9.0 Mbps, a small drawing of the 1080p frame inside the 1440p one, and the signal chain all green">

The popup shows what is playing on the current tab and, when 1440p is missing, why:

- the quality that is actually playing, with codec, bitrate and dropped frames. Firefox can't measure the bitrate, so there it's the one the stream declares, marked `~`;
- the **signal chain**: Relay → Key → Region → Login → HEVC, with the broken link marked. **Region** is green when Twitch doesn't cap quality where the relay runs;
- the fix, when there is one: turn on hardware acceleration, sign in to Twitch, update or redeploy the relay, or pick 1440p in the player's menu.

The toolbar badge shows the best quality the current stream offers: green (**2K**, **1080**, …; Firefox shows **HD** for 1080p) when Twitch doesn't limit you, yellow with the reason in the tooltip when it does, and **ERR** when the relay failed and the stream plays without it.

<img src="docs/images/badge.png" width="180" alt="Toolbar with a green 2K badge on the extension icon">

<br clear="right">

### Updating

The extension doesn't update itself. Settings and the relay stay as they are.

- **Chrome:** unzip the new ZIP from Releases over the old folder (or `git pull`) and press ↻ on the extension in `chrome://extensions`.
- **Firefox:** open the new XPI, or on Android install it from file again.
- **Relay:** when the extension needs a newer one, the popup offers **Update**. Paste a Cloudflare token and the relay is replaced in place, with the same address and key. With Wrangler: `git pull`, then `cd relay && npx wrangler deploy`.

## Troubleshooting

Open the popup on the stream first: it names the problem in most cases. If it doesn't, open DevTools on the stream page (`Cmd+Option+J` / `Ctrl+Shift+J`) and filter the console by `Twitch 2K`:

| Console | Meaning |
|---|---|
| `Usher playlist via relay. Max resolution: QUAD_HD … logged in: yes` | Working. If there's still no 1440p, the streamer isn't broadcasting in 1440p. |
| `Relay returned 502 …` | Twitch rejected the token request. The message after it says why. |
| No `Twitch 2K` lines at all | The extension is off, or the page wasn't reloaded after turning it on. |

You can also open `https://twitch-relay.<you>.workers.dev/?key=<YOUR_KEY>&channel=<channel>` (or `&vod=<id>`) in a tab. This check is anonymous, so it shows `AUTHZ_NOT_LOGGED_IN` for 1440p, which is expected.

Still stuck? [Open an issue](https://github.com/smaknomercy/twitch-1440p-relay/issues/new) with a screenshot of the popup on the stream.

## Permissions

- `storage`: relay address, key and on/off state.
- `cookies`: read Twitch's `auth-token` cookie, to show whether you're signed in and to ask the relay for a 1440p token.
- `https://www.twitch.tv/*`, `https://m.twitch.tv/*`: run on Twitch pages.
- `scripting`: reconnect to Twitch tabs that stayed open while the extension was turned off or updated, so you don't have to reload them.
- Asked for on the setup page, when needed: `https://api.cloudflare.com/*` to deploy, `https://*.workers.dev/*` to check the relay.

## Development

```bash
npm run check        # syntax check
npm test             # relay and extension tests (node:test, no dependencies)
npm run build        # dist/chrome and dist/firefox
npm run sync-relay   # copy relay/worker.js into the extension after changing it
node scripts/twitch-compat.mjs   # check against live Twitch
```

CI runs the tests on every push, and every night checks that Twitch still answers the way the relay expects; when it doesn't, it opens an issue. Pushing a `v*` tag that matches `extension/manifest.json` builds the Chrome ZIP, signs the Firefox XPI and publishes a release with notes from `CHANGELOG.md`.

## Limitations

- Twitch can change its player or token checks at any time and break this. The nightly check should notice first.
- The relay's token is requested from a different IP than yours. It works today, but Twitch could start enforcing a match.
- Firefox on Windows may not report HEVC support even where Chrome plays it; then 1440p stays locked there.
- On phones it works only in Firefox for Android: Chrome for Android has no extensions, and the Twitch app isn't affected.

## Contributing

Issues and pull requests are welcome.

- **Something doesn't work?** [Open an issue](https://github.com/smaknomercy/twitch-1440p-relay/issues/new) with a screenshot of the popup on the stream, your browser and OS, and the extension and relay versions (popup → ⚙️). Leave out your relay address and key.
- **Want to fix or add something?** Open a pull request. Keep it focused on one change, run `npm run check` and `npm test`, and after changing `relay/worker.js` run `npm run sync-relay`. For a bigger change, open an issue first so we can agree on the approach.

## Credits

- Original extension: [ddaccu/twitch-2k-unlocker](https://github.com/ddaccu/twitch-2k-unlocker)
- Ideas from [TTV LOL PRO](https://github.com/younesaassila/ttv-lol-pro) and [K-Twitch-Bypass](https://github.com/Kwabang/K-Twitch-Bypass)
- Interface reworked with [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir))

## License

MIT — see [LICENSE](LICENSE).
