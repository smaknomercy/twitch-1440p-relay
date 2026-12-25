import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const HOOK_SRC = readFileSync(new URL("../extension/hook.js", import.meta.url), "utf8");
const RELAY = { url: "https://relay.example.workers.dev/", key: "relay-key-1234567890" };
const TOKEN = "abcdefghijklmnopqrstuvwxyz0123";

// In-memory BroadcastChannel shared between the fake page and worker scopes.
function makeBus() {
    const members = new Set();
    return class FakeBroadcastChannel {
        constructor(name) {
            this.name = name;
            this.onmessage = null;
            members.add(this);
        }
        postMessage(data) {
            for (const m of members) {
                if (m !== this && m.name === this.name && m.onmessage) {
                    queueMicrotask(() => m.onmessage({ data }));
                }
            }
        }
        close() {
            members.delete(this);
        }
    };
}

// Minimal page environment for hook.js
function loadHook({ relay = RELAY, cookie = `x=1; auth-token=${TOKEN}`, relayHeaders = {}, videos = [], clock = null } = {}) {
    const blobs = new Map();
    const created = [];
    const fetchCalls = [];
    const posted = [];
    const pageListeners = [];
    const intervals = [];
    const BroadcastChannel = makeBus();

    class FakeWorker {
        constructor(url, options) {
            this.url = url;
            this.options = options;
            created.push(this);
        }
    }

    const page = {
        console: { log() {}, warn() {}, error() {} },
        URL: class extends URL {
            static createObjectURL(blob) {
                const id = `blob:https://www.twitch.tv/${blobs.size}`;
                blobs.set(id, blob);
                return id;
            }
        },
        Blob: class {
            constructor(parts) {
                this.text = parts.join("");
            }
        },
        location: { href: "https://www.twitch.tv/somechannel", origin: "https://www.twitch.tv" },
        BroadcastChannel,
        postMessage: (data, origin) => posted.push({ data, origin }),
        addEventListener: (type, fn) => type === "message" && pageListeners.push(fn),
        document: {
            cookie,
            documentElement: { dataset: relay ? { tw2kRelay: JSON.stringify(relay) } : {} },
            querySelectorAll: () => videos,
        },
        performance: clock ? { now: () => clock.t } : performance,
        setInterval: (fn) => intervals.push(fn),
        XMLHttpRequest: class {
            open(method, url) {
                this.url = url;
            }
            send() {
                this.status = 200;
                this.responseText = "importScripts('https://assets.twitch.tv/assets/player-worker.js');";
            }
        },
        fetch: async (url, opts) => {
            fetchCalls.push({ url: String(url), opts });
            return { ok: true, headers: { get: (h) => relayHeaders[h] ?? "" } };
        },
        Worker: FakeWorker,
    };
    const tick = () => intervals.forEach((fn) => fn());
    page.window = page;
    vm.createContext(page);
    vm.runInContext(HOOK_SRC, page);
    // Inside the vm, `window` is the context's global, not the outer object.
    const innerWindow = vm.runInContext("window", page);
    const pageMessage = (data) => pageListeners.forEach((fn) => fn({ source: innerWindow, data }));
    return { page, blobs, created, fetchCalls, posted, BroadcastChannel, relayHeaders, tick, pageMessage };
}

// Run the code that hook.js generated for a worker in a fake worker scope
function runWorkerCode(code, { BroadcastChannel, relayHeaders = {}, playlist = "" } = {}) {
    const imported = [];
    const fetchCalls = [];
    const scope = {
        console: { log() {}, warn() {}, error() {} },
        URL,
        BroadcastChannel,
        setTimeout,
        clearTimeout,
        importScripts: (u) => imported.push(u),
        fetch: async (url, opts) => {
            fetchCalls.push({ url: String(url), opts });
            return Object.assign(new Response(playlist, { headers: relayHeaders }));
        },
    };
    scope.self = scope;
    vm.createContext(scope);
    vm.runInContext(code, scope);
    return { scope, imported, fetchCalls };
}

test("wraps Worker and keeps the original script", () => {
    const { page, blobs, created } = loadHook();
    new page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const code = blobs.get(created[0].url).text;
    const { imported } = runWorkerCode(code);
    assert.deepEqual(imported, ["https://assets.twitch.tv/assets/player-worker.js"]);
});

test("inlines blob worker sources", () => {
    const { page, blobs, created } = loadHook();
    new page.Worker("blob:https://www.twitch.tv/original");
    const { imported } = runWorkerCode(blobs.get(created[0].url).text);
    assert.deepEqual(imported, ["https://assets.twitch.tv/assets/player-worker.js"]);
});

test("worker sends usher playlists to the relay with auth", async () => {
    const { page, blobs, created } = loadHook();
    new page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const { scope, fetchCalls } = runWorkerCode(blobs.get(created[0].url).text);

    await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8?a=1");
    // the key goes in the body, never in the URL
    assert.equal(fetchCalls[0].url, RELAY.url);
    const body = JSON.parse(fetchCalls[0].opts.body);
    assert.equal(body.type, "usher");
    assert.equal(body.key, RELAY.key);
    assert.equal(body.auth, `OAuth ${TOKEN}`);
});

test("worker leaves other requests alone", async () => {
    const { page, blobs, created } = loadHook();
    new page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const { scope, fetchCalls } = runWorkerCode(blobs.get(created[0].url).text);

    await scope.fetch("https://video-weaver.example.hls.ttvnw.net/v1/segment/abc.ts");
    assert.equal(fetchCalls[0].url, "https://video-weaver.example.hls.ttvnw.net/v1/segment/abc.ts");
});

test("does nothing to workers when the extension is off", () => {
    const { page, created } = loadHook({ relay: null });
    new page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    assert.equal(created[0].url, "https://assets.twitch.tv/assets/player-worker.js");
});

test("module workers are not wrapped", () => {
    const { page, created } = loadHook();
    new page.Worker("https://assets.twitch.tv/assets/m.js", { type: "module" });
    assert.equal(created[0].url, "https://assets.twitch.tv/assets/m.js");
});

test("worker reports the granted quality to the page, page forwards it to the bridge", async () => {
    const relayHeaders = { "X-TW2K-MaxRes": "QUAD_HD", "X-TW2K-Reasons": "{}", "X-TW2K-Height": "1440" };
    const env = loadHook({ relayHeaders });
    new env.page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const { scope } = runWorkerCode(env.blobs.get(env.created[0].url).text, {
        BroadcastChannel: env.BroadcastChannel,
        relayHeaders,
    });

    await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(env.posted.length, 1);
    assert.equal(env.posted[0].origin, "https://www.twitch.tv");
    assert.equal(env.posted[0].data.__tw2k, "status");
    assert.equal(env.posted[0].data.status.ok, true);
    assert.equal(env.posted[0].data.status.maxRes, "QUAD_HD");
    assert.equal(env.posted[0].data.status.height, 1440);
});

test("worker asks the page for the current login on each request", async () => {
    const env = loadHook({ cookie: "auth-token=oldtokenoldtokenoldtokenold" });
    new env.page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const { scope, fetchCalls } = runWorkerCode(env.blobs.get(env.created[0].url).text, {
        BroadcastChannel: env.BroadcastChannel,
    });

    // Viewer logs in to another account after the player was created.
    env.page.document.cookie = `auth-token=${TOKEN}`;
    await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    assert.equal(JSON.parse(fetchCalls[0].opts.body).auth, `OAuth ${TOKEN}`);

    // Logs out.
    env.page.document.cookie = "";
    await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    assert.equal(JSON.parse(fetchCalls[1].opts.body).auth, "");
});

test("worker falls back to the captured login if the page doesn't answer", async () => {
    const env = loadHook();
    new env.page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    // A bus the page is not on: nobody answers.
    const { scope, fetchCalls } = runWorkerCode(env.blobs.get(env.created[0].url).text, {
        BroadcastChannel: makeBus(),
    });
    await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    assert.equal(JSON.parse(fetchCalls[0].opts.body).auth, `OAuth ${TOKEN}`);
});

test("status from another tab's player is ignored", async () => {
    const relayHeaders = { "X-TW2K-MaxRes": "QUAD_HD", "X-TW2K-Reasons": "{}" };
    const tabA = loadHook({ relayHeaders });
    const BroadcastChannel = tabA.BroadcastChannel;

    new tabA.page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const { scope } = runWorkerCode(tabA.blobs.get(tabA.created[0].url).text, { BroadcastChannel, relayHeaders });

    // Another tab's player posts on the same channel with its own page id
    const foreign = new BroadcastChannel("tw2k-relay");
    foreign.postMessage({ type: "status", pageId: "other-tab", status: { ok: true, maxRes: "FULL_HD" } });

    await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(tabA.posted.length, 1);
    assert.equal(tabA.posted[0].data.status.maxRes, "QUAD_HD");
});

test("reports variants, relay version and login with the status", async () => {
    const relayHeaders = { "X-TW2K-MaxRes": "QUAD_HD", "X-TW2K-Variants": "1440:60:hev1,1080:60:avc1", "X-TW2K-Version": "4.0.0" };
    const env = loadHook({ relayHeaders });
    new env.page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const { scope } = runWorkerCode(env.blobs.get(env.created[0].url).text, { BroadcastChannel: env.BroadcastChannel, relayHeaders });
    await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    await new Promise((r) => setTimeout(r, 0));
    const st = env.posted.find((p) => p.data.__tw2k === "status").data.status;
    assert.equal(st.variants, "1440:60:hev1,1080:60:avc1");
    assert.equal(st.relayVersion, "4.0.0");
    assert.equal(st.loggedIn, true);
});

test("posts playback stats; no measured bitrate without a decoder counter (Firefox)", () => {
    let frames = 0;
    const video = {
        videoWidth: 2560,
        videoHeight: 1440,
        paused: false,
        currentTime: 10,
        buffered: { length: 1, end: () => 11.5 },
        getBoundingClientRect: () => ({ width: 1280, height: 720 }),
        getVideoPlaybackQuality: () => ({ totalVideoFrames: (frames += 120), droppedVideoFrames: 0 }),
    };
    const env = loadHook({ videos: [video] });
    env.tick();
    env.tick();
    const stats = env.posted.filter((p) => p.data.__tw2k === "stats").at(-1).data.stats;
    assert.equal(stats.width, 2560);
    assert.equal(stats.height, 1440);
    assert.equal(stats.buffer, 1.5);
    assert.equal(stats.bitrateKbps, 0);
});

test("reports the playlist's declared bitrates, and leaves the playlist readable", async () => {
    const playlist = [
        "#EXTM3U",
        '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1,BANDWIDTH=9012000,RESOLUTION=2560x1440,CODECS="hev1.1.6.L150.90,mp4a.40.2",FRAME-RATE=60.000',
        "https://example/1440.m3u8",
        '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2"',
        "https://example/1080.m3u8",
        '#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.2"',
        "https://example/audio.m3u8",
    ].join("\n");
    const env = loadHook();
    new env.page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const { scope } = runWorkerCode(env.blobs.get(env.created[0].url).text, { BroadcastChannel: env.BroadcastChannel, playlist });
    const r = await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    await new Promise((res) => setTimeout(res, 0));
    const st = env.posted.find((p) => p.data.__tw2k === "status").data.status;
    assert.deepEqual(st.bitrates.split(",").sort(), ["1080:6000", "1440:9012"]);
    assert.equal(await r.text(), playlist);
});

test("bitrate comes from the decoder byte count when Chrome has it", async () => {
    let decoded = 0;
    let frames = 0;
    const video = {
        videoWidth: 2560,
        videoHeight: 1440,
        paused: false,
        currentTime: 10,
        buffered: { length: 1, end: () => 11 },
        getBoundingClientRect: () => ({ width: 1280, height: 720 }),
        getVideoPlaybackQuality: () => ({ totalVideoFrames: (frames += 120), droppedVideoFrames: 0 }),
        get webkitVideoDecodedByteCount() {
            return (decoded += 2_500_000); // 2.5 MB per 2 s tick = 10 Mbps
        },
    };
    const clock = { t: 1000 };
    const env = loadHook({ videos: [video], clock });
    for (let i = 0; i < 3; i++) {
        env.tick();
        clock.t += 2000;
    }
    const stats = env.posted.filter((p) => p.data.__tw2k === "stats").at(-1).data.stats;
    assert.ok(Math.abs(stats.bitrateKbps - 10000) < 500, `got ${stats.bitrateKbps}`);
});

test("falls back to ?key= once for a relay before 4.0", async () => {
    const env = loadHook();
    new env.page.Worker("https://assets.twitch.tv/assets/player-worker.js");
    const calls = [];
    const scope = {
        console: { log() {}, warn() {}, error() {} }, URL, setTimeout, clearTimeout,
        importScripts: () => {},
        fetch: async (url, opts) => {
            calls.push(String(url));
            const ok = String(url).includes("key=");
            return { ok, status: ok ? 200 : 403, headers: { get: () => "" }, text: async () => "" };
        },
    };
    scope.self = scope;
    vm.createContext(scope);
    vm.runInContext(env.blobs.get(env.created[0].url).text, scope);
    const r = await scope.fetch("https://usher.ttvnw.net/api/v2/channel/hls/somechannel.m3u8");
    assert.equal(r.status, 200);
    assert.equal(calls.length, 2);
    assert.ok(calls[1].startsWith(RELAY.url + "?key="));
});

test("resends the last status to a bridge that was injected later", async () => {
    const env = loadHook({ relayHeaders: { "X-TW2K-MaxRes": "QUAD_HD", "X-TW2K-Height": "1440" } });
    env.pageMessage({ __tw2k: "resend" });
    assert.equal(env.posted.filter((p) => p.data.__tw2k === "status").length, 0, "nothing to resend yet");

    await env.page.fetch("https://usher.ttvnw.net/api/channel/hls/somechannel.m3u8?sig=1");
    const before = env.posted.filter((p) => p.data.__tw2k === "status").length;
    env.pageMessage({ __tw2k: "resend" });
    const statuses = env.posted.filter((p) => p.data.__tw2k === "status");
    assert.equal(statuses.length, before + 1);
    assert.equal(statuses.at(-1).data.status.height, 1440);
});

test("leaving the stream clears the status after the video is gone", async () => {
    let frames = 0;
    const video = {
        videoWidth: 2560, videoHeight: 1440, paused: false, currentTime: 0,
        buffered: { length: 0 },
        getBoundingClientRect: () => ({ width: 1280, height: 720 }),
        getVideoPlaybackQuality: () => ({ totalVideoFrames: (frames += 120), droppedVideoFrames: 0 }),
    };
    const videos = [];
    const env = loadHook({ videos, relayHeaders: { "X-TW2K-MaxRes": "QUAD_HD", "X-TW2K-Height": "1440" } });
    await env.page.fetch("https://usher.ttvnw.net/api/channel/hls/somechannel.m3u8?sig=1");
    const cleared = () => env.posted.filter((p) => p.data.__tw2k === "cleared").length;

    // Player still starting: no video yet, the fresh status stays.
    env.tick();
    env.tick();
    env.tick();
    assert.equal(cleared(), 0);

    videos.push(video);
    env.tick();
    videos.length = 0; // went to Browse
    env.tick();
    assert.equal(cleared(), 0, "one tick without video is not enough");
    env.tick();
    assert.equal(cleared(), 1);
    env.tick();
    assert.equal(cleared(), 1, "only once");

    // A bridge injected now gets nothing stale.
    const before = env.posted.filter((p) => p.data.__tw2k === "status").length;
    env.pageMessage({ __tw2k: "resend" });
    assert.equal(env.posted.filter((p) => p.data.__tw2k === "status").length, before);
});
