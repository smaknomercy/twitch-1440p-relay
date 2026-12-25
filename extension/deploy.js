// ============================================================
// Twitch 1440p Relay — deploy the relay through the Cloudflare API
// ============================================================
// Does what `wrangler deploy` + `wrangler secret put` do, from the
// setup page: uploads relay-worker.js with the RELAY_KEY secret and a
// US placement hint, enables its workers.dev URL and waits until it
// answers. The Cloudflare API token is only kept in memory.
// ============================================================

const TW2KDeploy = (() => {
    const CF_API = "https://api.cloudflare.com/client/v4";
    const PLACEMENT_REGION = "aws:us-east-1";
    const COMPATIBILITY_DATE = "2026-11-01";
    const SCRIPT_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

    // Template link that opens Cloudflare's token form with
    // Workers Scripts: Edit already selected.
    const TOKEN_TEMPLATE_URL =
        "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=" +
        encodeURIComponent(JSON.stringify([{ key: "workers_scripts", type: "edit" }])) +
        "&accountId=%2A&zoneId=all&name=" +
        encodeURIComponent("Twitch 1440p Relay");

    // Cloudflare's codes for a malformed, unknown or expired token.
    const BAD_TOKEN_CODES = [1000, 6003, 6111, 9109];

    class CloudflareError extends Error {
        constructor(step, status, errors) {
            const text = (errors || []).map((e) => `${e.code}: ${e.message}`).join("; ") || `HTTP ${status}`;
            const badToken = (errors || []).some((e) => BAD_TOKEN_CODES.includes(e.code));
            super(
                badToken
                    ? `Cloudflare didn't accept this token. Copy it again, or create a new one in step 1. (${text})`
                    : `${step} failed: ${text}`
            );
            this.step = step;
            this.status = status;
        }
    }

    // A Worker with this name is already there, and deploying without its key
    // would lock out every browser that uses it.
    class WorkerExistsError extends Error {
        constructor(scriptName) {
            super(`A Worker named "${scriptName}" already exists in this Cloudflare account.`);
            this.workerExists = true;
        }
    }

    function randomKey(bytes = 16) {
        const buf = new Uint8Array(bytes);
        crypto.getRandomValues(buf);
        return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
    }

    // "https://twitch-relay.me.workers.dev/" → { scriptName, subdomain }
    function parseWorkersUrl(url) {
        try {
            const host = new URL(url).hostname;
            const m = host.match(/^([a-z0-9-]+)\.([a-z0-9-]+)\.workers\.dev$/);
            return m ? { scriptName: m[1], subdomain: m[2] } : null;
        } catch {
            return null;
        }
    }

    function makeApi(token, fetchImpl) {
        return async function api(step, method, path, { json, body, allowFail = false } = {}) {
            const headers = { Authorization: `Bearer ${token}` };
            let payload = body;
            if (json !== undefined) {
                headers["Content-Type"] = "application/json";
                payload = JSON.stringify(json);
            }
            const resp = await fetchImpl(CF_API + path, { method, headers, body: payload });
            let data = null;
            try {
                data = await resp.json();
            } catch {}
            if (!resp.ok || (data && data.success === false)) {
                if (allowFail) return { ok: false, status: resp.status, data };
                throw new CloudflareError(step, resp.status, data && data.errors);
            }
            return { ok: true, status: resp.status, data };
        };
    }

    function buildUploadForm(workerSource, relayKey) {
        const metadata = {
            main_module: "worker.js",
            compatibility_date: COMPATIBILITY_DATE,
            bindings: [{ type: "secret_text", name: "RELAY_KEY", text: relayKey }],
            placement: { region: PLACEMENT_REGION },
        };
        const form = new FormData();
        form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
        form.append("worker.js", new Blob([workerSource], { type: "application/javascript+module" }), "worker.js");
        return form;
    }

    async function listAccounts({ token, fetchImpl = fetch }) {
        const api = makeApi(token, fetchImpl);
        return (await api("List accounts", "GET", "/accounts?per_page=50")).data.result || [];
    }

    /**
     * Deploy (or update) the relay.
     * log(step, state, detail) — state: "run" | "ok" | "warn" | "fail"
     * Steps: token, account, subdomain, upload, route, live, placement
     * relayKey: keep an existing key (update); a new one is made otherwise.
     * replace: go on even if the Worker exists and its key will change.
     */
    async function deployRelay({
        token,
        workerSource,
        scriptName = "twitch-relay",
        relayKey,
        replace = false,
        accountId,
        log = () => {},
        fetchImpl = fetch,
        sleep,
        waitSeconds = 90,
    }) {
        if (!SCRIPT_NAME_RE.test(scriptName)) throw new Error("Worker name: lowercase letters, digits and dashes only");
        const api = makeApi(token, fetchImpl);
        const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));

        log("token", "run");
        const verify = await api("Token check", "GET", "/user/tokens/verify", { allowFail: true });
        log("token", "ok", verify.ok ? "Valid" : "Account token");

        log("account", "run");
        const accounts = (await api("List accounts", "GET", "/accounts?per_page=50")).data.result || [];
        if (!accounts.length) {
            throw new Error("This token can't see any account. It needs Account › Workers Scripts › Edit.");
        }
        const account = accountId ? accounts.find((a) => a.id === accountId) : accounts[0];
        if (!account) throw new Error("The chosen account isn't available to this token.");
        log("account", "ok", account.name);

        log("subdomain", "run");
        const sub = await api("workers.dev subdomain", "GET", `/accounts/${account.id}/workers/subdomain`, { allowFail: true });
        const subdomain = sub.ok && sub.data && sub.data.result && sub.data.result.subdomain;
        if (!subdomain) {
            throw new Error(
                "This Cloudflare account has no workers.dev subdomain yet. Open Workers & Pages in the Cloudflare dashboard once, then try again."
            );
        }
        log("subdomain", "ok", `${subdomain}.workers.dev`);

        log("upload", "run");
        if (!relayKey && !replace) {
            // If the list can't be read, deploy as before.
            const list = await api("List Workers", "GET", `/accounts/${account.id}/workers/scripts`, { allowFail: true });
            const scripts = (list.ok && list.data && list.data.result) || [];
            if (scripts.some((w) => w.id === scriptName)) throw new WorkerExistsError(scriptName);
        }
        const key = relayKey || randomKey();
        const up = await api("Upload relay", "PUT", `/accounts/${account.id}/workers/scripts/${scriptName}`, {
            body: buildUploadForm(workerSource, key),
        });
        const placement = up.data && up.data.result && up.data.result.placement;
        log("upload", "ok", placement ? "US placement set" : "Uploaded");

        log("route", "run");
        await api("Enable workers.dev", "POST", `/accounts/${account.id}/workers/scripts/${scriptName}/subdomain`, {
            json: { enabled: true, previews_enabled: false },
        });
        const relayUrl = `https://${scriptName}.${subdomain}.workers.dev/`;
        log("route", "ok", relayUrl);

        log("live", "run", "A new address can take a minute");
        const deadline = Date.now() + waitSeconds * 1000;
        let status = null;
        while (Date.now() < deadline) {
            try {
                const r = await fetchImpl(relayUrl, {
                    method: "POST",
                    cache: "no-store",
                    body: JSON.stringify({ type: "check", key, channel: "twitch" }),
                });
                if (r.ok) {
                    status = await r.json();
                    break;
                }
            } catch {}
            await wait(3000);
        }
        if (!status) {
            log("live", "fail", "No answer yet");
            return { relayUrl, relayKey: key, accountId: account.id, live: false };
        }
        log("live", "ok", `Relay ${status.version}`);

        // What matters is whether Twitch caps quality where the relay runs,
        // not the country: an anonymous token lists AUTHZ_GEO if it does.
        const country = status.egress && status.egress.country;
        const where = [status.egress && status.egress.city, country].filter(Boolean).join(", ") || "unknown";
        const reasons = Object.values((status.token_check && status.token_check.maximum_resolution_reasons) || {}).flat();
        const geoLimited = reasons.includes("AUTHZ_GEO");
        log("placement", geoLimited ? "fail" : "ok", geoLimited ? `${where}: Twitch caps quality here` : where);

        return {
            relayUrl,
            relayKey: key,
            accountId: account.id,
            live: true,
            egressCountry: country,
            geoLimited,
            version: status.version,
        };
    }

    return { deployRelay, listAccounts, parseWorkersUrl, randomKey, buildUploadForm, TOKEN_TEMPLATE_URL, PLACEMENT_REGION };
})();

globalThis.TW2KDeploy = TW2KDeploy;
