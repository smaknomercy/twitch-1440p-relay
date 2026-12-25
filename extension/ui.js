// ============================================================
// Twitch 1440p Relay — shared UI helpers (popup and setup page)
// ============================================================

const TW2KUI = {
    CHAIN: ["Relay", "Key", "Region", "Login", "HEVC"],

    // states: { Relay: "ok"|"warn"|"bad"|"pending", ... }
    renderChain(listEl, states) {
        listEl.replaceChildren(
            ...TW2KUI.CHAIN.map((name) => {
                const li = document.createElement("li");
                li.className = states[name] || "pending";
                const bar = document.createElement("span");
                bar.className = "bar";
                const label = document.createElement("span");
                label.className = "name";
                label.textContent = name;
                li.append(bar, label);
                const word = { ok: "working", warn: "problem", bad: "failed", pending: "not checked" }[li.className];
                li.setAttribute("aria-label", `${name}: ${word}`);
                return li;
            })
        );
    },

    async twitchLoggedIn() {
        try {
            const c = await chrome.cookies.get({ url: "https://www.twitch.tv", name: "auth-token" });
            return !!(c && c.value);
        } catch {
            return false;
        }
    },

    async twitchAuth() {
        try {
            const c = await chrome.cookies.get({ url: "https://www.twitch.tv", name: "auth-token" });
            return c && c.value ? "OAuth " + decodeURIComponent(c.value) : "";
        } catch {
            return "";
        }
    },
};
