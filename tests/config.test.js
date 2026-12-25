import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../extension/config.js", import.meta.url), "utf8");

function loadConfig(stored = {}, fetchImpl) {
    const data = { ...stored };
    const chrome = {
        storage: {
            local: {
                async get(keys) {
                    return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));
                },
                async set(obj) {
                    Object.assign(data, obj);
                },
                async remove(key) {
                    delete data[key];
                },
            },
        },
    };
    const ctx = vm.createContext({ chrome, URL, fetch: fetchImpl });
    vm.runInContext(SRC + "\nthis.TW2K = TW2K;", ctx);
    return { TW2K: ctx.TW2K, data };
}

test("splitUrl separates the key", () => {
    const { TW2K } = loadConfig();
    assert.deepEqual(
        { ...TW2K.splitUrl("https://twitch-relay.me.workers.dev/?key=abc123") },
        { url: "https://twitch-relay.me.workers.dev/", key: "abc123" }
    );
    assert.deepEqual(
        { ...TW2K.splitUrl("  https://twitch-relay.me.workers.dev  ") },
        { url: "https://twitch-relay.me.workers.dev/", key: "" }
    );
});

test("buildUrl adds key and extra params", () => {
    const { TW2K } = loadConfig();
    const u = new URL(TW2K.buildUrl("https://twitch-relay.me.workers.dev/", "abc", { channel: "x" }));
    assert.equal(u.searchParams.get("key"), "abc");
    assert.equal(u.searchParams.get("channel"), "x");
});

test("migrates the old single proxyUrl setting", async () => {
    const { TW2K, data } = loadConfig({ enabled: true, proxyUrl: "https://twitch-relay.me.workers.dev/?key=abc123" });
    const cfg = await TW2K.load();
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.relayUrl, "https://twitch-relay.me.workers.dev/");
    assert.equal(cfg.relayKey, "abc123");
    assert.equal("proxyUrl" in data, false);
});

test("callRelay sends the key in the body, never in the URL", async () => {
    const calls = [];
    const { TW2K, data } = loadConfig({}, async (url, opts) => {
        calls.push({ url, body: JSON.parse(opts.body) });
        return { ok: true, status: 200 };
    });
    await TW2K.callRelay("https://r.example.workers.dev/", "k".repeat(20), { type: "check" });
    assert.equal(calls.length, 1);
    assert.ok(!calls[0].url.includes("key="));
    assert.equal(calls[0].body.key, "k".repeat(20));
    assert.equal(data.relayLegacy, false);
});

test("callRelay falls back to ?key= for relays before 4.0 and remembers it", async () => {
    const calls = [];
    const { TW2K, data } = loadConfig({}, async (url) => {
        calls.push(url);
        return url.includes("key=") ? { ok: true, status: 200 } : { ok: false, status: 403 };
    });
    const r = await TW2K.callRelay("https://r.example.workers.dev/", "k".repeat(20), { type: "check" });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(data.relayLegacy, true);
});

test("compareVersions orders dotted versions", () => {
    const { TW2K } = loadConfig();
    assert.equal(TW2K.compareVersions("3.2.0", "4.0.0"), -1);
    assert.equal(TW2K.compareVersions("4.0.0", "4.0.0"), 0);
    assert.equal(TW2K.compareVersions("4.0.1", "4.0.0"), 1);
    assert.equal(TW2K.compareVersions("", "4.0.0"), -1);
});

test("parses Twitch pages, desktop and mobile, and nothing else", () => {
    const { TW2K } = loadConfig();
    const p = (u) => JSON.stringify(TW2K.parseTwitchUrl(u));
    assert.equal(p("https://www.twitch.tv/some_channel?x=1"), JSON.stringify({ mobile: false, channel: "some_channel" }));
    assert.equal(p("https://m.twitch.tv/some_channel/home"), JSON.stringify({ mobile: true, channel: "some_channel" }));
    assert.equal(p("https://m.twitch.tv/"), JSON.stringify({ mobile: true, channel: "" }));
    assert.equal(TW2K.parseTwitchUrl("https://www.twitch.tv.evil.example/x"), null);
    assert.equal(TW2K.parseTwitchUrl("https://clips.twitch.tv/x"), null);
    assert.equal(TW2K.parseTwitchUrl(undefined), null);
});
