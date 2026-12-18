import { blurRgba } from "../pkg/image_blur.js";
import { ensureWasm } from "./wasm.js";
import { codedError, decodeToRgba, encodeRgba } from "./pixels.js";

export { codedError, imageType, DEFAULT_MAX_PIXELS, LARGEST_MAX_PIXELS } from "./pixels.js";

// The default cap, and the highest one allowed. These match the library's limits in
// src/codec.rs; larger files are refused, and files over the default need `allowLarge`.
export const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
export const LARGEST_MAX_BYTES = 150 * 1024 * 1024;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "blob:", "data:"]);

export function preload() {
  return ensureWasm().then(() => undefined);
}

function validateUrl(url) {
  if (typeof url !== "string") {
    throw codedError("INVALID_URL", "URL must be a string");
  }
  let parsed;
  try {
    const base = typeof globalThis.location?.href === "string" ? globalThis.location.href : undefined;
    parsed = new URL(url, base);
  } catch {
    throw codedError("INVALID_URL", `Invalid URL: ${url}`);
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw codedError("INVALID_URL", `Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed.href;
}

async function readResponseBytes(response, maxBytes) {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel();
      throw codedError("INPUT_TOO_LARGE", `Image is larger than ${Math.round(maxBytes / 1048576)} MiB`);
    }
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw codedError("INPUT_TOO_LARGE", `Image is larger than ${Math.round(maxBytes / 1048576)} MiB`);
    }
    return new Uint8Array(buffer);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw codedError("INPUT_TOO_LARGE", `Image is larger than ${Math.round(maxBytes / 1048576)} MiB`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function fetchImageBytes(url, maxBytes = DEFAULT_MAX_BYTES) {
  const resolvedUrl = validateUrl(url);
  // A network failure or a missing CORS header both end up here.
  const response = await fetch(resolvedUrl).catch((err) => {
    throw codedError("FETCH_FAILED", `Failed to fetch image: ${err?.message ?? err}`);
  });
  if (!response.ok) {
    throw codedError("FETCH_FAILED", `Failed to fetch image: ${response.status} ${response.statusText}`.trim());
  }
  return readResponseBytes(response, maxBytes);
}

export async function blurImageUrl(url, sigma) {
  const bytes = await fetchImageBytes(url);
  const { width, height, pixels, type } = await decodeToRgba(bytes);
  await ensureWasm();
  const blurred = blurRgba(width, height, pixels, sigma);
  return encodeRgba(width, height, blurred, type);
}
