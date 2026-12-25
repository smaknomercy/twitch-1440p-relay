// ============================================================
// Twitch 1440p Relay — setup page
// ============================================================
// Steps: intro → deploy through the Cloudflare API (or an existing
// relay) → done. Opened on install, from the popup, and with #update
// when the relay is older than the one this extension ships.
// ============================================================

const $ = (id) => document.getElementById(id);

const CF_ORIGINS = ["https://api.cloudflare.com/*", "https://*.workers.dev/*"];
const STEP_LABELS = {
    token: "Token",
    account: "Account",
    subdomain: "workers.dev",
    upload: "Upload relay",
    route: "Public address",
    live: "Relay answers",
    placement: "Twitch sees",
};
const ICONS = { run: "…", ok: "✓", warn: "!", fail: "✕" };

const mode = location.hash.replace("#", ""); // "", "update", "manual"
let current = null; // stored settings

// ---------------- Navigation ----------------

function show(step) {
    for (const id of ["step-intro", "step-deploy", "step-manual", "step-done"]) {
        $(id).hidden = id !== step;
    }
    const n = { "step-intro": 1, "step-deploy": 2, "step-manual": 2, "step-done": 3 }[step];
    $("step-label").textContent =
        mode === "update" ? "Update" : mode === "manual" ? "Change relay" : `Step ${n} of 3`;
    window.scrollTo(0, 0);
    const h1 = document.querySelector(`#${step} h1`);
    if (h1) {
        h1.tabIndex = -1;
        h1.focus({ preventScroll: true });
    }
}

// ---------------- Browser checks (Login, HEVC) ----------------

async function browserChecks() {
    const [loggedIn, hevc] = [await TW2KUI.twitchLoggedIn(), TW2K.canPlayHevc()];
    return { loggedIn, hevc };
}

// text: { bold, rest, link: { label, href } }
function setNeed(dotId, textId, ok, text) {
    $(dotId).className = "dot " + (ok ? "ok" : "warn");
    const b = document.createElement("b");
    b.textContent = text.bold;
    const parts = [b, " " + text.rest];
    if (text.link) {
        const a = document.createElement("a");
        a.href = text.link.href;
        a.target = "_blank";
        a.rel = "noreferrer";
        a.textContent = text.link.label;
        parts.push(" ", a);
    }
    $(textId).replaceChildren(...parts);
}

async function renderIntro() {
    const { loggedIn, hevc } = await browserChecks();
    TW2KUI.renderChain($("intro-chain"), {
        Relay: "pending",
        Key: "pending",
        Region: "pending",
        Login: loggedIn ? "ok" : "warn",
        HEVC: hevc ? "ok" : "warn",
    });
    $("intro-chain-note").textContent = loggedIn && hevc ? "This browser is ready" : "Fix the yellow links first";
    setNeed(
        "need-login",
        "need-login-text",
        loggedIn,
        loggedIn
            ? { bold: "Signed in to Twitch", rest: "in this browser." }
            : {
                  bold: "Sign in to Twitch",
                  rest: "in this browser. Twitch gives 1440p only to signed-in viewers.",
                  link: { label: "Sign in", href: "https://www.twitch.tv/login" },
              }
    );
    setNeed(
        "need-hevc",
        "need-hevc-text",
        hevc,
        hevc
            ? { bold: "HEVC playback", rest: "works in this browser." }
            : {
                  bold: "This browser can't play HEVC,",
                  rest: TW2K.isFirefox()
                      ? "which Twitch uses for 1440p. Firefox needs hardware decoding for it: update Firefox and keep hardware acceleration on in Settings › General › Performance."
                      : "which Twitch uses for 1440p. In Chrome, turn on “Use graphics acceleration when available” in Settings › System and restart.",
              }
    );
}

// ---------------- Deploy ----------------

function resetProgress() {
    $("progress").replaceChildren();
    $("progress").hidden = false;
    $("deploy-error").hidden = true;
}

function logStep(step, state, detail = "") {
    let li = $("progress").querySelector(`li[data-step="${step}"]`);
    if (!li) {
        li = document.createElement("li");
        li.dataset.step = step;
        const icon = document.createElement("span");
        icon.className = "p-icon";
        const label = document.createElement("span");
        label.textContent = STEP_LABELS[step] || step;
        const det = document.createElement("span");
        det.className = "p-detail";
        li.append(icon, label, det);
        $("progress").append(li);
    }
    li.className = state;
    li.querySelector(".p-icon").textContent = ICONS[state] || "";
    if (detail || state !== "run") li.querySelector(".p-detail").textContent = detail;
}

function deployError(message) {
    $("deploy-error").textContent = message;
    $("deploy-error").hidden = false;
    for (const li of $("progress").querySelectorAll("li.run")) {
        li.className = "fail";
        li.querySelector(".p-icon").textContent = ICONS.fail;
    }
}

// Worker name the person agreed to replace, after the "already exists" warning.
let replaceWorker = "";

async function onDeploy() {
    const token = $("token").value.trim();
    const scriptName = $("worker-name").value.trim().toLowerCase();
    $("token").classList.toggle("invalid", !token);
    $("deploy-error").hidden = true;
    if (!token) {
        $("deploy-error").textContent = "Paste a Cloudflare token first: step 1 creates one.";
        $("deploy-error").hidden = false;
        return $("token").focus();
    }

    if (current && token === current.relayKey) {
        $("token").classList.add("invalid");
        $("deploy-error").textContent = "This is your relay key, not a Cloudflare token. Step 1 creates the token.";
        $("deploy-error").hidden = false;
        return $("token").focus();
    }

    // Ask for Cloudflare and workers.dev access only now, on this click.
    let granted = false;
    try {
        granted = await chrome.permissions.request({ origins: CF_ORIGINS });
    } catch {}
    if (!granted) {
        $("progress").hidden = true;
        $("deploy-error").textContent = "The extension needs access to api.cloudflare.com and workers.dev to deploy. Click Deploy again and allow it.";
        $("deploy-error").hidden = false;
        return;
    }

    $("deploy").disabled = true;
    try {
        // Several accounts: let the person pick before anything is uploaded.
        if ($("account-field").hidden) {
            const accounts = await TW2KDeploy.listAccounts({ token });
            if (accounts.length > 1) {
                $("account").replaceChildren(
                    ...accounts.map((a) => {
                        const o = document.createElement("option");
                        o.value = a.id;
                        o.textContent = a.name;
                        return o;
                    })
                );
                $("account-field").hidden = false;
                document.querySelector(".advanced").open = true;
                $("deploy-error").textContent = "This token can reach several Cloudflare accounts. Choose one under Advanced, then deploy.";
                $("deploy-error").hidden = false;
                $("account").focus();
                return;
            }
        }

        resetProgress();
        const workerSource = await (await fetch(chrome.runtime.getURL("relay-worker.js"))).text();
        const res = await TW2KDeploy.deployRelay({
            token,
            workerSource,
            scriptName,
            relayKey: mode === "update" && current && current.relayKey ? current.relayKey : undefined,
            replace: replaceWorker === scriptName,
            accountId: $("account-field").hidden ? undefined : $("account").value,
            log: logStep,
        });

        await chrome.storage.local.set({ relayUrl: res.relayUrl, relayKey: res.relayKey, enabled: true, relayLegacy: false });
        $("token").value = "";
        await renderDone({ geoLimited: res.geoLimited, live: res.live, version: res.version });
    } catch (err) {
        if (err.workerExists) {
            deployError(
                `${err.message} If it's your relay, go back and choose “I already have a relay”: its key is in the popup of the other browser, under ⚙️. ` +
                    "Replacing it makes a new key, and your other browsers stop working until you enter that key there."
            );
            replaceWorker = scriptName;
            $("deploy").textContent = "Replace it";
        } else {
            deployError(String(err.message || err));
        }
    } finally {
        $("deploy").disabled = false;
    }
}

// ---------------- Manual ----------------

async function onManualSave() {
    $("manual-error").hidden = true;
    const { url, key: keyFromUrl } = TW2K.splitUrl($("manual-url").value);
    const key = $("manual-key").value.trim() || keyFromUrl;
    $("manual-url").value = url;
    $("manual-key").value = key;
    try {
        new URL(url);
    } catch {
        $("manual-url").classList.add("invalid");
        return $("manual-url").focus();
    }
    if (!key) {
        $("manual-key").classList.add("invalid");
        return $("manual-key").focus();
    }

    // Firefox applies CORS to extension pages unless they have access to the
    // site; relays before 4.1.0 don't allow moz-extension:// origins.
    if (TW2K.isFirefox() && /\.workers\.dev$/.test(new URL(url).hostname)) {
        try {
            await chrome.permissions.request({ origins: ["https://*.workers.dev/*"] });
        } catch {}
    }

    $("manual-save").disabled = true;
    try {
        const auth = await TW2KUI.twitchAuth();
        const r = await TW2K.callRelay(url, key, { type: "check", channel: "twitch", auth });
        if (r.status === 403) throw new Error("The relay answered, but the key doesn't match its RELAY_KEY.");
        if (r.status === 503) throw new Error("The relay has no usable RELAY_KEY set. Set one with: npx wrangler secret put RELAY_KEY");
        if (!r.ok) throw new Error(`The relay answered with an error (${r.status}).`);
        const status = await r.json();
        await chrome.storage.local.set({ relayUrl: url, relayKey: key, enabled: true });
        await renderDone({ geoLimited: TW2K.relayGeoLimited(status.token_check), live: true, version: status.version, manual: true });
    } catch (err) {
        $("manual-error").textContent = err instanceof TypeError ? "Can't reach this address. Check the URL." : String(err.message || err);
        $("manual-error").hidden = false;
    } finally {
        $("manual-save").disabled = false;
    }
}

// ---------------- Done ----------------

async function renderDone({ geoLimited, live, version, manual = false }) {
    const { loggedIn, hevc } = await browserChecks();

    TW2KUI.renderChain($("done-chain"), {
        Relay: live ? "ok" : "warn",
        Key: live ? "ok" : "pending",
        Region: !live || geoLimited == null ? "pending" : geoLimited ? "bad" : "ok",
        Login: loggedIn ? "ok" : "warn",
        HEVC: hevc ? "ok" : "warn",
    });
    $("done-chain-note").textContent = live ? `Relay ${version || ""}`.trim() : "";

    const hints = [];
    if (!live) hints.push("The relay was deployed but isn't answering yet. New workers.dev addresses can take a few minutes. Open the popup and press Test later.");
    if (live && geoLimited)
        hints.push(
            "Twitch caps 1440p where this relay runs. Deploy it from here or with Wrangler: both pin the relay to the US, where Twitch doesn't cap it."
        );
    if (!loggedIn) hints.push("Sign in to Twitch in this browser: 1440p is only for signed-in viewers.");
    if (!hevc)
        hints.push(
            TW2K.isFirefox()
                ? "Keep hardware acceleration on in Firefox (Settings › General › Performance) and update Firefox, so it can play HEVC."
                : "Turn on graphics acceleration in Chrome (Settings › System) and restart, so the browser can play HEVC."
        );
    $("done-hint").textContent = hints.join(" ");
    $("done-hint").hidden = hints.length === 0;

    const allGood = live && geoLimited !== true && loggedIn && hevc;
    $("done-title").textContent = mode === "update" ? "Relay updated" : allGood ? "Relay ready" : "Almost there";
    $("done-token-note").hidden = manual;
    show("step-done");
}

// ---------------- Start ----------------

async function init() {
    current = await TW2K.load();
    $("token-link").href = TW2KDeploy.TOKEN_TEMPLATE_URL;

    $("start-deploy").addEventListener("click", () => show("step-deploy"));
    $("start-manual").addEventListener("click", () => show("step-manual"));
    $("back-intro").addEventListener("click", () => show("step-intro"));
    $("manual-back").addEventListener("click", () => show("step-intro"));
    $("deploy").addEventListener("click", onDeploy);
    $("manual-save").addEventListener("click", onManualSave);
    for (const id of ["token", "manual-url", "manual-key"]) {
        $(id).addEventListener("input", () => {
            $(id).classList.remove("invalid");
            if (id === "token") $("deploy-error").hidden = true;
        });
    }
    // Another name or account: ask again before replacing anything.
    for (const id of ["worker-name", "account"]) {
        $(id).addEventListener("input", () => {
            replaceWorker = "";
            $("deploy").textContent = "Deploy relay";
        });
    }

    await renderIntro();

    if (mode === "update" && current.relayUrl) {
        const parsed = TW2KDeploy.parseWorkersUrl(current.relayUrl);
        if (parsed) $("worker-name").value = parsed.scriptName;
        $("deploy-title").textContent = "Update your relay";
        $("deploy-lead").textContent =
            `Paste a Cloudflare token and the relay is redeployed in place as version ${TW2K.RELAY_VERSION}: same address, same key.`;
        $("back-intro").hidden = true;
        show("step-deploy");
    } else if (mode === "manual") {
        // Prefill the current relay, so changing just the URL or the key is one edit.
        $("manual-url").value = current.relayUrl || "";
        $("manual-key").value = current.relayKey || "";
        $("manual-back").hidden = true;
        show("step-manual");
    } else {
        show("step-intro");
    }
}

init();
