// ============================================================
// Twitch 1440p Relay — bridge (isolated world, document_start)
// ============================================================
// Reads settings from chrome.storage and exposes the full relay
// URL to hook.js (MAIN world, no chrome.* access) via a data
// attribute on <html>.
// ============================================================

TW2K.load().then(({ enabled, relayUrl, relayKey }) => {
    const root = document.documentElement;
    if (enabled && relayUrl && relayKey) {
        try {
            root.dataset.tw2kProxy = TW2K.buildUrl(relayUrl, relayKey);
            return;
        } catch {
            // invalid URL in settings — treat as disabled
        }
    }
    delete root.dataset.tw2kProxy;
});

// Forward playback status from hook.js to the background (toolbar badge).
function forwardStatus(e) {
    if (e.source !== window || !e.data || e.data.__tw2k !== "status") return;

    // The extension was turned off or reloaded while this page stayed open:
    // this script has lost its connection to it, so stop listening.
    if (!globalThis.chrome || !chrome.runtime || !chrome.runtime.id) {
        window.removeEventListener("message", forwardStatus);
        return;
    }

    const st = e.data.status || {};
    try {
        chrome.runtime
            .sendMessage({
                action: "status",
                ok: !!st.ok,
                maxRes: String(st.maxRes || ""),
                height: Number(st.height) || 0,
                reasons: st.reasons && typeof st.reasons === "object" ? st.reasons : {},
                error: String(st.error || ""),
            })
            .catch(() => {});
    } catch {
        // "Extension context invalidated" is thrown synchronously in some cases.
        window.removeEventListener("message", forwardStatus);
    }
}

window.addEventListener("message", forwardStatus);
