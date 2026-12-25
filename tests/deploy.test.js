import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../extension/deploy.js", import.meta.url), "utf8");

function load() {
    const ctx = vm.createContext({ crypto, FormData, Blob, Response, URL, setTimeout, console });
    ctx.globalThis = ctx;
    vm.runInContext(SRC, ctx);
    return ctx.TW2KDeploy;
}

// Fake Cloudflare API plus the deployed relay on workers.dev
function fakeCloudflare({ subdomain = "me", accounts = [{ id: "acc1", name: "Me" }], egress = "US", geo = false, liveAfter = 1, workers = [] } = {}) {
    const calls = [];
    let deployed = null;
    let enabled = false;
    let liveChecks = 0;
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
    async function fetchImpl(url, opts = {}) {
        url = String(url);
        calls.push({ url, method: opts.method || "GET", headers: opts.headers, body: opts.body });
        if (url.endsWith("/user/tokens/verify")) return json({ success: true, result: { status: "active" } });
        if (url.includes("/accounts?per_page")) return json({ success: true, result: accounts });
        if (url.endsWith("/workers/subdomain"))
            return subdomain ? json({ success: true, result: { subdomain } }) : json({ success: false, errors: [{ code: 10007, message: "not found" }] }, 404);
        if (url.endsWith("/workers/scripts")) return json({ success: true, result: workers.map((id) => ({ id })) });
        if (opts.method === "PUT") {
            const meta = JSON.parse(await opts.body.get("metadata").text());
            deployed = { meta, code: await opts.body.get("worker.js").text() };
            return json({ success: true, result: { placement: { mode: "targeted" } } });
        }
        if (url.endsWith("/subdomain") && opts.method === "POST") {
            enabled = JSON.parse(opts.body).enabled;
            return json({ success: true, result: { enabled } });
        }
        if (url.startsWith(`https://relay.${subdomain}.workers.dev/`)) {
            liveChecks++;
            if (!enabled || !deployed || liveChecks < liveAfter) throw new TypeError("fetch failed");
            const body = JSON.parse(opts.body);
            const secret = deployed.meta.bindings.find((b) => b.name === "RELAY_KEY").text;
            if (body.key !== secret) return json({ error: "Forbidden" }, 403);
            const reasons = geo ? { QUAD_HD: ["AUTHZ_GEO", "AUTHZ_NOT_LOGGED_IN"] } : { QUAD_HD: ["AUTHZ_NOT_LOGGED_IN"] };
            return json({ status: "running", version: "4.0.0", egress: { country: egress, city: "Ashburn" }, token_check: { maximum_resolution: "FULL_HD", maximum_resolution_reasons: reasons, logged_in: false } });
        }
        throw new Error("unexpected " + url);
    }
    return { fetchImpl, calls, get deployed() { return deployed; } };
}

const noSleep = async () => {};

test("deploys with the secret, US placement and workers.dev URL", async () => {
    const D = load();
    const cf = fakeCloudflare({ liveAfter: 3 });
    const log = [];
    const res = await D.deployRelay({ token: "T", workerSource: "export default {}", scriptName: "relay", log: (...a) => log.push(a), fetchImpl: cf.fetchImpl, sleep: noSleep });
    assert.equal(res.live, true);
    assert.equal(res.egressCountry, "US");
    assert.equal(res.relayUrl, "https://relay.me.workers.dev/");
    assert.match(res.relayKey, /^[0-9a-f]{32}$/);
    assert.deepEqual({ ...cf.deployed.meta.placement }, { region: "aws:us-east-1" });
    assert.equal(cf.deployed.meta.main_module, "worker.js");
    for (const c of cf.calls) {
        if (c.url.includes("workers.dev/")) {
            assert.equal(c.headers, undefined, "the Cloudflare token never goes to the relay");
            assert.ok(!c.url.includes("key="), "the relay key never goes in the URL");
        } else {
            assert.equal(c.headers.Authorization, "Bearer T");
        }
    }
    assert.ok(!JSON.stringify(log).includes(res.relayKey), "the key is not logged");
});

test("an update keeps the existing key", async () => {
    const D = load();
    const cf = fakeCloudflare();
    const res = await D.deployRelay({ token: "T", workerSource: "x", scriptName: "relay", relayKey: "existing-key-1234567890", fetchImpl: cf.fetchImpl, sleep: noSleep });
    assert.equal(res.relayKey, "existing-key-1234567890");
    assert.equal(cf.deployed.meta.bindings[0].text, "existing-key-1234567890");
});

test("reports a relay where Twitch caps quality", async () => {
    const D = load();
    const cf = fakeCloudflare({ egress: "UA", geo: true });
    const log = [];
    const res = await D.deployRelay({ token: "T", workerSource: "x", scriptName: "relay", log: (...a) => log.push(a), fetchImpl: cf.fetchImpl, sleep: noSleep });
    assert.equal(res.geoLimited, true);
    assert.deepEqual(log.at(-1).slice(0, 2), ["placement", "fail"]);
});

test("a relay outside the US without a geo cap passes (issue #1)", async () => {
    const D = load();
    const cf = fakeCloudflare({ egress: "DE" });
    const log = [];
    const res = await D.deployRelay({ token: "T", workerSource: "x", scriptName: "relay", log: (...a) => log.push(a), fetchImpl: cf.fetchImpl, sleep: noSleep });
    assert.equal(res.geoLimited, false);
    assert.deepEqual(log.at(-1).slice(0, 2), ["placement", "ok"]);
});

test("explains a missing workers.dev subdomain and a token without access", async () => {
    const D = load();
    await assert.rejects(
        D.deployRelay({ token: "T", workerSource: "x", scriptName: "relay", fetchImpl: fakeCloudflare({ subdomain: "" }).fetchImpl, sleep: noSleep }),
        /no workers\.dev subdomain/
    );
    await assert.rejects(
        D.deployRelay({ token: "T", workerSource: "x", scriptName: "relay", fetchImpl: fakeCloudflare({ accounts: [] }).fetchImpl, sleep: noSleep }),
        /Workers Scripts › Edit/
    );
});

test("rejects bad Worker names before calling Cloudflare", async () => {
    const D = load();
    const cf = fakeCloudflare();
    await assert.rejects(D.deployRelay({ token: "T", workerSource: "x", scriptName: "Bad Name", fetchImpl: cf.fetchImpl }), /Worker name/);
    assert.equal(cf.calls.length, 0);
});

test("parses workers.dev URLs and builds the token template link", () => {
    const D = load();
    assert.deepEqual({ ...D.parseWorkersUrl("https://twitch-relay.me.workers.dev/") }, { scriptName: "twitch-relay", subdomain: "me" });
    assert.equal(D.parseWorkersUrl("https://relay.example.com/"), null);
    const u = new URL(D.TOKEN_TEMPLATE_URL);
    assert.deepEqual(JSON.parse(u.searchParams.get("permissionGroupKeys")), [{ key: "workers_scripts", type: "edit" }]);
});

test("a token Cloudflare doesn't accept is explained, with the original code", async () => {
    const D = load();
    const fetchImpl = async () =>
        new Response(JSON.stringify({ success: false, errors: [{ code: 6003, message: "Invalid request headers" }] }), { status: 400 });
    await assert.rejects(D.listAccounts({ token: "T", fetchImpl }), /didn't accept this token.*6003/);
});

test("an existing Worker isn't replaced silently: its key would change", async () => {
    const D = load();
    const deploy = (extra) => {
        const cf = fakeCloudflare({ workers: ["relay"] });
        return { cf, done: D.deployRelay({ token: "T", workerSource: "x", scriptName: "relay", fetchImpl: cf.fetchImpl, sleep: noSleep, ...extra }) };
    };
    const first = deploy();
    await assert.rejects(first.done, (e) => e.workerExists === true);
    assert.equal(first.cf.deployed, null, "nothing uploaded");

    // Confirmed, or an update that keeps the key: goes through.
    assert.equal((await deploy({ replace: true }).done).live, true);
    assert.equal((await deploy({ relayKey: "existing-key-1234567890" }).done).relayKey, "existing-key-1234567890");
});
