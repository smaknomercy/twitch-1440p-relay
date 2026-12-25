import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CONFIG = readFileSync(new URL("../extension/config.js", import.meta.url), "utf8");
const SRC = readFileSync(new URL("../extension/diagnose.js", import.meta.url), "utf8");
const ctx = vm.createContext({ URL, chrome: { storage: { local: {} } } });
vm.runInContext(CONFIG + "\nthis.TW2K = TW2K;\n" + SRC, ctx);
const { diagnose } = ctx.TW2KDiagnose;

const SETTINGS = { enabled: true, relayUrl: "https://r.me.workers.dev/", relayKey: "k".repeat(32), relayLegacy: false };
const CHECK = { version: "4.0.0", egress: { country: "US", city: "Ashburn" }, token_check: { maximum_resolution: "ULTRA_HD", maximum_resolution_reasons: {}, logged_in: true } };
const STATUS = { ok: true, maxRes: "ULTRA_HD", height: 1440, variants: "1440:60:hev1,1080:60:avc1,720:60:avc1", reasons: {}, loggedIn: true, relayVersion: "4.0.0" };
const STATS = { width: 2560, height: 1440, fps: 60, droppedPct: 0, buffer: 1.2, bitrateKbps: 9900 };
const base = { settings: SETTINGS, check: CHECK, checkError: null, onTwitch: true, playback: { status: STATUS, stats: STATS }, hevc: true };
const plain = (x) => JSON.parse(JSON.stringify(x));

test("no relay yet → setup view", () => {
    assert.equal(diagnose({ ...base, settings: { enabled: false } }).view, "setup");
});

test("all good → active, figure, frames, full chain", () => {
    const d = plain(diagnose(base));
    assert.equal(d.tone, "ok");
    assert.equal(d.status, "Relay active on this stream");
    assert.equal(d.figure.main, "1440p");
    assert.equal(d.figure.rest, "60");
    assert.equal(d.figure.meta, "2560×1440 · HEVC · 9.9 Mbps · 0% dropped");
    assert.equal(d.showFrames, true);
    assert.deepEqual(d.chain, { Relay: "ok", Key: "ok", Region: "ok", Login: "ok", HEVC: "ok" });
    assert.equal(d.update, null);
});

test("no HEVC in the browser → limited with a fix", () => {
    const d = plain(diagnose({ ...base, hevc: false, playback: { status: STATUS, stats: { ...STATS, width: 1920, height: 1080 } } }));
    assert.equal(d.tone, "warn");
    assert.equal(d.status, "Limited to 1080p on this stream");
    assert.equal(d.fix.action.kind, "chrome-settings");
    assert.equal(d.chain.HEVC, "warn");
    assert.equal(d.figure.meta.split(" · ")[1], "H.264");
});

test("Twitch geo-caps the relay → geo fix and Region link red", () => {
    const d = plain(diagnose({ ...base, playback: { status: { ...STATUS, maxRes: "FULL_HD", reasons: { QUAD_HD: ["AUTHZ_GEO"] } }, stats: STATS } }));
    assert.equal(d.status, "Twitch limits quality where the relay runs");
    assert.equal(d.chain.Region, "bad");
});

test("relay outside the US without a geo cap is fine (issue #1)", () => {
    const check = { ...CHECK, egress: { country: "DE", city: "Frankfurt am Main" }, token_check: { maximum_resolution: "QUAD_HD", maximum_resolution_reasons: { ULTRA_HD: ["AUTHZ_NOT_LOGGED_IN"] }, logged_in: false } };
    const d = plain(diagnose({ ...base, check }));
    assert.equal(d.chain.Region, "ok");
    assert.equal(d.status, "Relay active on this stream");
});

test("geo cap reported by the relay's check → Region link red", () => {
    const check = { ...CHECK, egress: { country: "UA" }, token_check: { maximum_resolution: "FULL_HD", maximum_resolution_reasons: { QUAD_HD: ["AUTHZ_GEO"] }, logged_in: true } };
    assert.equal(diagnose({ ...base, check }).chain.Region, "bad");
});

test("not signed in → sign-in fix", () => {
    const d = plain(diagnose({ ...base, playback: { status: { ...STATUS, maxRes: "FULL_HD", loggedIn: false, reasons: { QUAD_HD: ["AUTHZ_NOT_LOGGED_IN"] } }, stats: STATS } }));
    assert.equal(d.fix.action.kind, "login");
    assert.equal(d.chain.Login, "warn");
});

test("stream without 1440p → calm note, no warning", () => {
    const d = plain(diagnose({ ...base, playback: { status: { ...STATUS, variants: "1080:60:avc1,720:60:avc1", height: 1080 }, stats: { ...STATS, width: 1920, height: 1080 } } }));
    assert.equal(d.tone, "ok");
    assert.equal(d.status, "This stream goes up to 1080p");
});

test("player picked a lower quality → hint to choose 1440p", () => {
    const d = plain(diagnose({ ...base, playback: { status: STATUS, stats: { ...STATS, width: 1280, height: 720 } } }));
    assert.equal(d.status, "1440p is available on this stream");
});

test("wrong key, unreachable relay, missing key", () => {
    assert.equal(diagnose({ ...base, check: null, checkError: { status: 403 } }).chain.Key, "bad");
    assert.equal(diagnose({ ...base, check: null, checkError: { network: true } }).status, "Can't reach the relay");
    assert.equal(diagnose({ ...base, check: null, checkError: { status: 503 } }).status, "The relay has no key set");
});

test("outdated or legacy relay → update offer", () => {
    assert.deepEqual(plain(diagnose({ ...base, check: { ...CHECK, version: "3.2.0" } }).update), { from: "3.2.0", to: ctx.TW2K.RELAY_VERSION });
    assert.ok(diagnose({ ...base, settings: { ...SETTINGS, relayLegacy: true } }).update);
});

test("a relay at the required version, older than the shipped one, is not nagged", () => {
    assert.equal(diagnose({ ...base, check: { ...CHECK, version: ctx.TW2K.RELAY_REQUIRED } }).update, null);
});

test("Firefox: no access to twitch.tv → ask for it", () => {
    const d = diagnose({ ...base, hostAccess: false });
    assert.equal(d.status, "No access to twitch.tv");
    assert.equal(d.fix.action.kind, "grant-twitch");
});

test("Firefox without HEVC → Firefox advice, no Chrome settings button", () => {
    const d = diagnose({ ...base, hevc: false, firefox: true, playback: { status: STATUS, stats: { ...STATS, width: 1920, height: 1080 } } });
    assert.match(d.fix.detail, /Firefox/);
    assert.equal(d.fix.action, undefined);
});

test("not on Twitch, turned off, stream not reloaded", () => {
    assert.equal(diagnose({ ...base, onTwitch: false }).status, "Open a stream on Twitch");
    assert.equal(diagnose({ ...base, settings: { ...SETTINGS, enabled: false } }).status, "Off. Twitch plays as usual");
    assert.equal(diagnose({ ...base, playback: null }).status, "Reload the stream to use the relay");
});

test("playing the HEVC variant counts as HEVC support, whatever MediaSource says", () => {
    const d = JSON.parse(JSON.stringify(diagnose({ ...base, hevc: false })));
    assert.equal(d.status, "Relay active on this stream");
    assert.equal(d.chain.HEVC, "ok");
});

test("Twitch page without a stream → asks to open one, not to reload", () => {
    const d = diagnose({ ...base, playback: { status: null, stats: null, hook: true } });
    assert.equal(d.status, "Open a stream to see what's playing");
});

test("tab without hook.js (opened before install) → reload", () => {
    const d = diagnose({ ...base, playback: { status: null, stats: null, hook: false } });
    assert.equal(d.status, "Reload the stream to use the relay");
});

test("no measured bitrate (Firefox) → the playlist's, marked as approximate", () => {
    const status = { ...STATUS, bitrates: "1440:9012,1080:6000" };
    const meta = (stats) => diagnose({ ...base, playback: { status, stats } }).figure.meta;
    assert.equal(meta({ ...STATS, bitrateKbps: 0 }), "2560×1440 · HEVC · ~9.0 Mbps · 0% dropped");
    assert.equal(meta(STATS), "2560×1440 · HEVC · 9.9 Mbps · 0% dropped");
});

test("vertical video counts by its short side", () => {
    const status = { ...STATUS, height: 1080, variants: "1080:60:avc1" };
    const d = plain(diagnose({ ...base, mobile: true, check: { ...CHECK, version: "4.1.0" }, playback: { status, stats: { ...STATS, width: 1080, height: 1920 } } }));
    assert.equal(d.figure.main, "1080p");
    assert.match(d.figure.meta, /^1080×1920 · H\.264/);
    assert.equal(d.status, "This stream goes up to 1080p");
    assert.equal(d.showFrames, false);
});

test("mobile site with an older relay → update it; desktop is not nagged", () => {
    const playback = { status: { ...STATUS, ok: false, error: "relay unreachable" }, stats: STATS };
    const d = plain(diagnose({ ...base, mobile: true, playback }));
    assert.equal(d.update.to, ctx.TW2K.RELAY_VERSION);
    assert.equal(d.fix.action.kind, "update");
    assert.equal(diagnose(base).update, null);
});

test("shows the stream's frame rate, not a measurement slowed by a hidden page", () => {
    const rest = (status) => diagnose({ ...base, playback: { status, stats: { ...STATS, fps: 41 } } }).figure.rest;
    assert.equal(rest(STATUS), "60");
    assert.equal(rest({ ...STATUS, variants: "" }), "40");
});
