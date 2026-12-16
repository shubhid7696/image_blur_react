import { blur, blurBrush as wasmBlurBrush, mimeType } from "../pkg/image_blur.js";
import { ensureWasm } from "./wasm.js";

const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "blob:", "data:"]);

export function preload() {
  return ensureWasm().then(() => undefined);
}

function validateUrl(url) {
  if (typeof url !== "string") {
    throw new Error("URL must be a string");
  }
  let parsed;
  try {
    const base = typeof globalThis.location?.href === "string" ? globalThis.location.href : undefined;
    parsed = new URL(url, base);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed.href;
}

async function readResponseBytes(response) {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_BYTES) {
      await response.body?.cancel();
      throw new Error("Image exceeds 20 MiB limit");
    }
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_BYTES) {
      throw new Error("Image exceeds 20 MiB limit");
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
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw new Error("Image exceeds 20 MiB limit");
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

export async function fetchImageBytes(url) {
  const resolvedUrl = validateUrl(url);
  const response = await fetch(resolvedUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch image: ${response.status} ${response.statusText}`.trim());
  }
  return readResponseBytes(response);
}

export async function blurImageUrl(url, sigma) {
  const bytes = await fetchImageBytes(url);
  await ensureWasm();
  const blurred = blur(bytes, sigma);
  return new Blob([blurred], { type: mimeType(blurred) });
}

export async function blurBrush(bytes, segments, maxLayers = 3) {
  if (maxLayers !== 1 && maxLayers !== 2 && maxLayers !== 3) {
    throw new Error("max_layers must be 1, 2, or 3");
  }
  await ensureWasm();
  const segArray = segments instanceof Float32Array ? segments : new Float32Array(segments);
  const blurred = wasmBlurBrush(bytes, segArray, maxLayers);
  return new Blob([blurred], { type: mimeType(blurred) });
}

// Types the untouched bytes, and rejects non-images before they reach an <img>.
export async function toImageBlob(bytes) {
  await ensureWasm();
  const type = mimeType(bytes);
  if (!type.startsWith("image/")) {
    throw new Error("input must be PNG, JPEG, or WebP");
  }
  return new Blob([bytes], { type });
}
