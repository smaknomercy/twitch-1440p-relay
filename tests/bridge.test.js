import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CONFIG = readFileSync(new URL("../extension/config.js", import.meta.url), "utf8");
const BRIDGE = readFileSync(new URL("../extension/bridge.js", import.meta.url), "utf8");

// Fake isolated-world environment for bridge.js
function loadBridge(chrome) {
    const listeners = new Set();
    const window = {
        addEventListener: (type, fn) => type === "message" && listeners.add(fn),
        removeEventListener: (type, fn) => listeners.delete(fn),
    };
    const ctx = {
        URL,
        window,
        document: { documentElement: { dataset: {} } },
        chrome,
    };
    vm.createContext(ctx);
    vm.runInContext(CONFIG + "\n" + BRIDGE, ctx);
    const post = (data) => {
        for (const fn of [...listeners]) fn({ source: window, data });
    };
    return { post, listeners };
}

function fakeChrome() {
    const sent = [];
    return {
        sent,
        storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
        runtime: { id: "ext", sendMessage: async (msg) => sent.push(msg) },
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
