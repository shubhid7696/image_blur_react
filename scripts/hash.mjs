import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wasmBytes = readFileSync(resolve(root, "pkg/image_blur_bg.wasm"));
const hash = createHash("sha256").update(wasmBytes).digest("hex").slice(0, 16);

writeFileSync(resolve(root, "js/wasm-hash.js"), `export const WASM_HASH = "${hash}";\n`);
