// ============================================================
// Twitch 1440p Relay — bridge (isolated world, document_start)
// ============================================================
// - Passes the relay URL and key to hook.js (MAIN world, no
//   chrome.* access) as JSON in a data attribute on <html>.
// - Forwards playback status from hook.js to the background
//   (toolbar badge).
// - Keeps the latest status and stats so the popup can ask for them.
//
// Chrome doesn't put content scripts back into open tabs when the
// extension is turned on again or updated, so the popup and the
// background inject this file again (see TW2K.attachBridge). hook.js
// stays in the page the whole time and resends its last status.
// ============================================================

(function () {
// Injected twice into the same isolated world: keep the first copy.
if (globalThis.__tw2kBridge) return;
globalThis.__tw2kBridge = true;

TW2K.load().then(({ enabled, relayUrl, relayKey, relayLegacy }) => {
    const root = document.documentElement;
    if (enabled && relayUrl && relayKey) {
        try {
            // A relay before 4.0 reads the key only from the URL.
            const url = relayLegacy ? TW2K.buildUrl(relayUrl, relayKey) : TW2K.buildUrl(relayUrl);
            root.dataset.tw2kRelay = JSON.stringify({ url, key: relayKey });
            return;
        } catch {
            // invalid URL in settings — treat as disabled
        }
    }
    delete root.dataset.tw2kRelay;
});

let latestStatus = null;
let latestStats = null;
let latestStatsAt = 0;
let hookSeen = false; // hook.js runs in this page (it was there at page load)

function extensionAlive() {
    return !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
}

function cleanStatus(st) {
    st = st || {};
    return {
        ok: !!st.ok,
        status: Number(st.status) || 0,
        maxRes: String(st.maxRes || ""),
        height: Number(st.height) || 0,
        variants: String(st.variants || ""),
        bitrates: String(st.bitrates || ""),
        relayVersion: String(st.relayVersion || ""),
        reasons: st.reasons && typeof st.reasons === "object" ? st.reasons : {},
        loggedIn: !!st.loggedIn,
        legacyKey: !!st.legacyKey,
        error: String(st.error || ""),
    };
}

function cleanStats(s) {
    s = s || {};
    const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    return {
        width: num(s.width),
        height: num(s.height),
        fps: num(s.fps),
        droppedPct: num(s.droppedPct),
        buffer: num(s.buffer),
        bitrateKbps: num(s.bitrateKbps),
        paused: !!s.paused,
    };
}

// Messages from hook.js. Page scripts can post these too, so values are
// cleaned and only ever shown in the popup or the badge.
function onPageMessage(e) {
    if (e.source !== window || !e.data) return;
    const kind = e.data.__tw2k;
    if (kind !== "status" && kind !== "stats" && kind !== "cleared") return;

    // The extension was turned off or reloaded while this page stayed open:
    // this script has lost its connection to it, so stop listening.
    if (!extensionAlive()) {
        window.removeEventListener("message", onPageMessage);
        return;
    }

    hookSeen = true;

    if (kind === "stats") {
        latestStats = e.data.stats ? cleanStats(e.data.stats) : null;
        latestStatsAt = Date.now();
        return;
    }

    try {
        if (kind === "cleared") {
            // The tab left the stream: drop the status and reset the badge.
            latestStatus = null;
            chrome.runtime.sendMessage({ action: "cleared" }).catch(() => {});
            return;
        }

        latestStatus = cleanStatus(e.data.status);
        // Remember an old relay, so the popup offers the update.
        if (latestStatus.legacyKey) chrome.storage.local.set({ relayLegacy: true }).catch(() => {});
        chrome.runtime.sendMessage({ action: "status", ...latestStatus }).catch(() => {});
    } catch {
        // "Extension context invalidated" is thrown synchronously in some cases.
        window.removeEventListener("message", onPageMessage);
    }
}

window.addEventListener("message", onPageMessage);

// The popup asks the active tab what is playing.
if (extensionAlive()) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg || msg.action !== "getPlayback") return;
        const fresh = Date.now() - latestStatsAt < 6000;
        sendResponse({ status: latestStatus, stats: fresh ? latestStats : null, hook: hookSeen });
    });
}

// If hook.js is already running in this page (we were injected later),
// ask it for the status it reported before we were here.
window.postMessage({ __tw2k: "resend" }, location.origin);
})();
