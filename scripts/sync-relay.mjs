// Copies relay/worker.js into the extension, which deploys it from the
// setup page. Run after every relay change: npm run sync-relay
import { copyFileSync } from "node:fs";

copyFileSync(new URL("../relay/worker.js", import.meta.url), new URL("../extension/relay-worker.js", import.meta.url));
console.log("extension/relay-worker.js updated");
