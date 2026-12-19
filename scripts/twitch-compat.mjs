// Nightly check that Twitch still works the way the relay expects.
// Runs the real relay code (relay/worker.js) against live Twitch:
//   1. find a live channel,
//   2. ask the relay for a check (token from Twitch GQL, where Twitch sees us),
//   3. ask the relay for that channel's master playlist.
// Prints a Markdown report; exits with 1 when something looks broken.
//
//   node scripts/twitch-compat.mjs
import relay from "../relay/worker.js";

const CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const KEY = "compat-check-key-0123456789";
const ENV = { RELAY_KEY: KEY };

async function findLiveChannel(fetchImpl) {
    const r = await fetchImpl("https://gql.twitch.tv/gql", {
        method: "POST",
        headers: { "Client-ID": CLIENT_ID, "Content-Type": "text/plain; charset=UTF-8" },
        body: JSON.stringify({ query: "query { streams(first: 10) { edges { node { broadcaster { login } } } } }" }),
    });
    const data = await r.json();
    const edges = (data && data.data && data.data.streams && data.data.streams.edges) || [];
    const logins = edges.map((e) => e && e.node && e.node.broadcaster && e.node.broadcaster.login).filter(Boolean);
    if (!logins.length) throw new Error("No live channels in the GQL streams query: " + JSON.stringify(data).slice(0, 300));
    return logins[0];
}

async function callRelay(payload) {
    const req = new Request("https://relay.invalid/", { method: "POST", body: JSON.stringify({ ...payload, key: KEY }) });
    return relay.fetch(req, ENV);
}

export async function runCompat({ fetchImpl = globalThis.fetch, log = console.log } = {}) {
    const lines = [];
    const problems = [];
    const add = (ok, text) => {
        lines.push(`- ${ok ? "✅" : "❌"} ${text}`);
        if (!ok) problems.push(text);
    };

    // The relay calls the global fetch; point it at fetchImpl for tests.
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
        let channel = "";
        try {
            channel = await findLiveChannel(fetchImpl);
            add(true, `Live channel found: \`${channel}\``);
        } catch (e) {
            add(false, `Couldn't find a live channel: ${e.message}`);
        }

        if (channel) {
            const r = await callRelay({ type: "check", channel });
            const j = await r.json().catch(() => ({}));
            const t = j.token_check || {};
            const reasons = Object.values(t.maximum_resolution_reasons || {}).flat();
            const country = j.egress && j.egress.country;
            add(r.ok && !t.error && !!t.maximum_resolution, `PlaybackAccessToken: \`${t.maximum_resolution || t.error || r.status}\``);
            add(true, `Runner location: ${country || "unknown"}`);
            if (country === "US") {
                add(!reasons.includes("AUTHZ_GEO"), `No geo limit from a US address (reasons: ${reasons.join(", ") || "none"})`);
            }

            const usher = `https://usher.ttvnw.net/api/v2/channel/hls/${channel}.m3u8?allow_source=true&playlist_include_framerate=true&supported_codecs=av1,h265,h264&platform=web`;
            const u = await callRelay({ type: "usher", url: usher });
            const body = await u.text();
            const variants = u.headers.get("X-TW2K-Variants") || "";
            add(u.ok && body.startsWith("#EXTM3U"), `Master playlist through the relay: HTTP ${u.status}`);
            add(!!variants, `Variants parsed: \`${variants || "none"}\``);
        }
    } finally {
        globalThis.fetch = realFetch;
    }

    const report = [`## Twitch compatibility check — ${new Date().toISOString().slice(0, 10)}`, "", ...lines].join("\n");
    log(report);
    return { ok: problems.length === 0, problems, report };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const { ok } = await runCompat();
    process.exit(ok ? 0 : 1);
}
