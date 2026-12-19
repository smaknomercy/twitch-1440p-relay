import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CONFIG = readFileSync(new URL("../extension/config.js", import.meta.url), "utf8");
const BRIDGE = readFileSync(new URL("../extension/bridge.js", import.meta.url), "utf8");

// Fake isolated-world environment for bridge.js
function loadBridge(chrome) {
    const listeners = new Set();
    const pagePosts = [];
    const window = {
        addEventListener: (type, fn) => type === "message" && listeners.add(fn),
        removeEventListener: (type, fn) => listeners.delete(fn),
        postMessage: (data, origin) => pagePosts.push({ data, origin }),
    };
    const ctx = {
        URL,
        window,
        location: { origin: "https://www.twitch.tv" },
        document: { documentElement: { dataset: {} } },
        chrome,
    };
    vm.createContext(ctx);
    vm.runInContext(CONFIG + "\n" + BRIDGE, ctx);
    const post = (data) => {
        for (const fn of [...listeners]) fn({ source: window, data });
    };
    const inject = () => vm.runInContext(CONFIG + "\n" + BRIDGE, ctx);
    return { post, listeners, pagePosts, inject };
}

const chrome_listeners = [];
function fakeChrome() {
    chrome_listeners.length = 0;
    const sent = [];
    return {
        sent,
        storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
        runtime: {
            id: "ext",
            sendMessage: async (msg) => sent.push(msg),
            onMessage: { addListener: (fn) => (chrome_listeners.push(fn)) },
        },
    };
}

const STATUS = { __tw2k: "status", status: { ok: true, maxRes: "QUAD_HD", height: 1440 } };

test("forwards playback status to the background", async () => {
    const chrome = fakeChrome();
    const { post } = loadBridge(chrome);
    post(STATUS);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(chrome.sent.length, 1);
    assert.equal(chrome.sent[0].height, 1440);
});

test("stops quietly after the extension is turned off", async () => {
    const chrome = fakeChrome();
    const { post, listeners } = loadBridge(chrome);
    // Chrome removes the runtime when the extension is disabled or reloaded.
    chrome.runtime = undefined;
    assert.doesNotThrow(() => post(STATUS));
    assert.equal(listeners.size, 0);
});

test("stops quietly when sendMessage throws synchronously", async () => {
    const chrome = fakeChrome();
    chrome.runtime.sendMessage = () => {
        throw new Error("Extension context invalidated.");
    };
    const { post, listeners } = loadBridge(chrome);
    assert.doesNotThrow(() => post(STATUS));
    assert.equal(listeners.size, 0);
});

test("answers the popup with the latest status and fresh stats", async () => {
    const chrome = fakeChrome();
    const { post } = loadBridge(chrome);
    post(STATUS);
    post({ __tw2k: "stats", stats: { width: 2560, height: 1440, fps: 60, bitrateKbps: 9900, evil: "<img>" } });
    let reply;
    chrome_listeners[0]({ action: "getPlayback" }, {}, (r) => (reply = r));
    assert.equal(reply.status.maxRes, "QUAD_HD");
    assert.equal(reply.stats.height, 1440);
    assert.equal(reply.stats.evil, undefined, "unknown fields are dropped");
});

test("passes relay settings to the page as JSON", async () => {
    const chrome = fakeChrome();
    chrome.storage.local.get = async () => ({ enabled: true, relayUrl: "https://r.example.workers.dev/", relayKey: "k".repeat(20) });
    const listeners = new Set();
    const window = { addEventListener: (t, fn) => listeners.add(fn), removeEventListener: () => {}, postMessage: () => {} };
    const dataset = {};
    const ctx = { URL, window, location: { origin: "https://www.twitch.tv" }, document: { documentElement: { dataset } }, chrome };
    vm.createContext(ctx);
    vm.runInContext(CONFIG + "\n" + BRIDGE, ctx);
    await new Promise((r) => setTimeout(r, 0));
    const relay = JSON.parse(dataset.tw2kRelay);
    assert.equal(relay.url, "https://r.example.workers.dev/");
    assert.equal(relay.key, "k".repeat(20));
});

test("asks hook.js to resend its status when it starts", () => {
    const { pagePosts } = loadBridge(fakeChrome());
    assert.equal(JSON.stringify(pagePosts.map((p) => p.data)), JSON.stringify([{ __tw2k: "resend" }]));
    assert.equal(pagePosts[0].origin, "https://www.twitch.tv");
});

test("a second injection into the same page does nothing", () => {
    const chrome = fakeChrome();
    const { listeners, inject } = loadBridge(chrome);
    inject();
    assert.equal(listeners.size, 1);
    assert.equal(chrome_listeners.length, 1);
});

test("forwards 'cleared' to the background and drops the status", async () => {
    const chrome = fakeChrome();
    const { post } = loadBridge(chrome);
    post(STATUS);
    post({ __tw2k: "cleared" });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(chrome.sent.at(-1).action, "cleared");
    let reply;
    chrome_listeners[0]({ action: "getPlayback" }, {}, (r) => (reply = r));
    assert.equal(reply.status, null);
    assert.equal(reply.hook, true);
});
