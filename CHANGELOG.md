# Changelog

## Unreleased

- Setup page: warns before replacing a relay that already exists. That makes a new key, and your other browsers stop working until you enter it there.

## 4.1.0 — 2026-12-25

- Firefox 140+, as a signed XPI in Releases. 1440p needs HEVC, which Firefox plays only with hardware decoding; the popup says when it can't.
- Phones: 1440p on the mobile site (`m.twitch.tv`) in Firefox for Android 142+. Needs relay 4.1.0; the popup offers the update there.
- Popup: the bitrate comes from the stream's playlist, marked `~`, when the browser can't measure it. The frame rate is the stream's own.
- Vertical streams are named by their short side: 1080×1920 is 1080p.
- Setup page: says what's wrong when the Cloudflare token is missing, isn't accepted, or is the relay key by mistake.
- Relay 4.1.0: also accepts requests from `m.twitch.tv` and from Firefox extension pages. On the desktop site, relays from 4.0.0 on keep working without an update.
- Release files are now named `…-chrome-*.zip` and `…-firefox-*.xpi`.

## 4.0.1 — 2026-12-25

- The relay no longer has to run in the US. The setup page and the popup now ask whether Twitch caps quality where the relay runs (`AUTHZ_GEO` in its token), not which country it is in, so a relay in, say, Germany passes. The signal chain's **US** link is now **Region**. ([#1](https://github.com/smaknomercy/twitch-1440p-relay/issues/1))
- README: deploying the relay from the Cloudflare dashboard, without Wrangler or an API token. ([#1](https://github.com/smaknomercy/twitch-1440p-relay/issues/1))

## 4.0.0 — 2026-12-19

Update both the extension and the relay. The popup offers the relay update; until then, a 3.x relay keeps working.

- Setup page: deploys the relay to your Cloudflare account through the Cloudflare API, with a key and the US placement, from a token with one permission. No Node.js or Wrangler needed. Opens after install.
- New popup: the quality that is actually playing (resolution, frame rate, codec, bitrate, dropped frames), the signal chain Relay → Key → US → Login → HEVC, and the reason and fix when 1440p is missing.
- HEVC check: the popup and setup page say when the browser can't decode the HEVC that Twitch uses for 1440p.
- Relay updates from the popup, in place, keeping the address and key.
- The relay key travels in the request body, not the URL, so it stays out of Cloudflare's request logs.
- Relay 4.0.0: key in the body or an X-Relay-Key header, playlist variants and its version in response headers.
- The toolbar badge resets when you leave the stream (for example, for Browse). Twitch's mini player keeps it, since the stream is still playing.
- Twitch tabs that stayed open while the extension was turned off or updated reconnect by themselves; no reload needed.
- Nightly check against live Twitch that opens an issue when something breaks.
- New look, reworked with the unslop method.

## 3.2.1 — 2026-12-19

- Fixed an error (`Cannot read properties of undefined (reading 'sendMessage')`) on Twitch tabs that stayed open after the extension was turned off or reloaded.

## 3.2.0 — 2026-11-19

Update both the extension and the relay (`cd relay && npx wrangler deploy`).

- Popup: separate fields for the relay URL and key. Old settings are migrated automatically.
- Popup: **Test relay** button shows where Twitch sees the relay, whether your login is used, and the maximum quality Twitch grants.
- Toolbar badge per tab: the best quality the current stream offers (`2K`, `1080`, …), yellow with the reason in the tooltip if Twitch limits it, or `ERR`.
- Logging in or out of Twitch no longer requires reloading the stream page.
- Relay: `check` endpoint, `?vod=<id>` diagnostics, CORS for the extension popup.
- Relay refuses to run with a missing, short (< 16 chars) or placeholder `RELAY_KEY`.
- Deploy to Cloudflare button support (`relay/.dev.vars.example`).
- Tests (`npm test`) and CI; releases are built automatically from tags.
- Popup no longer loads fonts from Google.

## 3.1.0 — 2026-11-19

- Relay forwards the viewer's Twitch session token, so Twitch issues a 1440p (`QUAD_HD`) token. Without it Twitch answers `AUTHZ_NOT_LOGGED_IN`.

## 3.0.0 — 2026-11-19

- The extension wraps `window.Worker` and patches `fetch` inside the player's Web Worker, where Twitch now requests the usher playlist.
- The relay fetches a fresh `PlaybackAccessToken` itself and swaps it into the usher URL.
- `wrangler.toml` pins the relay near `aws:us-east-1`, so Twitch sees a US IP.
- Extension and relay moved into `extension/` and `relay/`.

## 2.0.1-security — 2026-11-19

- Relay requires an access key (`RELAY_KEY` secret, `?key=` in the URL).
- Usher URLs are validated by parsed hostname. Before, a substring check let the relay fetch arbitrary URLs.

## 2.0.1 and earlier

Original extension by [ddaccu](https://github.com/ddaccu/twitch-2k-unlocker).
