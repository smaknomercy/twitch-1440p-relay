// ============================================================
// Twitch 1440p Relay — what the popup shows, from what it knows
// ============================================================
// Pure function, no chrome.* calls, so it can be tested.
//
// input:
//   settings  { enabled, relayUrl, relayKey, relayLegacy }
//   check     relay "check" answer, or null while it runs
//   checkError  null | { status } (403, 503, other) | { network: true }
//   onTwitch  active tab is twitch.tv
//   playback  { status, stats } from bridge.js, or null
//   hevc      browser can decode HEVC
//   mobile    active tab is the mobile site, m.twitch.tv
// ============================================================

const TW2KDiagnose = (() => {
    const CODEC_NAMES = { hev1: "HEVC", hvc1: "HEVC", avc1: "H.264", av01: "AV1" };

    function parseVariants(s) {
        return String(s || "")
            .split(",")
            .filter(Boolean)
            .map((v) => {
                const [h, fps, codec] = v.split(":");
                return { height: Number(h) || 0, fps: Number(fps) || 0, codec: codec || "" };
            });
    }

    // "1440:9000,1080:6000" → kbps for a height, 0 if unknown
    function declaredKbps(s, height) {
        const item = String(s || "").split(",").find((x) => Number(x.split(":")[0]) === height);
        return item ? Number(item.split(":")[1]) || 0 : 0;
    }

    function codecName(codec) {
        return CODEC_NAMES[codec] || (codec ? codec.toUpperCase() : "");
    }

    function chainFrom({ check, checkError, hevc, playback }) {
        const st = playback && playback.status;
        const reasons = st ? Object.values(st.reasons || {}).flat() : [];
        const chain = { Relay: "pending", Key: "pending", Region: "pending", Login: "pending", HEVC: hevc ? "ok" : "warn" };

        if (checkError) {
            if (checkError.status === 403) {
                chain.Relay = "ok";
                chain.Key = "bad";
            } else {
                chain.Relay = "bad";
            }
        } else if (check) {
            chain.Relay = "ok";
            chain.Key = "ok";
            // Region: whether Twitch caps quality where the relay runs.
            const geo = TW2K.relayGeoLimited(check.token_check);
            chain.Region = geo === true ? "bad" : geo === false ? "ok" : "pending";
            const t = check.token_check || {};
            chain.Login = t.logged_in ? "ok" : "warn";
        }
        if (reasons.includes("AUTHZ_GEO")) chain.Region = "bad";
        if (reasons.includes("AUTHZ_NOT_LOGGED_IN")) chain.Login = "warn";
        if (st && st.ok && st.loggedIn && chain.Login === "pending") chain.Login = "ok";
        return chain;
    }

    function figureFrom(stats, st, variants) {
        const height = (stats && stats.height) || (st && st.height) || 0;
        if (!height) return null;
        const dims = (stats && stats.width && stats.dims) || `${Math.round((height * 16) / 9)}×${height}`;
        const v = variants.find((x) => x.height === height);
        // The stream's own frame rate, as in Twitch's menu. The measured one drops
        // when the page is hidden: on Android the popup covers it.
        const fps = (v && v.fps) || (stats && stats.fps >= 20 ? Math.round(stats.fps / 10) * 10 : 0);
        const meta = [dims];
        if (v && v.codec) meta.push(codecName(v.codec));
        const mbps = (kbps) => (kbps / 1000).toFixed(1);
        const declared = declaredKbps(st && st.bitrates, height);
        if (stats && stats.bitrateKbps >= 100) meta.push(`${mbps(stats.bitrateKbps)} Mbps`);
        else if (stats && declared >= 100) meta.push(`~${mbps(declared)} Mbps`); // from the playlist, not measured
        if (stats) meta.push(`${stats.droppedPct || 0}% dropped`);
        return { main: `${height}p`, rest: fps ? String(fps) : "", meta: meta.join(" · "), height };
    }

    function diagnose({ settings, check, checkError, onTwitch, playback, hevc, hostAccess = true, firefox = false, mobile = false }) {
        const out = {
            view: "main",
            tone: "neutral", // ok | warn | bad | neutral
            status: "",
            figure: null,
            showFrames: false,
            fix: null, // { text, detail, action: { label, kind } }
            chain: null,
            update: null, // { from, to }
        };

        if (!settings || !settings.relayUrl || !settings.relayKey) {
            out.view = "setup";
            return out;
        }

        out.chain = chainFrom({ check, checkError, hevc, playback });

        const relayVersion = (check && check.version) || (playback && playback.status && playback.status.relayVersion) || "";
        const required = mobile ? TW2K.RELAY_REQUIRED_MOBILE : TW2K.RELAY_REQUIRED;
        if (settings.relayLegacy || (relayVersion && TW2K.compareVersions(relayVersion, required) < 0)) {
            out.update = { from: relayVersion || "3.x", to: TW2K.RELAY_VERSION };
        }

        if (!settings.enabled) {
            out.status = "Off. Twitch plays as usual";
            return out;
        }

        // Firefox lets people take away an extension's access to a site.
        if (!hostAccess) {
            out.tone = "bad";
            out.status = "No access to twitch.tv";
            out.fix = {
                text: "The extension needs access to twitch.tv to send the stream's playlist through your relay.",
                action: { label: "Allow access", kind: "grant-twitch" },
            };
            return out;
        }

        // Relay problems first: nothing else works without it.
        if (checkError) {
            out.tone = "bad";
            if (checkError.status === 403) {
                out.status = "The relay refused the key";
                out.fix = { text: "The key in the extension doesn't match the relay's RELAY_KEY.", action: { label: "Enter the key again", kind: "manual" } };
            } else if (checkError.status === 503) {
                out.status = "The relay has no key set";
                out.fix = { text: "Set a RELAY_KEY on the relay, or deploy it again from setup.", action: { label: "Open setup", kind: "setup" } };
            } else if (checkError.network) {
                out.status = "Can't reach the relay";
                out.fix = { text: "Check the relay address, or deploy the relay again.", action: { label: "Open setup", kind: "setup" } };
            } else {
                out.status = `The relay answered with an error (${checkError.status})`;
                out.fix = { text: "Deploying the relay again usually fixes this.", action: { label: "Open setup", kind: "setup" } };
            }
            return out;
        }

        if (!onTwitch) {
            out.status = "Open a stream on Twitch";
            return out;
        }

        const st = playback && playback.status;
        // Quality is the short side, so vertical video on the mobile site counts right.
        const raw = playback && playback.stats;
        const stats = raw ? { ...raw, dims: `${raw.width}×${raw.height}`, height: Math.min(raw.width || raw.height, raw.height) } : raw;
        if (!st && playback && playback.hook && !stats) {
            out.status = "Open a stream to see what's playing";
            return out;
        }
        if (!st) {
            out.status = "Reload the stream to use the relay";
            out.figure = figureFrom(stats, null, []);
            return out;
        }

        const variants = parseVariants(st.variants);
        const best = variants.reduce((a, v) => (v.height > (a ? a.height : 0) ? v : a), null);
        const streamMax = (best && best.height) || st.height || 0;
        out.figure = figureFrom(stats, st, variants);

        if (!st.ok && mobile && out.update) {
            out.tone = "warn";
            out.status = "The mobile site needs a newer relay";
            out.fix = { text: `Update the relay to ${out.update.to}: older ones don't accept requests from m.twitch.tv.`, action: { label: "Update relay", kind: "update" } };
            return out;
        }
        if (!st.ok) {
            out.tone = "bad";
            out.status = "The relay failed on this stream";
            out.fix = { text: `Playing without the relay (${st.error || "error"}).`, action: { label: "Open setup", kind: "setup" } };
            return out;
        }

        const reasons = Object.values(st.reasons || {}).flat();
        const unlocked = st.maxRes === "QUAD_HD" || st.maxRes === "ULTRA_HD";

        if (!unlocked && reasons.includes("AUTHZ_GEO")) {
            out.tone = "warn";
            out.status = "Twitch limits quality where the relay runs";
            out.fix = {
                text: "Twitch caps 1440p in the region the relay runs from, so it stays locked.",
                detail: "Deploy the relay from setup or with Wrangler: both pin it to the US, where Twitch doesn't cap it.",
                action: { label: "Deploy again", kind: "update" },
            };
            return out;
        }
        if (!unlocked && reasons.includes("AUTHZ_NOT_LOGGED_IN")) {
            out.tone = "warn";
            out.status = "Sign in to Twitch for 1440p";
            out.fix = { text: "Twitch gives 1440p only to signed-in viewers.", action: { label: "Sign in", kind: "login" } };
            return out;
        }
        if (!unlocked) {
            out.tone = "warn";
            out.status = "Twitch limits quality on this stream";
            out.fix = { text: `Twitch's reason: ${reasons.join(", ") || st.maxRes || "unknown"}.` };
            return out;
        }

        if (streamMax && streamMax < 1440) {
            out.tone = "ok";
            out.status = `This stream goes up to ${streamMax}p`;
            out.fix = { text: "The streamer doesn't broadcast in 1440p. Streams that do will show it here." };
            return out;
        }

        // Already playing the top variant: the browser clearly decodes it.
        const playingBest = !!(stats && stats.height && streamMax && stats.height >= streamMax);
        if (playingBest) out.chain.HEVC = "ok";

        const hevcBest = best && (best.codec === "hev1" || best.codec === "hvc1");
        if (hevcBest && !hevc && !playingBest) {
            out.tone = "warn";
            out.status = `Limited to ${variants.filter((v) => v.height < best.height).reduce((m, v) => Math.max(m, v.height), 0) || 1080}p on this stream`;
            out.fix = firefox
                ? {
                      text: "This stream has 1440p, but it comes in HEVC and this browser can't decode it.",
                      detail: "Firefox plays HEVC only with hardware decoding: update Firefox, and in Settings › General › Performance keep hardware acceleration on. Then restart and reload the stream.",
                  }
                : {
                      text: "This stream has 1440p, but it comes in HEVC and this browser can't decode it.",
                      detail: "Turn on Use graphics acceleration when available in Chrome, restart Chrome and reload the stream.",
                      action: { label: "Open Chrome settings", kind: "chrome-settings" },
                  };
            return out;
        }

        if (stats && streamMax && stats.height && stats.height < streamMax) {
            out.tone = "ok";
            out.status = `${streamMax}p is available on this stream`;
            out.fix = { text: `The player picked ${stats.height}p. Choose ${streamMax}p in the player's quality menu; Auto lowers it on a slow connection.` };
            return out;
        }

        out.tone = "ok";
        out.status = "Relay active on this stream";
        out.showFrames = !!(out.figure && out.figure.height >= 1440);
        return out;
    }

    return { diagnose, parseVariants, codecName };
})();

globalThis.TW2KDiagnose = TW2KDiagnose;
