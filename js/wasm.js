import init from "../pkg/image_blur.js";
import { WASM_HASH } from "./wasm-hash.js";

const CACHE_PREFIX = "image-blur-wasm-";
const CACHE_NAME = `${CACHE_PREFIX}${WASM_HASH}`;
const WASM_URL = new URL("../pkg/image_blur_bg.wasm", import.meta.url);
// The dev server URL has no content hash, so the HTTP cache could hand back an old build.
WASM_URL.searchParams.set("v", WASM_HASH);

let initPromise = null;

async function fetchWasmResponse() {
  const url = WASM_URL.href;
  const cacheStorage = typeof globalThis.caches !== "undefined" ? globalThis.caches : null;

  if (cacheStorage) {
    try {
      const cache = await cacheStorage.open(CACHE_NAME);
      const cached = await cache.match(url);
      if (cached) {
        return cached;
      }

      const response = await fetch(url);
      if (response.ok) {
        await cache.put(url, response.clone());
        const keys = await cacheStorage.keys();
        await Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => cacheStorage.delete(key)),
        );
      }
      return response;
    } catch {
      // Fall back to a normal fetch when Cache Storage is unavailable or fails.
    }
  }

  return fetch(url);
}

export function ensureWasm() {
  if (!initPromise) {
    initPromise = fetchWasmResponse()
      .then((response) => init({ module_or_path: response }))
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}
