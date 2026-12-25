// ============================================================
// Twitch 1440p Relay — background service worker
// ============================================================
// - Opens the setup page after a fresh install.
// - Toolbar badge: nothing when off; per tab it shows the best quality
//   the current stream offers ("2K", "1080", "ERR").
// ============================================================

// Chrome: service worker, loads config.js here. Firefox: event page, the
// manifest lists config.js before this file.
if (typeof importScripts === "function") importScripts("config.js");

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
    await refreshBadge();
    if (reason === "install") {
        const { relayUrl } = await TW2K.load();
        if (!relayUrl) chrome.tabs.create({ url: chrome.runtime.getURL("setup.html") });
    }
});
chrome.runtime.onStartup.addListener(refreshBadge);

// Twitch tabs that were open while the extension was off or being updated
// have no bridge.js; hook.js keeps working in them, so reattach the bridge.
async function attachOpenTabs() {
    try {
        const tabs = await chrome.tabs.query({ url: TW2K.TWITCH_ORIGINS });
        await Promise.all(tabs.map((t) => TW2K.attachBridge(t.id)));
    } catch {}
}
chrome.runtime.onInstalled.addListener(attachOpenTabs);
attachOpenTabs();

// Firefox picks black text on these colors by itself; Chrome uses white.
chrome.action.setBadgeTextColor?.({ color: "#ffffff" });

async function refreshBadge() {
    const { enabled, relayUrl } = await TW2K.load();
    chrome.action.setBadgeText({ text: enabled && relayUrl ? "" : relayUrl ? "OFF" : "SET" });
    chrome.action.setBadgeBackgroundColor({ color: "#3a3a3e" });
}

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && ("enabled" in changes || "relayUrl" in changes)) refreshBadge();
});

// ---- Per-tab status from bridge.js ----

// Firefox fits only three characters in a badge, so "1080" becomes "HD" there.
const FULL_HD_BADGE = TW2K.isFirefox() ? "HD" : "1080";
const RES_BADGE = { ULTRA_HD: "4K", QUAD_HD: "2K", FULL_HD: FULL_HD_BADGE };

function heightBadge(h) {
    if (h >= 2160) return "4K";
    if (h >= 1440) return "2K";
    return h === 1080 ? FULL_HD_BADGE : String(h);
}

chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!sender.tab?.id) return;
    const tabId = sender.tab.id;

    // The tab left the stream: back to the extension-wide badge.
    if (msg?.action === "cleared") {
        TW2K.load().then(({ enabled, relayUrl }) => {
            chrome.action.setBadgeText({ tabId, text: enabled && relayUrl ? "" : relayUrl ? "OFF" : "SET" });
            chrome.action.setBadgeBackgroundColor({ tabId, color: "#3a3a3e" });
            chrome.action.setTitle({ tabId, title: "Twitch 1440p Relay" });
        });
        return;
    }
    if (msg?.action !== "status") return;

    let text, color, title;
    if (!msg.ok) {
        text = "ERR";
        color = "#E5484D";
        title = `Twitch 1440p Relay: ${msg.error || "relay error"}, playing without the relay`;
    } else {
        const unlocked = ["QUAD_HD", "ULTRA_HD"].includes(msg.maxRes);
        const allowed = RES_BADGE[msg.maxRes] || "?";
        if (unlocked) {
            // Show what this stream actually offers, not just what Twitch allows.
            text = msg.height ? heightBadge(msg.height) : allowed;
            color = "#2F8F62";
            title = msg.height
                ? `Twitch 1440p Relay: stream up to ${msg.height}p (Twitch allows up to ${allowed})`
                : `Twitch 1440p Relay: up to ${allowed} unlocked`;
        } else {
            const reasons = [...new Set(Object.values(msg.reasons || {}).flat())].join(", ");
            text = allowed;
            color = "#B7791F";
            title = `Twitch 1440p Relay: limited to ${allowed}${reasons ? ` (${reasons})` : ""}`;
        }
    }

    chrome.action.setBadgeText({ tabId, text });
    chrome.action.setBadgeBackgroundColor({ tabId, color });
    chrome.action.setTitle({ tabId, title });
});
