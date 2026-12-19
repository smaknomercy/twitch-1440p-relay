import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("the extension ships the same relay as relay/worker.js", () => {
    assert.equal(read("../extension/relay-worker.js"), read("../relay/worker.js"), "run: npm run sync-relay");
});

test("config.js knows the relay version it ships", () => {
    const relayVersion = read("../relay/worker.js").match(/const VERSION = "([^"]+)"/)[1];
    const configVersion = read("../extension/config.js").match(/RELAY_VERSION: "([^"]+)"/)[1];
    assert.equal(configVersion, relayVersion);
});
