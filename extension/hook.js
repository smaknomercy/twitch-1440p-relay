// ============================================================
// Twitch 1440p Relay — hook (MAIN world, document_start)
// ============================================================
// Twitch's player fetches the usher master playlist from inside
// a Web Worker, where a window.fetch patch cannot reach.
// So we:
//   1. patch fetch in the main window (in case it's fetched there), and
//   2. wrap window.Worker so every new worker gets the same fetch
//      patch injected before the player code runs.
// Only usher master-playlist requests are sent to the relay.
//
// What the playlist offers and what is playing is reported to the extension:
//   worker --BroadcastChannel--> page --postMessage--> bridge.js
// ============================================================

(function () {
    "use strict";

    // Self-contained: this function is also stringified into workers.
    function installFetchPatch(scope, getRelay, getAuth, report, tag) {
        if (scope.__tw2kPatched) return;
        scope.__tw2kPatched = true;

        const nativeFetch = scope.fetch.bind(scope);

        // Declared bitrates of the master playlist as "quality:kbps" items,
        // e.g. "1440:9000,1080:6000". For browsers that can't measure it.
        function declaredBitrates(m3u8) {
            const best = {};
            for (const line of m3u8.split("\n")) {
                if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
                const res = line.match(/RESOLUTION=(\d+)x(\d+)/);
                const bw = line.match(/[:,]BANDWIDTH=(\d+)/);
                if (!res || !bw) continue;
                const quality = Math.min(Number(res[1]), Number(res[2])); // short side: vertical streams too
                best[quality] = Math.max(best[quality] || 0, Math.round(Number(bw[1]) / 1000));
            }
            return Object.entries(best).map(([h, kbps]) => `${h}:${kbps}`).join(",");
        }

        scope.fetch = async function (input, init) {
            let url = "";
            try {
                url =
                    typeof input === "string"
                        ? input
                        : input instanceof URL
                            ? input.href
                            : (input && input.url) || "";
            } catch {}

            const relay = getRelay();
            if (relay && url.includes("usher.ttvnw.net/") && url.includes(".m3u8")) {
                try {
                    const auth = await getAuth();
                    const body = JSON.stringify({ type: "usher", key: relay.key, url, auth });
                    let r = await nativeFetch(relay.url, { method: "POST", body });
                    let legacyKey = false;
                    if (r.status === 403 && !relay.url.includes("key=")) {
                        // Relays before 4.0 read the key only from the URL.
                        const legacyUrl = relay.url + (relay.url.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(relay.key);
                        const retry = await nativeFetch(legacyUrl, { method: "POST", body });
                        if (retry.ok) {
                            r = retry;
                            legacyKey = true;
                        }
                    }
                    if (r.ok) {
                        let reasons = {};
                        try {
                            reasons = JSON.parse(r.headers.get("X-TW2K-Reasons") || "{}");
                        } catch {}
                        let bitrates = "";
                        try {
                            bitrates = declaredBitrates(await r.clone().text());
                        } catch {}
                        report({
                            ok: true,
                            maxRes: r.headers.get("X-TW2K-MaxRes") || "",
                            height: Number(r.headers.get("X-TW2K-Height")) || 0,
                            variants: r.headers.get("X-TW2K-Variants") || "",
                            bitrates,
                            relayVersion: r.headers.get("X-TW2K-Version") || "",
                            reasons,
                            loggedIn: !!auth,
                            legacyKey,
                        });
                        console.log(
                            tag,
                            "Usher playlist via relay. Max resolution:",
                            r.headers.get("X-TW2K-MaxRes") || "?",
                            "| limits:",
                            r.headers.get("X-TW2K-Reasons") || "?",
                            "| logged in:",
                            auth ? "yes" : "no"
                        );
                        return r;
                    }
                    let detail = "";
                    try {
                        detail = (await r.text()).slice(0, 200);
                    } catch {}
                    report({ ok: false, status: r.status, error: `relay ${r.status}` });
                    console.warn(tag, "Relay returned", r.status, detail, "— falling back to direct");
                } catch (e) {
                    report({ ok: false, status: 0, error: "relay unreachable" });
                    console.warn(tag, "Relay failed — falling back to direct:", e);
                }
            }

            return nativeFetch(input, init);
        };

        console.log(tag, "fetch patch installed");
    }

    const TAG = "[Twitch 2K]";
    const CHANNEL = "tw2k-relay";
    // BroadcastChannel reaches every Twitch tab; tag messages with this page's id.
    const PAGE_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

    // Relay settings come from bridge.js as JSON in a data attribute.
    function getRelay() {
        const raw = document.documentElement.dataset.tw2kRelay;
        if (!raw) return null;
        try {
            const r = JSON.parse(raw);
            return r && r.url && r.key ? { url: String(r.url), key: String(r.key) } : null;
        } catch {
            return null;
        }
    }

    // Twitch keeps the session OAuth token in the "auth-token" cookie.
    function getAuth() {
        const m = document.cookie.match(/(?:^|;\s*)auth-token=([^;]+)/);
        return m ? "OAuth " + decodeURIComponent(m[1]) : "";
    }

    // ---- Reporting to bridge.js ----
    let lastStatus = null;
    let sawVideoSinceStatus = false;
    function reportToExtension(status) {
        lastStatus = status;
        sawVideoSinceStatus = false;
        window.postMessage({ __tw2k: "status", status }, location.origin);
    }
    // A bridge injected after the page loaded asks for the last status.
    window.addEventListener("message", (e) => {
        if (e.source === window && e.data && e.data.__tw2k === "resend" && lastStatus) {
            window.postMessage({ __tw2k: "status", status: lastStatus }, location.origin);
        }
    });

    // The page answers workers' auth requests with the current cookie,
    // so logging in or out doesn't require a page reload.
    try {
        const bc = new BroadcastChannel(CHANNEL);
        bc.onmessage = (e) => {
            const d = e.data;
            if (!d) return;
            if (d.pageId !== PAGE_ID) return;
            if (d.type === "status") reportToExtension(d.status);
            if (d.type === "auth-request") bc.postMessage({ type: "auth", pageId: PAGE_ID, id: d.id, auth: getAuth() });
        };
    } catch {}

    // Runs inside workers (stringified): ask the page for the current auth,
    // fall back to the value captured when the worker was created.
    function workerAuth(channelName, pageId, snapshot) {
        let bc = null;
        let seq = 0;
        const pending = new Map();
        return () =>
            new Promise((resolve) => {
                try {
                    if (!bc) {
                        bc = new BroadcastChannel(channelName);
                        bc.onmessage = (e) => {
                            const d = e.data;
                            if (d && d.type === "auth" && d.pageId === pageId && pending.has(d.id)) {
                                pending.get(d.id)(typeof d.auth === "string" ? d.auth : "");
                                pending.delete(d.id);
                            }
                        };
                    }
                    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}-${seq++}`;
                    const timer = setTimeout(() => {
                        pending.delete(id);
                        resolve(snapshot);
                    }, 500);
                    pending.set(id, (auth) => {
                        clearTimeout(timer);
                        resolve(auth);
                    });
                    bc.postMessage({ type: "auth-request", pageId, id });
                } catch {
                    resolve(snapshot);
                }
            });
    }

    // Runs inside workers (stringified): send a message of the given type to the page.
    function workerPoster(channelName, pageId, type, field) {
        let bc = null;
        return (value) => {
            try {
                bc = bc || new BroadcastChannel(channelName);
                bc.postMessage({ type, pageId, [field]: value });
            } catch {}
        };
    }

    // ---- Playback stats for the popup ----
    // Every 2 s, from the biggest <video> on the page.
    function pickVideo() {
        let best = null;
        let bestArea = 0;
        for (const v of document.querySelectorAll("video")) {
            const rect = v.getBoundingClientRect();
            const area = rect.width * rect.height;
            if (v.videoWidth && area > bestArea) {
                best = v;
                bestArea = area;
            }
        }
        return best;
    }

    let lastSample = null;
    let noVideoTicks = 0;
    const kbpsLog = [];
    function sampleStats() {
        const v = pickVideo();
        if (!v) {
            lastSample = null;
            kbpsLog.length = 0;
            noVideoTicks++;
            // Tells the bridge that hook.js runs here, even with nothing playing.
            window.postMessage({ __tw2k: "stats", stats: null }, location.origin);
            // The stream was left (e.g. for Browse): the status no longer
            // describes this tab. Waits for a video first, so a slow player
            // start doesn't clear a fresh status.
            if (lastStatus && sawVideoSinceStatus && noVideoTicks >= 2) {
                lastStatus = null;
                window.postMessage({ __tw2k: "cleared" }, location.origin);
            }
            return;
        }
        noVideoTicks = 0;
        sawVideoSinceStatus = true;
        const now = performance.now();
        const q = typeof v.getVideoPlaybackQuality === "function" ? v.getVideoPlaybackQuality() : null;
        const total = q ? q.totalVideoFrames : 0;
        const dropped = q ? q.droppedVideoFrames : 0;

        let fps = 0;
        let droppedPct = 0;
        if (lastSample && now > lastSample.t) {
            const dt = (now - lastSample.t) / 1000;
            const dTotal = total - lastSample.total;
            fps = dTotal > 0 ? dTotal / dt : 0;
            droppedPct = dTotal > 0 ? ((dropped - lastSample.dropped) / dTotal) * 100 : 0;
        }
        // Chrome counts the compressed video bytes handed to the decoder.
        // That is the stream's video bitrate, whichever context fetched it.
        const decoded = Number(v.webkitVideoDecodedByteCount) || 0;
        let decodedKbps = 0;
        if (lastSample && lastSample.video === v && decoded > lastSample.decoded && now > lastSample.t) {
            decodedKbps = Math.round(((decoded - lastSample.decoded) * 8) / (now - lastSample.t));
        }
        lastSample = { t: now, total, dropped, decoded, video: v };

        let buffer = 0;
        try {
            if (v.buffered.length) buffer = Math.max(0, v.buffered.end(v.buffered.length - 1) - v.currentTime);
        } catch {}

        // Smooth the decoder figure a little. Firefox has no such counter:
        // 0 here, and the popup shows the playlist's declared bitrate.
        if (v.paused) kbpsLog.length = 0;
        if (decodedKbps > 0) {
            kbpsLog.push(decodedKbps);
            if (kbpsLog.length > 5) kbpsLog.shift();
        }
        const bitrateKbps = kbpsLog.length ? Math.round(kbpsLog.reduce((a, b) => a + b, 0) / kbpsLog.length) : 0;

        window.postMessage(
            {
                __tw2k: "stats",
                stats: {
                    width: v.videoWidth,
                    height: v.videoHeight,
                    fps: Math.round(fps),
                    droppedPct: Math.max(0, Math.round(droppedPct * 10) / 10),
                    buffer: Math.round(buffer * 10) / 10,
                    bitrateKbps,
                    paused: v.paused,
                },
            },
            location.origin
        );
    }
    setInterval(sampleStats, 2000);

    // ---- 1. Main window ----
    installFetchPatch(window, getRelay, getAuth, reportToExtension, TAG);

    // ---- 2. Workers ----
    const NativeWorker = window.Worker;
    if (!NativeWorker || NativeWorker.__tw2k) return;

    function readBlobSync(blobUrl) {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", blobUrl, false); // sync on purpose: Worker constructor is sync
        xhr.send();
        return xhr.status === 200 || xhr.status === 0 ? xhr.responseText : null;
    }

    class TW2KWorker extends NativeWorker {
        constructor(scriptURL, options) {
            const relay = getRelay();
            const isModule = options && options.type === "module";
            if (!relay || isModule) {
                super(scriptURL, options);
                return;
            }

            const absUrl = new URL(String(scriptURL), location.href).href;
            let body;
            if (absUrl.startsWith("blob:")) {
                // Inline the original blob: it may be revoked right after construction.
                const src = readBlobSync(absUrl);
                body = src !== null ? src : `importScripts(${JSON.stringify(absUrl)});`;
            } else {
                body = `importScripts(${JSON.stringify(absUrl)});`;
            }

            const ch = JSON.stringify(CHANNEL);
            const pid = JSON.stringify(PAGE_ID);
            const code =
                `(${installFetchPatch.toString()})(self, () => (${JSON.stringify(relay)}), ` +
                `(${workerAuth.toString()})(${ch}, ${pid}, ${JSON.stringify(getAuth())}), ` +
                `(${workerPoster.toString()})(${ch}, ${pid}, "status", "status"), "[Twitch 2K][worker]");\n` +
                body;
            const wrapped = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
            super(wrapped, options);
            console.log(TAG, "Hooked worker:", absUrl.slice(0, 100));
        }
    }
    TW2KWorker.__tw2k = true;

    window.Worker = TW2KWorker;
})();
