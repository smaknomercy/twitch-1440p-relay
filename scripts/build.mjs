// Builds browser packages from extension/ into dist/<browser>/.
//   node scripts/build.mjs            → dist/chrome and dist/firefox
//   node scripts/build.mjs firefox    → only dist/firefox
//
// extension/ is the Chrome version and loads unpacked as it is. Firefox
// gets the same files with its own manifest keys (firefoxManifest below).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const src = new URL("extension/", root);

export const FIREFOX_ID = "twitch-1440p-relay@smaknomercy";

export function firefoxManifest(chrome) {
    const m = structuredClone(chrome);
    // Firefox runs the background as an event page; Chrome ignores "scripts"
    // next to "service_worker", but keep the Chrome manifest clean anyway.
    m.background = { scripts: ["config.js", "background.js"] };
    m.browser_specific_settings = {
        gecko: {
            id: FIREFOX_ID,
            // 140: Firefox shows the data consent below at install. (MAIN-world
            // scripts need 128, HEVC on macOS 136.)
            strict_min_version: "140.0",
            // The Twitch session token and the channel you watch go to your
            // own relay (see "What this involves" in the README).
            data_collection_permissions: { required: ["authenticationInfo", "websiteActivity"] },
        },
        // Firefox for Android; the consent key needs 142 there.
        gecko_android: { strict_min_version: "142.0" },
    };
    return m;
}

export function build(browsers = ["chrome", "firefox"]) {
    const chrome = JSON.parse(readFileSync(new URL("manifest.json", src), "utf8"));
    for (const browser of browsers) {
        const out = new URL(`dist/${browser}/`, root);
        rmSync(out, { recursive: true, force: true });
        mkdirSync(out, { recursive: true });
        cpSync(src, out, { recursive: true, filter: (p) => !p.split(/[\\/]/).pop().startsWith(".") });
        const manifest = browser === "firefox" ? firefoxManifest(chrome) : chrome;
        writeFileSync(new URL("manifest.json", out), JSON.stringify(manifest, null, 2) + "\n");
        console.log(`dist/${browser} built`);
    }
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const only = process.argv.slice(2);
    build(only.length ? only : undefined);
}
