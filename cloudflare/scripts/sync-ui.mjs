// Copies the shared responsive Web/Mobile UI into the Cloudflare bundle.
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, "../../ext/ons-native/web/index.html");
const target = resolve(here, "../index.html");
copyFileSync(source, target);
console.log(`copied ${source} -> ${target}`);
