// ============================================================
// Twitch 1440p Relay — shared settings helpers
// ============================================================
// Loaded by the popup, the background service worker and the
// bridge content script. Settings live in chrome.storage.local:
//   enabled  — boolean
//   relayUrl — Worker URL without the key
//   relayKey — RELAY_KEY value
// ============================================================

// var, not const: the bridge may be injected again into the same world.
var TW2K = {
    // Split "https://x.workers.dev/?key=abc" into URL and key.
    splitUrl(raw) {
        const text = (raw || "").trim();
        try {
            const u = new URL(text);
            const key = u.searchParams.get("key") || "";
            u.searchParams.delete("key");
            u.hash = "";
            let url = u.href;
            if (url.endsWith("?")) url = url.slice(0, -1);
            return { url, key };
        } catch {
            return { url: text, key: "" };
        }
    },

    // Full request URL for the relay, with the key and optional extra params.
    buildUrl(relayUrl, relayKey, extra = {}) {
        const u = new URL(relayUrl);
        if (relayKey) u.searchParams.set("key", relayKey);
        for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
        return u.href;
    },

    // Relay version this extension ships with (relay/worker.js VERSION).
    RELAY_VERSION: "4.1.0",
    // Oldest relay this extension works with. The popup offers an update
    // only below this, so a small relay change doesn't nag everyone.
    RELAY_REQUIRED: "4.0.0",
    // The mobile site needs a relay that accepts requests from m.twitch.tv.
    RELAY_REQUIRED_MOBILE: "4.1.0",

    TWITCH_ORIGINS: ["https://www.twitch.tv/*", "https://m.twitch.tv/*"],

    // "https://m.twitch.tv/name" → { mobile: true, channel: "name" }; null elsewhere
    parseTwitchUrl(url) {
        const m = String(url || "").match(/^https:\/\/(www|m)\.twitch\.tv(?:\/([a-z0-9_]{1,25})(?=[/?#]|$))?/i);
        return m && /^https:\/\/(www|m)\.twitch\.tv(?:[/?#]|$)/i.test(url) ? { mobile: m[1].toLowerCase() === "m", channel: m[2] || "" } : null;
    },

    // Firefox or Chrome, from the extension's own URL scheme.
    isFirefox() {
        try {
            return chrome.runtime.getURL("").startsWith("moz-extension://");
        } catch {
            return false;
        }
    },

    // Does Twitch cap quality by location where the relay runs? From the
    // relay's token check: true (AUTHZ_GEO), false (no geo cap) or null
    // (unknown). This, not the country, is what matters: Twitch gives 1440p
    // in many countries, so the relay doesn't have to run in the US.
    relayGeoLimited(tokenCheck) {
        if (!tokenCheck || tokenCheck.error) return null;
        const reasons = Object.values(tokenCheck.maximum_resolution_reasons || {}).flat();
        if (reasons.includes("AUTHZ_GEO")) return true;
        return tokenCheck.maximum_resolution_reasons ? false : null;
    },

    // -1, 0 or 1, comparing dotted versions like "3.2.0" and "4.0.0".
    compareVersions(a, b) {
        const pa = String(a || "0").split(".").map(Number);
        const pb = String(b || "0").split(".").map(Number);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
            const d = (pa[i] || 0) - (pb[i] || 0);
            if (d) return d > 0 ? 1 : -1;
        }
        return 0;
    },

    // POST to the relay with the key in the body (never in the URL).
    // Relays before 4.0 only read ?key=: if the body key is refused, try
    // that once and remember it (relayLegacy), so the popup can offer an
    // update and the player keeps working meanwhile.
    async callRelay(relayUrl, relayKey, payload) {
        const body = JSON.stringify({ ...payload, key: relayKey });
        const r = await fetch(TW2K.buildUrl(relayUrl), { method: "POST", cache: "no-store", body });
        if (r.status !== 403) {
            if (r.ok) await chrome.storage.local.set({ relayLegacy: false });
            return r;
        }
        const legacy = await fetch(TW2K.buildUrl(relayUrl, relayKey), { method: "POST", cache: "no-store", body });
        if (legacy.ok) await chrome.storage.local.set({ relayLegacy: true });
        return legacy.ok ? legacy : r;
    },

    // Can this browser decode the HEVC Twitch uses for 1440p?
    canPlayHevc() {
        try {
            const MS = globalThis.MediaSource;
            if (!MS || typeof MS.isTypeSupported !== "function") return false;
            return (
                MS.isTypeSupported('video/mp4; codecs="hev1.1.6.L150.90"') ||
                MS.isTypeSupported('video/mp4; codecs="hvc1.1.6.L150.90"')
            );
        } catch {
            return false;
        }
    },

    // Put bridge.js back into a Twitch tab that lost it: Chrome doesn't
    // re-inject content scripts into open tabs when the extension is turned
    // on again or updated. Returns true if it injected.
    async attachBridge(tabId) {
        try {
            await chrome.tabs.sendMessage(tabId, { action: "getPlayback" });
            return false; // already there
        } catch {}
        try {
            await chrome.scripting.executeScript({ target: { tabId }, files: ["config.js", "bridge.js"] });
            return true;
        } catch {
            return false;
        }
    },

    async load() {
        const d = await chrome.storage.local.get(["enabled", "relayUrl", "relayKey", "proxyUrl", "relayLegacy"]);

        // Migrate v3.1 settings: a single proxyUrl with ?key= in it.
        if (d.proxyUrl && !d.relayUrl) {
            const { url, key } = TW2K.splitUrl(d.proxyUrl);
            d.relayUrl = url;
            d.relayKey = d.relayKey || key;
            await chrome.storage.local.set({ relayUrl: d.relayUrl, relayKey: d.relayKey });
            await chrome.storage.local.remove("proxyUrl");
        }

        return {
            enabled: !!d.enabled,
            relayUrl: d.relayUrl || "",
            relayKey: d.relayKey || "",
            relayLegacy: !!d.relayLegacy,
        };
    },
};
