import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { firefoxManifest, FIREFOX_ID } from "../scripts/build.mjs";

const chrome = JSON.parse(readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));

test("Firefox manifest: event page, gecko id, data consent, MAIN world support", () => {
    const ff = firefoxManifest(chrome);
    assert.deepEqual(ff.background, { scripts: ["config.js", "background.js"] });
    assert.equal(ff.browser_specific_settings.gecko.id, FIREFOX_ID);
    assert.ok(Number.parseFloat(ff.browser_specific_settings.gecko.strict_min_version) >= 128);
    assert.ok(ff.browser_specific_settings.gecko.data_collection_permissions.required.length > 0);
    assert.equal(ff.version, chrome.version);
    assert.deepEqual(ff.content_scripts, chrome.content_scripts);
});

test("the Chrome manifest stays free of Firefox keys", () => {
    assert.equal(chrome.browser_specific_settings, undefined);
    assert.deepEqual(Object.keys(chrome.background), ["service_worker"]);
});
