// Reading and writing image files is left to the browser: it already has fast, built-in
// decoders and encoders, so the WebAssembly engine only ever sees raw RGBA pixels.

// An Error with a `.code` the app can translate. Rust errors carry the same kind of code.
export function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

// The default pixel cap, and the highest one allowed (the library's limits in src/codec.rs).
export const DEFAULT_MAX_PIXELS = 40_000_000;
export const LARGEST_MAX_PIXELS = 100_000_000;

// What the file really is, judged by its first bytes and not by its name or declared type.
export function imageType(bytes) {
  const at = (i, ...v) => v.every((b, k) => bytes[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return "";
}

// File bytes -> RGBA pixels (4 bytes each, row by row). Works on the main thread and in workers.
export async function decodeToRgba(bytes, maxPixels = DEFAULT_MAX_PIXELS) {
  const type = imageType(bytes);
  if (!type) throw codedError("UNSUPPORTED_FORMAT", "input must be PNG, JPEG, or WebP");
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") {
    throw codedError("BROWSER_NOT_SUPPORTED", "This browser cannot read images here (createImageBitmap and OffscreenCanvas are needed)");
  }
  let bitmap;
  try {
    // The browser applies the photo's EXIF rotation by default.
    bitmap = await createImageBitmap(new Blob([bytes], { type }), { premultiplyAlpha: "none" });
  } catch {
    throw codedError("DAMAGED_IMAGE", "The image could not be read (it may be damaged)");
  }
  try {
    const { width, height } = bitmap;
    // Same wording as the library's error, so the editor can offer to open it anyway.
    if (width * height > maxPixels) throw codedError("TOO_MANY_PIXELS", "image has more pixels than allowed");
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, width, height);
    return { width, height, pixels: new Uint8Array(data.buffer), type };
  } finally {
    bitmap.close();
  }
}

// RGBA pixels -> a file of the given type. `quality` (0 to 1) applies to JPEG and WebP.
export function encodeRgba(width, height, pixels, type, quality = 0.92) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height), 0, 0);
  return canvas.convertToBlob({ type, quality });
}
