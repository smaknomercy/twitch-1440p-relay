import { test } from "node:test";
import assert from "node:assert/strict";
import { runCompat } from "../scripts/twitch-compat.mjs";

function fakeTwitch({ reasons = { QUAD_HD: ["AUTHZ_NOT_LOGGED_IN"] }, usherStatus = 200, noStreams = false } = {}) {
    return async (url, opts = {}) => {
        url = String(url);
        if (url.startsWith("https://gql.twitch.tv/")) {
            const body = JSON.parse(opts.body);
            if (body.query && body.query.includes("streams(first")) {
                const edges = noStreams ? [] : [{ node: { broadcaster: { login: "somechannel" } } }];
                return new Response(JSON.stringify({ data: { streams: { edges } } }));
            }
            const value = JSON.stringify({ maximum_resolution: "FULL_HD", maximum_resolution_reasons: reasons });
            return new Response(JSON.stringify({ data: { streamPlaybackAccessToken: { value, signature: "S" } } }));
        }
        if (url.startsWith("https://ipinfo.io/")) return new Response(JSON.stringify({ country: "US", city: "Ashburn" }));
        if (url.startsWith("https://usher.ttvnw.net/")) {
            return new Response(usherStatus === 200 ? '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080,CODECS="avc1.64002A"\nx.m3u8' : "error", { status: usherStatus });
        }
        throw new Error("unexpected " + url);
    };
}

test("passes when Twitch answers as expected", async () => {
    const r = await runCompat({ fetchImpl: fakeTwitch(), log: () => {} });
    assert.equal(r.ok, true, r.report);
});

test("fails when Twitch starts geo-limiting a US address", async () => {
    const r = await runCompat({ fetchImpl: fakeTwitch({ reasons: { QUAD_HD: ["AUTHZ_GEO"] } }), log: () => {} });
    assert.equal(r.ok, false);
});

test("fails when the playlist request breaks", async () => {
    const r = await runCompat({ fetchImpl: fakeTwitch({ usherStatus: 403 }), log: () => {} });
    assert.equal(r.ok, false);
});

test("fails when no live channel can be found", async () => {
    const r = await runCompat({ fetchImpl: fakeTwitch({ noStreams: true }), log: () => {} });
    assert.equal(r.ok, false);
});
