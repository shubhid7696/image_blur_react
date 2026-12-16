# img-edito-rust

WebAssembly bindings and a React brush editor for the [image_blur](https://github.com/shubhid7696/image-blur) Rust library. Cargo downloads the library from its `v0.1.0` tag; to build against a local copy instead, add this to `.cargo/config.toml` (ignored by Git):

```toml
[patch."https://github.com/shubhid7696/image-blur"]
image_blur = { path = "../image_blur" }
```

```sh
npm install img-edito-rust
```

No Rust is needed to use the published package. React 18 or newer is required for the editor.

## Browser (React + Vite)

### Build the WebAssembly package (only to work on this repo)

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

### React example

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

### Preloading and browser caching

Call `preload()` early (for example on hover or route prefetch) to compile and cache the WebAssembly module before opening the editor:

```js
import { preload } from "img-edito-rust";

preload();
```

`js/wasm.js` caches only the `.wasm` response in Cache Storage under a content-hashed cache name (deleting older `image-blur-wasm-*` caches) and falls back to a normal `fetch` when Cache Storage is unavailable or fails. User images are never stored. Your server should send long cache headers (e.g. `Cache-Control: public, max-age=31536000, immutable`) for hashed build assets.

When calling `blurBrush(bytes, segments, maxLayers = 3)` directly, `segments` is a flat list of 11 numbers per segment: `(x1, y1, x2, y2, radius, strokeId, blur, red, green, blue, opacity)`, where `blur` is `0` (colour only) or a blur sigma `> 0` and `<= 100`, `red`/`green`/`blue` are `0..255`, and `opacity` is `0..1` (`0` applies no colour). Consecutive segments with the same `strokeId` share a single coverage mask so opacity does not build up within one stroke. `maxLayers` must be `1`, `2`, or `3` (default `3`); at each pixel only the newest `maxLayers` strokes covering it count, the base is the original blurred with the strongest sigma among those counted strokes (or the untouched original if none blurs), and each counted stroke's colour is composited source-over in drawing order.

### CORS requirement

Remote image URLs must send CORS headers (such as `Access-Control-Allow-Origin: *` or your app's origin) so `fetch` can read the image bytes. Same-origin, `blob:`, and `data:` URLs do not require CORS.

## License

MIT
