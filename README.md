# img-edito-rust

A React image editor (blur and colour brush, rotate, crop, zoom, undo) on top of the [image_blur](https://github.com/shubhid7696/image-blur) Rust library, compiled to WebAssembly. The engine is small (about 105 kB, 41 kB gzipped) because it has no image-file code: **the browser reads and writes the image files, and Rust only edits the pixels.** When building from source, Cargo downloads the library from its `v0.3.0` tag; to build against a local copy instead, add this to `.cargo/config.toml` (ignored by Git):

```toml
[patch."https://github.com/shubhid7696/image-blur"]
image_blur = { path = "../image_blur" }
```

```sh
npm install img-edito-rust
```

No Rust is needed to use the published package. React 18 or newer is required for the editor. It needs a browser with `createImageBitmap` and `OffscreenCanvas` in workers: Chrome 69+, Firefox 105+, Safari 16.4+.

> **Tested on the web only, in desktop Chrome, so far.** Safari, Firefox and touch screens (phones and tablets) have not been tested yet; Flutter, Android and Node wrappers do not exist yet.

## Quick start: pass an image or a file

```jsx
import { BlurEditor } from "img-edito-rust/react";

// 1. A web address or a file served by your app
<BlurEditor src="/photo.jpg" onSave={(blob) => upload(blob)} />

// 2. A file the user picks (<input type="file" accept="image/*" />)
function Picker() {
  const [src, setSrc] = useState(null);
  useEffect(() => () => src && URL.revokeObjectURL(src), [src]); // free the old link
  return (
    <>
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => e.target.files[0] && setSrc(URL.createObjectURL(e.target.files[0]))}
      />
      {src && <BlurEditor src={src} onSave={(blob) => upload(blob)} />}
    </>
  );
}
```

`onSave` receives a `Blob`: upload it, or download it with `URL.createObjectURL(blob)` and a link. A file you already hold in memory (for example from drag and drop) works the same way: `URL.createObjectURL(file)`.

### How reading and writing files works

1. **Open:** the package turns `src` into bytes, checks the first bytes (PNG, JPEG or WebP, whatever the file is called), and the browser decodes it to pixels, off the main thread. Rust receives only the pixels. The browser applies a photo's EXIF rotation.
2. **Edit:** Rust works on the pixels, and only the changed area is redrawn.
3. **Save:** the browser writes the edited canvas back to the same type (`quality` 0.92 for JPEG and WebP). An image you never edited is returned exactly as you gave it.

Things to know:
- Colours go through the browser's canvas, so results can differ very slightly between browsers. Semi-transparent edges of a PNG can change by a shade.
- Safari cannot write WebP from a canvas, so a WebP saved there comes back as PNG: read `blob.type`.
- The edited image lives on a canvas, so browser canvas limits apply (iOS Safari is the tightest, about 16 million pixels).


## Browser (React + Vite)

### Build the WebAssembly package (only to work on this repo; needs Rust)

Requires `wasm-pack`:

```sh
npm run build
```

### Install in a Vite React app

Install from a local `file:` path:

```sh
npm install img-edito-rust                      # published package
npm install file:../path/to/image_blur_react  # or a local copy
```

`vite.config.js` needs three settings. `resolve.dedupe` is needed because `file:` installs a link, `optimizeDeps.exclude` ensures the `.wasm` file is found in dev, and `server.fs.allow` lets the dev server read files outside your app (otherwise 403):

```js
import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ["react", "react-dom"],
  },
  optimizeDeps: {
    exclude: ["img-edito-rust"],
  },
  server: {
    // only needed for a local copy:
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), "../path/to/image_blur_react"] },
  },
});
```

### React example: blur a whole image

`blurImageUrl(src, sigma)` returns the blurred image as a `Blob` of the same type.

```jsx
import { useEffect, useState } from "react";
import { blurImageUrl } from "img-edito-rust";

export function BlurredImage({ src, sigma = 4 }) {
  const [objectUrl, setObjectUrl] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let urlToRevoke = null;

    blurImageUrl(src, sigma).then((blob) => {
      if (cancelled) return;
      urlToRevoke = URL.createObjectURL(blob);
      setObjectUrl(urlToRevoke);
    }).catch(console.error); // show your own error message here

    return () => {
      cancelled = true;
      if (urlToRevoke) {
        URL.revokeObjectURL(urlToRevoke);
      }
    };
  }, [src, sigma]);

  return objectUrl ? <img src={objectUrl} alt="Blurred" /> : null;
}
```

### Brush editor example

```jsx
import { BlurEditor } from "img-edito-rust/react";

export function App() {
  return (
    <BlurEditor
      src="/photo.jpg"
      sigma={12}
      defaultOptionsVisible={false}
      className="my-editor"
      onSave={(blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "blurred.jpg";
        a.click();
        URL.revokeObjectURL(url);
      }}
    />
  );
}
```

`BlurEditor` renders the image on top with an always-visible action bar below it (**Show options** / **Hide options**, **Rotate left**, **Rotate right**, **Crop** with **Apply crop** / **Cancel**, **Undo**, **Reset**, **Save**, and view zoom controls **-** / **100%** / **+**) and the settings panel underneath (**Dot size**, **Blur**, **Blur level**, **Colour**, **Colour opacity**, **Max layers**); `Cmd/Ctrl+Z` undoes, `Enter` applies crop, and `Escape` cancels crop. Below 100 percent opacity no longer exposes the original when Blur is on, but a light blur may still leave text readable, so use 100 percent colour to hide private information.

View zoom scales only the displayed image (from 100% to 400% in steps of 1, 1.5, 2, 3, and 4) while keeping the dot size in screen pixels, panning via scrollbars, trackpad or `setMode("move")` (the **Move** button, which drags the nearest scrollable parent of the canvases), and clearing any active crop selection or unfinished stroke when changed. Custom editors using `useBlurEditor` can read `zoom` and `size` (`{ width, height }`) and call `zoomIn()`, `zoomOut()`, and `resetZoom()`.

### Cancelling a crop

Clicking the image outside the frame, or any other action (rotate, undo, zoom, a setting change), cancels the crop. `BlurEditor` also cancels on a click elsewhere on the page; in your own design, call `cancelCrop()` for that.

### Custom-design editor (`useBlurEditor`)

```jsx
import { useBlurEditor } from "img-edito-rust/react";

export function CustomEditor({ src, onSave }) {
  const {
    canvasRef,
    overlayProps,
    settings,
    updateSettings,
    mode,
    setMode,
    rotateLeft,
    rotateRight,
    cropArea,
    applyCrop,
    cancelCrop,
    undo,
    reset,
    save,
    canUndo,
    canReset,
    ready,
    busy,
    error,
  } = useBlurEditor({ src, sigma: 12 });

  return (
    <div>
      <div style={{ position: "relative", width: "100%", touchAction: "none" }}>
        <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "auto" }} />
        <canvas
          {...overlayProps}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none" }}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={!ready || busy} onClick={rotateLeft}>Rotate left</button>
      <button type="button" disabled={!ready || busy} onClick={rotateRight}>Rotate right</button>
      <button
        type="button"
        aria-pressed={mode === "crop"}
        disabled={!ready || busy}
        onClick={() => (mode === "crop" ? cancelCrop() : setMode("crop"))}
      >
        Crop
      </button>
      {mode === "crop" && (
        <>
          <button type="button" disabled={!cropArea} onClick={applyCrop}>Apply crop</button>
          <button type="button" onClick={cancelCrop}>Cancel</button>
        </>
      )}
      <button type="button" disabled={!canUndo} onClick={undo}>Undo</button>
      <button type="button" disabled={!canReset} onClick={reset}>Reset</button>
      <button
        type="button"
        disabled={!ready || busy}
        onClick={async () => onSave(await save())}
      >
        Save
      </button>
      <input
        type="range"
        min={4}
        max={80}
        value={settings.dotSize}
        onChange={(e) => updateSettings({ dotSize: Number(e.target.value) })}
      />
    </div>
  );
}
```

Undo works for the last 14 steps only (`UNDO_LIMIT` from `img-edito-rust/react`; show it in your own UI). Older strokes stay on the image, and Reset clears everything.

### Errors and error codes (for other languages)

Every failure has a code that never changes, so you can show your own translated text. The English message is only a fallback.

```jsx
<BlurEditor
  src={src}
  onError={({ code, message }) => report(code)}        // called on every failure
  errorMessages={{                                      // your text per code, shown by the editor
    UNSUPPORTED_FORMAT: "Please choose a PNG, JPEG or WebP image",
    TOO_LARGE_FOR_DEVICE: "Dieses Bild ist zu gross für dieses Gerät",
  }}
/>
```

With `useBlurEditor` you get `error` (the English message) and `errorCode`, and can pass `onError` too. Codes:

| Code | Meaning |
|---|---|
| `UNSUPPORTED_FORMAT` | Not a PNG, JPEG or WebP file |
| `DAMAGED_IMAGE` | The file could not be read |
| `TOO_MANY_PIXELS` | Over 40 million pixels (the editor offers **Open anyway**) |
| `INPUT_TOO_LARGE` | Over the byte limit (20 MiB, or 150 MiB when allowed) |
| `TOO_LARGE_FOR_DEVICE` | The device ran out of memory; reload the page |
| `FETCH_FAILED` | Network error, missing CORS header, or a bad HTTP status |
| `INVALID_URL` | Not an `http`, `https`, `blob` or `data` address |
| `BROWSER_NOT_SUPPORTED` | No `createImageBitmap` or `OffscreenCanvas` |
| `INVALID_SIGMA`, `INVALID_STROKE`, `INVALID_CROP`, `INVALID_MAX_LAYERS`, `INVALID_IMAGE` | Bad values sent to the engine (a bug in your custom UI) |
| `WORKER_FAILED`, `NO_IMAGE`, `UNKNOWN` | Internal |

### Showing an operations list (optional, in your own UI)

The package does not keep a list of what the user did; `canUndo` and `canReset` are enough for the built-in editor. If your custom UI wants a history panel, wrap the calls yourself. The engine undoes the last 14 steps only (`UNDO_LIMIT`), so mark older ones as final:

```jsx
const editor = useBlurEditor({ src });
const [ops, setOps] = useState([]);
const log = (type, details) => setOps((o) => [...o, { type, details, time: Date.now() }]);

const rotateRight = () => { editor.rotateRight(); log("rotate", { clockwise: true }); };
const applyCrop = () => { log("crop", editor.cropArea); editor.applyCrop(); };
const undo = () => { editor.undo(); setOps((o) => o.slice(0, -1)); };
const reset = () => { editor.reset(); setOps([]); };
// A brush stroke: log it when the user lifts the pointer, with editor.settings (colour, size, blur).
// Mark ops[i] as not undoable once ops.length - i > UNDO_LIMIT.
```

### Preloading and browser caching

Call `preload()` early (for example on hover or route prefetch) to compile and cache the WebAssembly module before opening the editor:

```js
import { preload } from "img-edito-rust";

preload();
```

`js/wasm.js` caches only the `.wasm` response in Cache Storage under a content-hashed cache name (deleting older `image-blur-wasm-*` caches) and falls back to a normal `fetch` when Cache Storage is unavailable or fails. User images are never stored. Your server should send long cache headers (e.g. `Cache-Control: public, max-age=31536000, immutable`) for hashed build assets.

### Download size and Brotli

The WebAssembly engine is about 105 kB raw, 41 kB with gzip and 34 kB with Brotli (it was 917 kB before the browser took over reading and writing image files). It downloads once, when the editor first opens, and is then cached by the browser. Brotli is supported by all current browsers (on `https://` pages only), and browsers without it get gzip automatically. Only your server can switch it on; this package cannot:

- Cloudflare, Vercel and Netlify serve Brotli by default.
- nginx needs the brotli module and the wasm type listed, because the default list leaves it out: `brotli on; brotli_types application/wasm;` (and `gzip_types application/wasm;`).
- For a static host that only serves files as they are, a build plugin such as `vite-plugin-compression2` can write `.br` copies next to your assets, and the host must be set to serve them.

Check it in the browser's developer tools: the `.wasm` response header `content-encoding` should say `br`.

### Large images

Images over 20 MiB or 40 million pixels are not refused. (The pixel count is checked after the browser decodes the image, before Rust gets it.) The editor stops with "This image is large … may run out of memory" and an **Open anyway** button. Pass `allowLargeImages` to skip the warning when you know your users' devices can cope (up to 150 MiB and 100 million pixels; plan on about 28 bytes of memory per pixel). With `useBlurEditor`, a held-back image shows up as `largeImage` (`{ size }` in bytes); draw your own warning and call `openLargeImage()`. If a device still runs out of memory, the editor shows an error and the page needs a reload.

### Where the image comes from

`src` can be a web address (`https://…`, see CORS below), a `blob:` link from a picked file (`URL.createObjectURL(file)`), a `data:` link, or a file your app serves such as `/photo.jpg`. PNG, JPEG and WebP only, up to 150 MiB and 100 million pixels (see Large images). Nothing is saved to disk: `save()` returns a `Blob` for you to upload or download.

### CORS requirement

Remote image URLs must send CORS headers (such as `Access-Control-Allow-Origin: *` or your app's origin) so `fetch` can read the image bytes. Same-origin, `blob:`, and `data:` URLs do not require CORS.

## License

MIT
