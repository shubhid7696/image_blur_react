import { Editor } from "../pkg/image_blur.js";
import { ensureWasm } from "./wasm.js";
import { DEFAULT_MAX_PIXELS, LARGEST_MAX_PIXELS, codedError, decodeToRgba } from "./pixels.js";

// The editing history lives in Rust; this only passes calls to it.
let editor = null;

const ACTIONS = {
  stroke: ({ segments }) => editor.addStroke(segments),
  rotate: ({ clockwise }) => editor.rotate(clockwise),
  crop: ({ x, y, width, height }) => editor.crop(x, y, width, height),
  undo: () => editor.undo(),
  reset: () => editor.reset(),
  maxLayers: ({ maxLayers }) => editor.setMaxLayers(maxLayers),
};

// What changed on screen, plus the state the controls need.
function reply(id, patch, extra) {
  const { x, y, width, height, pixels } = patch;
  patch.free();
  self.postMessage(
    {
      id,
      ok: true,
      patch: { x, y, width, height, pixels },
      viewWidth: editor.width,
      viewHeight: editor.height,
      canUndo: editor.canUndo,
      canReset: editor.canReset,
      ...extra,
    },
    [pixels.buffer],
  );
}

self.onmessage = async (event) => {
  const { id, type, ...data } = event.data;
  try {
    await ensureWasm();

    if (type === "load") {
      editor?.free();
      editor = null;
      // The browser reads the file; Rust only gets the pixels.
      const { width, height, pixels, type } = await decodeToRgba(
        data.bytes,
        data.large ? LARGEST_MAX_PIXELS : DEFAULT_MAX_PIXELS,
      );
      editor = Editor.fromRgba(width, height, pixels);
      if (data.maxLayers && data.maxLayers !== 3) editor.setMaxLayers(data.maxLayers).free();
      if (data.sigma > 0) editor.prepare(data.sigma);
      reply(id, editor.frame(), { mimeType: type });
      return;
    }

    if (!editor) throw codedError("NO_IMAGE", "No image loaded");

    if (type === "prepare") {
      editor.prepare(data.sigma);
      self.postMessage({ id, ok: true });
    } else if (Object.hasOwn(ACTIONS, type)) {
      reply(id, ACTIONS[type](data));
    } else {
      throw new Error(`Unknown worker message: ${type}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Running out of memory ends in one of these, and the editor cannot be used afterwards.
    const outOfMemory =
      err instanceof WebAssembly.RuntimeError ||
      (err instanceof RangeError && /memory|allocation/i.test(message));
    self.postMessage({
      id,
      ok: false,
      code: outOfMemory ? "TOO_LARGE_FOR_DEVICE" : (err?.code ?? "UNKNOWN"),
      error: outOfMemory
        ? "This image is too large for this device's memory. Reload the page and try a smaller image."
        : message,
    });
  }
};
