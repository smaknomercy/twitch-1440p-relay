// ============================================================
// Twitch 1440p Relay — popup
// ============================================================

const $ = (id) => document.getElementById(id);

const state = {
    settings: null,
    check: null,
    checkError: null,
    tab: null,
    onTwitch: false,
    playback: null,
    hevc: TW2K.canPlayHevc(),
    toggledNow: false,
    mobile: false, // m.twitch.tv
    hostAccess: true,
    firefox: TW2K.isFirefox(),
};

// One of them is enough: ask for the site of the current tab.
const twitchOrigins = () => [TW2K.TWITCH_ORIGINS[state.mobile ? 1 : 0]];

function openPage(url) {
    chrome.tabs.create({ url });
    window.close();
}

const setupUrl = (hash = "") => chrome.runtime.getURL("setup.html") + hash;

// ---------------- Views ----------------

function showView(name) {
    for (const v of ["setup", "main", "settings"]) $(`view-${v}`).hidden = v !== name;
    $("settings-btn").hidden = name !== "main";
    $("back-btn").hidden = name !== "settings";
}

function render() {
    const s = state.settings;
    if (!s || !s.relayUrl || !s.relayKey) {
        showView("setup");
        return;
    }
    if (!$("view-settings").hidden) return;
    showView("main");

    const d = TW2KDiagnose.diagnose(state);

    // Status line
    let tone = d.tone;
    let text = d.status;
    if (state.toggledNow && state.onTwitch) {
        tone = "neutral";
        text = s.enabled ? "Reload the stream to use the relay" : "Reload the stream to turn the relay off";
    }
    $("status-dot").className = "dot " + ({ ok: "ok", warn: "warn", bad: "bad" }[tone] || "");
    $("status-text").textContent = text || "Checking…";

    // Figure
    $("figure").hidden = !d.figure;
    if (d.figure) {
        $("figure-main").textContent = d.figure.main;
        $("figure-rest").textContent = d.figure.rest;
        $("figure-meta").textContent = d.figure.meta;
    }
    $("frames").hidden = !d.showFrames || state.toggledNow;

    // Fix
    $("fix").hidden = !d.fix || state.toggledNow;
    if (d.fix) {
        $("fix-text").textContent = d.fix.text;
        $("fix-detail").hidden = !d.fix.detail;
        $("fix-detail").textContent = d.fix.detail || "";
        $("fix-action").hidden = !d.fix.action;
        if (d.fix.action) {
            $("fix-action").textContent = d.fix.action.label;
            $("fix-action").dataset.kind = d.fix.action.kind;
        }
    }

    // Update banner
    $("update").hidden = !d.update;
    if (d.update) $("update-text").textContent = `Relay update: ${d.update.from} → ${d.update.to}`;

    // Chain
    TW2KUI.renderChain($("chain"), d.chain || {});
    const egress = state.check && state.check.egress;
    $("chain-note").textContent = egress && egress.country ? [egress.city, egress.country].filter(Boolean).join(", ") : "";

    // Toggle
    $("toggle").setAttribute("aria-checked", String(!!s.enabled));
}

function renderSettings() {
    const s = state.settings;
    $("s-url").value = s.relayUrl;
    $("s-key").value = s.relayKey;
    const relay = (state.check && state.check.version) || "unknown";
    $("s-version").textContent = `Relay ${relay} · extension ${chrome.runtime.getManifest().version}`;
}

// ---------------- Data ----------------

async function loadTab() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        state.tab = tab || null;
        const at = TW2K.parseTwitchUrl(tab && tab.url);
        state.onTwitch = !!at;
        state.mobile = !!(at && at.mobile);
    } catch {
        state.tab = null;
        state.onTwitch = false;
    }
}

function channelFromTab() {
    const at = TW2K.parseTwitchUrl(state.tab && state.tab.url);
    return (at && at.channel) || "twitch";
}

async function loadPlayback() {
    if (!state.onTwitch || !state.tab) {
        state.playback = null;
        return;
    }
    const ask = async () => (await chrome.tabs.sendMessage(state.tab.id, { action: "getPlayback" })) || null;
    try {
        state.playback = await ask();
    } catch {
        state.playback = null;
        // The tab stayed open while the extension was off or updated: put the
        // bridge back, give hook.js a moment to resend its status, ask again.
        if (await TW2K.attachBridge(state.tab.id)) {
            await new Promise((r) => setTimeout(r, 300));
            try {
                state.playback = await ask();
            } catch {}
        }
    }
}

async function runCheck() {
    const s = state.settings;
    try {
        const auth = await TW2KUI.twitchAuth();
        const r = await TW2K.callRelay(s.relayUrl, s.relayKey, { type: "check", channel: channelFromTab(), auth });
        if (r.ok) {
            state.check = await r.json();
            state.checkError = null;
        } else {
            state.check = null;
            state.checkError = { status: r.status };
        }
    } catch {
        state.check = null;
        state.checkError = { network: true };
    }
    state.settings = await TW2K.load(); // relayLegacy may have changed
}

// ---------------- Actions ----------------

function onFixAction() {
    const kind = $("fix-action").dataset.kind;
    if (kind === "manual") return openPage(setupUrl("#manual"));
    if (kind === "setup") return openPage(setupUrl());
    if (kind === "update") return openPage(setupUrl("#update"));
    if (kind === "login") return openPage("https://www.twitch.tv/login");
    if (kind === "chrome-settings") return openPage("chrome://settings/system");
    if (kind === "grant-twitch") {
        // Must be called right in the click handler.
        chrome.permissions.request({ origins: twitchOrigins() }).then((ok) => {
            state.hostAccess = !!ok;
            render();
        });
    }
}

async function onToggle() {
    const enabled = !state.settings.enabled;
    await chrome.storage.local.set({ enabled });
    state.settings.enabled = enabled;
    state.toggledNow = true;
    render();
}

// ---------------- Start ----------------

async function init() {
    $("open-setup").addEventListener("click", () => openPage(setupUrl()));
    $("toggle").addEventListener("click", onToggle);
    $("fix-action").addEventListener("click", onFixAction);
    $("update-btn").addEventListener("click", () => openPage(setupUrl("#update")));
    $("settings-btn").addEventListener("click", () => {
        renderSettings();
        showView("settings");
    });
    $("back-btn").addEventListener("click", () => {
        showView("main");
        render();
    });
    $("s-key-show").addEventListener("click", () => {
        const hidden = $("s-key").type === "password";
        $("s-key").type = hidden ? "text" : "password";
        $("s-key-show").textContent = hidden ? "Hide" : "Show";
    });
    $("s-redeploy").addEventListener("click", () => openPage(setupUrl("#update")));
    $("s-manual").addEventListener("click", () => openPage(setupUrl("#manual")));

    state.settings = await TW2K.load();
    if (!state.settings.relayUrl || !state.settings.relayKey) {
        render();
        return;
    }

    await loadTab();
    try {
        state.hostAccess = await chrome.permissions.contains({ origins: twitchOrigins() });
    } catch {}
    await loadPlayback();
    render();

    await runCheck();
    render();

    // Live stats while the popup is open
    setInterval(async () => {
        await loadPlayback();
        render();
    }, 2000);
}

init();
