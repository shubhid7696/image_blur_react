import { Editor, mimeType } from "../pkg/image_blur.js";
import { ensureWasm } from "./wasm.js";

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
      editor = new Editor(data.bytes);
      if (data.maxLayers && data.maxLayers !== 3) editor.setMaxLayers(data.maxLayers).free();
      if (data.sigma > 0) editor.prepare(data.sigma);
      reply(id, editor.frame(), { mimeType: mimeType(data.bytes) });
      return;
    }

    if (!editor) throw new Error("No image loaded");

    if (type === "prepare") {
      editor.prepare(data.sigma);
      self.postMessage({ id, ok: true });
    } else if (type === "export") {
      const bytes = editor.export();
      self.postMessage({ id, ok: true, bytes }, [bytes.buffer]);
    } else if (Object.hasOwn(ACTIONS, type)) {
      reply(id, ACTIONS[type](data));
    } else {
      throw new Error(`Unknown worker message: ${type}`);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
