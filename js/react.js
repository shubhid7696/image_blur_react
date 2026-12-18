import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_MAX_BYTES, LARGEST_MAX_BYTES, fetchImageBytes } from "./index.js";

function parseHexColor(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return [
    Number.isFinite(r) ? r : 255,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0,
  ];
}

function clearCanvas(canvas) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function strokeOverlay(ctx, points, radius, style) {
  ctx.fillStyle = style;
  ctx.strokeStyle = style;
  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0][0], points[0][1], radius, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.lineWidth = radius * 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i][0], points[i][1]);
  }
  ctx.stroke();
}

function drawOverlay(canvas, points, radius, blurSigma, colorStyle, opacity) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (points.length === 0) return;
  if (blurSigma > 0) strokeOverlay(ctx, points, radius, "rgba(255, 255, 255, 0.45)");
  if (opacity > 0) strokeOverlay(ctx, points, radius, colorStyle);
}

function drawCropOverlay(canvas, area) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!area || area.width <= 0 || area.height <= 0) return;
  ctx.save();
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.clearRect(area.x, area.y, area.width, area.height);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(
    area.x + 0.5,
    area.y + 0.5,
    Math.max(0, area.width - 1),
    Math.max(0, area.height - 1),
  );
  ctx.setLineDash([]);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 1;
  // Eight handles: the corners and the middle of each side.
  for (const fx of [0, 0.5, 1]) {
    for (const fy of [0, 0.5, 1]) {
      if (fx === 0.5 && fy === 0.5) continue;
      const x = area.x + area.width * fx - 5;
      const y = area.y + area.height * fy - 5;
      ctx.fillRect(x, y, 10, 10);
      ctx.strokeRect(x, y, 10, 10);
    }
  }
  ctx.restore();
}

// Which part of the frame is under the pointer: sides to resize, "move", or null.
function cropHit(area, x, y) {
  if (!area) return null;
  const reach = 12;
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  if (x < area.x - reach || x > right + reach || y < area.y - reach || y > bottom + reach) {
    return null;
  }
  const sides = {
    left: Math.abs(x - area.x) <= reach && Math.abs(x - area.x) <= Math.abs(x - right),
    right: Math.abs(x - right) <= reach && Math.abs(x - right) < Math.abs(x - area.x),
    top: Math.abs(y - area.y) <= reach && Math.abs(y - area.y) <= Math.abs(y - bottom),
    bottom: Math.abs(y - bottom) <= reach && Math.abs(y - bottom) < Math.abs(y - area.y),
  };
  return sides.left || sides.right || sides.top || sides.bottom ? sides : "move";
}

function cropCursor(hit) {
  if (!hit) return "crosshair";
  if (hit === "move") return "move";
  if ((hit.left && hit.top) || (hit.right && hit.bottom)) return "nwse-resize";
  if ((hit.right && hit.top) || (hit.left && hit.bottom)) return "nesw-resize";
  return hit.left || hit.right ? "ew-resize" : "ns-resize";
}

// The frame after dragging from the start point to (x, y), kept inside the image.
function dragCrop({ base, hit, startX, startY }, x, y, maxWidth, maxHeight) {
  if (hit === "move") {
    return {
      ...base,
      x: Math.max(0, Math.min(maxWidth - base.width, base.x + x - startX)),
      y: Math.max(0, Math.min(maxHeight - base.height, base.y + y - startY)),
    };
  }
  let x1 = hit ? base.x : startX;
  let y1 = hit ? base.y : startY;
  let x2 = hit ? base.x + base.width : x;
  let y2 = hit ? base.y + base.height : y;
  if (hit?.left) x1 = x;
  if (hit?.right) x2 = x;
  if (hit?.top) y1 = y;
  if (hit?.bottom) y2 = y;
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

// Undo works for the last 14 steps only (the real limit is in src/editor.rs).
// Older edits stay on the image and can still be cleared with Reset.
export const UNDO_LIMIT = 14;

const MIN_CROP_SCREEN_PX = 8;
const ZOOM_STEPS = [1, 1.5, 2, 3, 4];
// JPEG and WebP quality when saving, from 0 to 1.
const SAVE_QUALITY = 0.92;

// The closest parent that can scroll, which is what "move" mode drags.
function scrollParent(node) {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const { overflow, overflowX, overflowY } = getComputedStyle(el);
    if (/auto|scroll/.test(overflow + overflowX + overflowY)) return el;
  }
  return document.scrollingElement;
}

export function useBlurEditor({ src, sigma = 12, allowLargeImages = false, onError }) {
  const [settings, setSettings] = useState({
    dotSize: 24,
    blurEnabled: true,
    blurLevel: sigma,
    color: "#ff0000",
    opacity: 40,
    maxLayers: 3,
  });
  const [mode, setModeState] = useState("brush");
  const [cropArea, setCropArea] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [canUndo, setCanUndo] = useState(false);
  const [canReset, setCanReset] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [errorCode, setErrorCode] = useState(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // Shows the message, keeps the code for translating, and tells the app.
  function fail(err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = err?.code ?? "UNKNOWN";
    setError(message);
    setErrorCode(code);
    onErrorRef.current?.({ code, message });
  }
  // Set when the image is over the default size limits and the caller has not allowed that.
  const [largeImage, setLargeImage] = useState(null);

  const canvasRef = useRef(null);
  const overlayRef = useRef(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const workerRef = useRef(null);
  const pendingRef = useRef(new Map());
  const nextReqIdRef = useRef(0);
  const generationRef = useRef(0);

  const originalBytesRef = useRef(null);
  const mimeTypeRef = useRef("");
  const sizeRef = useRef({ width: 0, height: 0 });
  const zoomRef = useRef(1);
  const modeRef = useRef("brush");
  const cropAreaRef = useRef(null);
  const activeStrokeRef = useRef(null);
  const activeCropRef = useRef(null);
  const activePanRef = useRef(null);
  const pendingLargeRef = useRef(null);
  const allowLargeRef = useRef(allowLargeImages);
  allowLargeRef.current = allowLargeImages;
  const pendingLayoutRef = useRef(0);
  const lastEditRef = useRef(Promise.resolve());
  const canUndoRef = useRef(false);
  const canResetRef = useRef(false);
  const busyRef = useRef(false);
  const readyRef = useRef(false);

  function setBusyState(next) {
    busyRef.current = next;
    setBusy(next);
  }

  function resetCursor() {
    const overlay = overlayRef.current;
    if (overlay) overlay.style.cursor = modeRef.current === "move" ? "grab" : "crosshair";
  }

  // Drops anything unfinished; this also leaves crop mode, so any other action cancels a crop.
  function clearSelection() {
    if (modeRef.current === "crop") {
      modeRef.current = "brush";
      setModeState("brush");
    }
    activePanRef.current = null;
    activeStrokeRef.current = null;
    activeCropRef.current = null;
    cropAreaRef.current = null;
    setCropArea(null);
    clearCanvas(overlayRef.current);
    resetCursor();
  }

  function applyReply({ patch, viewWidth, viewHeight, canUndo: nextUndo, canReset: nextReset }) {
    const canvas = canvasRef.current;
    if (canvas) {
      if (canvas.width !== viewWidth || canvas.height !== viewHeight) {
        canvas.width = viewWidth;
        canvas.height = viewHeight;
      }
      if (patch && patch.width > 0) {
        const pixels = new Uint8ClampedArray(
          patch.pixels.buffer,
          patch.pixels.byteOffset,
          patch.pixels.byteLength,
        );
        canvas
          .getContext("2d")
          ?.putImageData(new ImageData(pixels, patch.width, patch.height), patch.x, patch.y);
      }
    }
    if (sizeRef.current.width !== viewWidth || sizeRef.current.height !== viewHeight) {
      const nextSize = { width: viewWidth, height: viewHeight };
      sizeRef.current = nextSize;
      setSize(nextSize);
    }
    canUndoRef.current = nextUndo;
    canResetRef.current = nextReset;
    setCanUndo(nextUndo);
    setCanReset(nextReset);
  }

  function callWorker(type, payload, transfer = []) {
    const worker = workerRef.current;
    if (!worker) return Promise.reject(new Error("Worker is not available"));
    const id = (nextReqIdRef.current += 1);
    return new Promise((resolve, reject) => {
      pendingRef.current.set(id, { resolve, reject });
      worker.postMessage({ id, type, ...payload }, transfer);
    });
  }

  function runEdit(type, payload, transfer = [], isLayout = false) {
    if (!readyRef.current) return;
    const gen = generationRef.current;
    setError(null);
    setErrorCode(null);
    if (isLayout) pendingLayoutRef.current += 1;

    const p = callWorker(type, payload, transfer)
      .then((res) => {
        if (gen === generationRef.current) applyReply(res);
      })
      .catch((err) => {
        if (gen === generationRef.current) {
          fail(err);
        }
      })
      .finally(() => {
        if (isLayout && gen === generationRef.current) {
          pendingLayoutRef.current = Math.max(0, pendingLayoutRef.current - 1);
        }
      });

    lastEditRef.current = p;
  }

  useEffect(() => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    workerRef.current = worker;

    worker.onmessage = (event) => {
      const { id, ok, error: errMsg, code, ...res } = event.data;
      const entry = pendingRef.current.get(id);
      if (!entry) return;
      pendingRef.current.delete(id);
      if (ok) entry.resolve(res);
      else entry.reject(Object.assign(new Error(errMsg), { code }));
    };

    worker.onerror = (event) => {
      const err = Object.assign(new Error(event?.message || "Worker error"), { code: "WORKER_FAILED" });
      for (const { reject } of pendingRef.current.values()) {
        reject(err);
      }
      pendingRef.current.clear();
    };

    return () => {
      generationRef.current += 1;
      for (const { reject } of pendingRef.current.values()) {
        reject(Object.assign(new Error("Worker terminated"), { code: "WORKER_FAILED" }));
      }
      pendingRef.current.clear();
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  function holdLargeImage(bytes) {
    pendingLargeRef.current = bytes;
    setLargeImage({ size: bytes.length });
  }

  // Rust rejects non-images here, so the page itself never has to load the wasm.
  async function loadBytes(bytes, large, gen) {
    let res;
    try {
      res = await callWorker("load", {
        bytes,
        large,
        sigma: settingsRef.current.blurLevel,
        maxLayers: settingsRef.current.maxLayers,
      });
    } catch (err) {
      if (gen !== generationRef.current) return;
      // Over the default limits: ask first instead of failing.
      if (err.code === "TOO_MANY_PIXELS" && !large) holdLargeImage(bytes);
      else throw err;
      return;
    }
    if (gen !== generationRef.current) return;
    pendingLargeRef.current = null;
    setLargeImage(null);
    originalBytesRef.current = bytes;
    mimeTypeRef.current = res.mimeType;
    applyReply(res);
    readyRef.current = true;
    setReady(true);
  }

  useEffect(() => {
    generationRef.current += 1;
    const gen = generationRef.current;

    pendingLargeRef.current = null;
    setLargeImage(null);
    originalBytesRef.current = null;
    mimeTypeRef.current = "";
    sizeRef.current = { width: 0, height: 0 };
    setSize({ width: 0, height: 0 });
    zoomRef.current = 1;
    setZoom(1);
    modeRef.current = "brush";
    setModeState("brush");
    clearSelection();
    pendingLayoutRef.current = 0;
    lastEditRef.current = Promise.resolve();
    readyRef.current = false;
    canUndoRef.current = false;
    canResetRef.current = false;
    setReady(false);
    setCanUndo(false);
    setCanReset(false);
    setError(null);
    setErrorCode(null);
    clearCanvas(canvasRef.current);

    if (!src) {
      setBusyState(false);
      return () => {
        generationRef.current += 1;
      };
    }

    setBusyState(true);
    fetchImageBytes(src, LARGEST_MAX_BYTES)
      .then((bytes) => {
        if (gen !== generationRef.current) return;
        if (bytes.length > DEFAULT_MAX_BYTES && !allowLargeRef.current) {
          holdLargeImage(bytes);
          return;
        }
        return loadBytes(bytes, allowLargeRef.current, gen);
      })
      .catch((err) => {
        if (gen !== generationRef.current) return;
        fail(err);
      })
      .finally(() => {
        if (gen !== generationRef.current) return;
        setBusyState(false);
      });

    return () => {
      generationRef.current += 1;
    };
  }, [src]);

  // Opens the image that was held back for being large.
  const openLargeImage = useCallback(() => {
    const bytes = pendingLargeRef.current;
    if (!bytes) return;
    const gen = generationRef.current;
    setLargeImage(null);
    setBusyState(true);
    setError(null);
    setErrorCode(null);
    loadBytes(bytes, true, gen)
      .catch((err) => {
        if (gen === generationRef.current) fail(err);
      })
      .finally(() => {
        if (gen === generationRef.current) setBusyState(false);
      });
  }, []);

  const updateSettings = useCallback((patch) => {
    const prev = settingsRef.current;
    const next = { ...prev, ...patch };
    settingsRef.current = next;
    setSettings(next);
    if (modeRef.current === "crop") clearSelection();
    if (patch.maxLayers !== undefined && patch.maxLayers !== prev.maxLayers && readyRef.current) {
      runEdit("maxLayers", { maxLayers: next.maxLayers });
    }
  }, []);

  const setMode = useCallback((nextMode) => {
    const normalized = nextMode === "crop" || nextMode === "move" ? nextMode : "brush";
    if (normalized !== modeRef.current) clearSelection();
    modeRef.current = normalized;
    setModeState(normalized);
    resetCursor();
  }, []);

  const rotateLeft = useCallback(() => {
    if (!readyRef.current) return;
    clearSelection();
    runEdit("rotate", { clockwise: false }, [], true);
  }, []);

  const rotateRight = useCallback(() => {
    if (!readyRef.current) return;
    clearSelection();
    runEdit("rotate", { clockwise: true }, [], true);
  }, []);

  const cancelCrop = useCallback(() => {
    if (modeRef.current === "crop") clearSelection();
  }, []);

  const applyCrop = useCallback(() => {
    const area = cropAreaRef.current;
    const overlay = overlayRef.current;
    const { width: viewW, height: viewH } = sizeRef.current;
    if (!readyRef.current || !area || !overlay || viewW <= 0 || viewH <= 0) return;
    if (area.width < MIN_CROP_SCREEN_PX || area.height < MIN_CROP_SCREEN_PX) return;

    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const scaleX = viewW / rect.width;
    const scaleY = viewH / rect.height;
    const x1 = Math.max(0, Math.min(viewW, Math.round(area.x * scaleX)));
    const y1 = Math.max(0, Math.min(viewH, Math.round(area.y * scaleY)));
    const x2 = Math.max(0, Math.min(viewW, Math.round((area.x + area.width) * scaleX)));
    const y2 = Math.max(0, Math.min(viewH, Math.round((area.y + area.height) * scaleY)));
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);
    if (width <= 0 || height <= 0) return;

    clearSelection();
    runEdit("crop", { x, y, width, height }, [], true);
  }, []);

  const undo = useCallback(() => {
    if (!readyRef.current || !canUndoRef.current) return;
    clearSelection();
    runEdit("undo", {}, [], true);
  }, []);

  const reset = useCallback(() => {
    if (!readyRef.current || !canResetRef.current) return;
    clearSelection();
    runEdit("reset", {}, [], true);
  }, []);

  function applyZoom(next) {
    if (next === zoomRef.current) return;
    zoomRef.current = next;
    setZoom(next);
    clearSelection();
    // Nothing to move around at 100%.
    if (next === 1 && modeRef.current === "move") {
      modeRef.current = "brush";
      setModeState("brush");
      resetCursor();
    }
  }

  const zoomIn = useCallback(() => {
    const next = ZOOM_STEPS.find((step) => step > zoomRef.current);
    if (next !== undefined) applyZoom(next);
  }, []);

  const zoomOut = useCallback(() => {
    for (let i = ZOOM_STEPS.length - 1; i >= 0; i -= 1) {
      if (ZOOM_STEPS[i] < zoomRef.current) {
        applyZoom(ZOOM_STEPS[i]);
        return;
      }
    }
  }, []);

  const resetZoom = useCallback(() => {
    applyZoom(1);
  }, []);

  const save = useCallback(async () => {
    if (!readyRef.current || !originalBytesRef.current) {
      throw new Error("Editor is not ready");
    }
    const gen = generationRef.current;
    if (modeRef.current === "crop") clearSelection();
    setBusyState(true);
    setError(null);
    setErrorCode(null);
    try {
      while (true) {
        const pending = lastEditRef.current;
        await pending;
        if (lastEditRef.current === pending) break;
      }
      if (gen !== generationRef.current) throw new Error("Editor reloaded");
      if (!canResetRef.current) {
        return new Blob([originalBytesRef.current], { type: mimeTypeRef.current });
      }
      // The canvas already holds the finished image: the browser writes the file.
      return await new Promise((resolve, reject) => {
        canvasRef.current?.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("The image could not be saved"))),
          mimeTypeRef.current,
          SAVE_QUALITY,
        );
      });
    } catch (err) {
      if (gen === generationRef.current) {
        fail(err);
      }
      throw err;
    } finally {
      if (gen === generationRef.current) {
        setBusyState(false);
      }
    }
  }, []);

  function onPointerDown(e) {
    if (!readyRef.current || pendingLayoutRef.current > 0) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    const overlay = overlayRef.current;
    const { width: viewW, height: viewH } = sizeRef.current;
    if (!overlay || viewW <= 0 || viewH <= 0) return;

    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.preventDefault();
    overlay.setPointerCapture(e.pointerId);
    if (modeRef.current === "move") {
      activePanRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, el: scrollParent(overlay) };
      overlay.style.cursor = "grabbing";
      return;
    }
    overlay.width = Math.round(rect.width);
    overlay.height = Math.round(rect.height);

    if (modeRef.current === "crop") {
      const sx = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const sy = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      // Grabbing a handle or the inside edits the frame; anywhere else starts a new one.
      const base = cropAreaRef.current;
      const hit = cropHit(base, sx, sy);
      // A press outside the frame cancels the crop.
      if (base && !hit) {
        clearSelection();
        return;
      }
      activeCropRef.current = { pointerId: e.pointerId, startX: sx, startY: sy, base, hit };
      const area = hit ? base : { x: sx, y: sy, width: 0, height: 0 };
      cropAreaRef.current = area;
      setCropArea(area);
      drawCropOverlay(overlay, area);
      return;
    }

    const scaleX = viewW / rect.width;
    const scaleY = viewH / rect.height;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const nx = sx * scaleX;
    const ny = sy * scaleY;

    const cur = settingsRef.current;
    const screenRadius = cur.dotSize / 2;
    const shownRadius = screenRadius * scaleX;
    const blurSigma = cur.blurEnabled ? cur.blurLevel : 0;
    // A new blur level blurs the whole image once: start it while the pen is still down.
    if (blurSigma > 0) callWorker("prepare", { sigma: blurSigma }).catch(() => {});
    const [r, g, b] = parseHexColor(cur.color);
    const opacity = cur.opacity / 100;
    const colorStyle = `rgba(${r}, ${g}, ${b}, ${opacity})`;

    const stroke = {
      pointerId: e.pointerId,
      screenRadius,
      shownRadius,
      blurSigma,
      r,
      g,
      b,
      opacity,
      colorStyle,
      lastNx: nx,
      lastNy: ny,
      screenPoints: [[sx, sy]],
      segments: [nx, ny, nx, ny, shownRadius, 0, blurSigma, r, g, b, opacity],
    };

    activeStrokeRef.current = stroke;
    drawOverlay(overlay, stroke.screenPoints, screenRadius, blurSigma, colorStyle, opacity);
  }

  function onPointerMove(e) {
    const overlay = overlayRef.current;
    const { width: viewW, height: viewH } = sizeRef.current;
    if (!overlay || viewW <= 0 || viewH <= 0) return;

    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const pan = activePanRef.current;
    if (pan) {
      if (pan.pointerId !== e.pointerId) return;
      pan.el.scrollLeft -= e.clientX - pan.x;
      pan.el.scrollTop -= e.clientY - pan.y;
      pan.x = e.clientX;
      pan.y = e.clientY;
      return;
    }

    const crop = activeCropRef.current;
    if (!crop && modeRef.current === "crop") {
      const hover = cropHit(cropAreaRef.current, e.clientX - rect.left, e.clientY - rect.top);
      overlay.style.cursor = cropCursor(hover);
      return;
    }
    if (crop && crop.pointerId === e.pointerId) {
      const sx = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const sy = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const area = dragCrop(crop, sx, sy, rect.width, rect.height);
      cropAreaRef.current = area;
      setCropArea(area);
      drawCropOverlay(overlay, area);
      return;
    }

    const stroke = activeStrokeRef.current;
    if (!stroke || stroke.pointerId !== e.pointerId) return;

    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const nx = sx * (viewW / rect.width);
    const ny = sy * (viewH / rect.height);
    const dx = nx - stroke.lastNx;
    const dy = ny - stroke.lastNy;
    const minStep = stroke.shownRadius / 4;

    if (dx * dx + dy * dy < minStep * minStep) return;

    stroke.segments.push(
      stroke.lastNx,
      stroke.lastNy,
      nx,
      ny,
      stroke.shownRadius,
      0,
      stroke.blurSigma,
      stroke.r,
      stroke.g,
      stroke.b,
      stroke.opacity,
    );
    stroke.lastNx = nx;
    stroke.lastNy = ny;
    stroke.screenPoints.push([sx, sy]);
    drawOverlay(
      overlay,
      stroke.screenPoints,
      stroke.screenRadius,
      stroke.blurSigma,
      stroke.colorStyle,
      stroke.opacity,
    );
  }

  function onPointerEnd(e) {
    const overlay = overlayRef.current;
    const releaseCapture = () => {
      if (!overlay) return;
      try {
        overlay.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture was already released.
      }
    };

    if (activePanRef.current?.pointerId === e.pointerId) {
      activePanRef.current = null;
      releaseCapture();
      resetCursor();
      return;
    }

    const crop = activeCropRef.current;
    if (crop && crop.pointerId === e.pointerId) {
      activeCropRef.current = null;
      releaseCapture();
      const area = cropAreaRef.current;
      if (
        e.type === "pointercancel" ||
        !area ||
        area.width < MIN_CROP_SCREEN_PX ||
        area.height < MIN_CROP_SCREEN_PX
      ) {
        // A click without a drag: cancel the crop.
        clearSelection();
      }
      return;
    }

    const stroke = activeStrokeRef.current;
    if (!stroke || stroke.pointerId !== e.pointerId) return;

    activeStrokeRef.current = null;
    clearCanvas(overlay);
    releaseCapture();

    if (e.type === "pointercancel" || !readyRef.current) return;

    const segments = new Float32Array(stroke.segments);
    runEdit("stroke", { segments }, [segments.buffer]);
  }

  return {
    canvasRef,
    overlayProps: {
      ref: overlayRef,
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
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
    zoom,
    zoomIn,
    zoomOut,
    resetZoom,
    size,
    canUndo,
    canReset,
    ready,
    busy,
    error,
    errorCode,
    largeImage,
    openLargeImage,
  };
}

export function BlurEditor({
  src,
  sigma = 12,
  onSave,
  defaultOptionsVisible = true,
  allowLargeImages = false,
  onError,
  errorMessages,
  className,
}) {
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
    zoom,
    zoomIn,
    zoomOut,
    resetZoom,
    size,
    canUndo,
    canReset,
    ready,
    busy,
    error,
    errorCode,
    largeImage,
    openLargeImage,
  } = useBlurEditor({ src, sigma, allowLargeImages, onError });
  const [optionsVisible, setOptionsVisible] = useState(defaultOptionsVisible);
  const scrollRef = useRef(null);
  const rootRef = useRef(null);
  const prevZoomRef = useRef(zoom);
  const scrollPosRef = useRef({ left: 0, top: 0 });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const prevZoom = prevZoomRef.current;
    prevZoomRef.current = zoom;
    if (!el || prevZoom === zoom) return;

    const ratio = zoom / prevZoom;
    const centerX = scrollPosRef.current.left + el.clientWidth / 2;
    const centerY = scrollPosRef.current.top + el.clientHeight / 2;
    el.scrollLeft = centerX * ratio - el.clientWidth / 2;
    el.scrollTop = centerY * ratio - el.clientHeight / 2;
    scrollPosRef.current = { left: el.scrollLeft, top: el.scrollTop };
  }, [zoom]);

  // A press on anything but the image or a control cancels the crop.
  useEffect(() => {
    if (mode !== "crop") return undefined;
    function onOutside(e) {
      const el = scrollRef.current;
      const onScrollbar = e.target === el && (e.offsetX >= el.clientWidth || e.offsetY >= el.clientHeight);
      const onControl =
        rootRef.current?.contains(e.target) && e.target.closest("canvas, button, input, select, label");
      if (!onScrollbar && !onControl) cancelCrop();
    }
    document.addEventListener("pointerdown", onOutside, true);
    return () => document.removeEventListener("pointerdown", onOutside, true);
  }, [mode, cancelCrop]);

  function handleKeyDown(e) {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
    } else if (mode === "crop" && e.key === "Escape") {
      e.preventDefault();
      cancelCrop();
    } else if (mode === "crop" && e.key === "Enter" && cropArea) {
      e.preventDefault();
      applyCrop();
    }
  }

  async function handleSave() {
    if (typeof onSave !== "function") return;
    try {
      onSave(await save());
    } catch {
      // The hook already shows the message in `error`.
    }
  }

  const rowStyle = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px", marginTop: "8px" };
  const labelStyle = { display: "flex", alignItems: "center", gap: "6px" };

  return createElement(
    "div",
    {
      ref: rootRef,
      className,
      tabIndex: -1,
      style: { outline: "none" },
      onKeyDown: handleKeyDown,
      // Painting calls preventDefault, so focus by hand or Cmd/Ctrl+Z never arrives.
      onPointerDown: (e) => e.currentTarget.focus({ preventScroll: true }),
    },
    createElement(
      "div",
      {
        ref: scrollRef,
        onScroll: (e) => {
          scrollPosRef.current = {
            left: e.currentTarget.scrollLeft,
            top: e.currentTarget.scrollTop,
          };
        },
        style: { overflow: "auto", maxHeight: "70vh" },
      },
      createElement(
        "div",
        {
          style: {
            position: "relative",
            width:
              size.width > 0 && size.height > 0
                ? `calc(min(100%, ${(70 * size.width) / size.height}vh, ${size.width}px) * ${zoom})`
                : "fit-content",
            userSelect: "none",
          },
        },
        createElement("canvas", {
          ref: canvasRef,
          // Capped by the wrapper width so that a tall or rotated photo does not push the controls off screen at 100%.
          style: { display: "block", width: "100%", height: "auto" },
        }),
        createElement("canvas", {
          ...overlayProps,
          style: {
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            touchAction: "none",
            cursor: mode === "move" ? "grab" : "crosshair",
          },
        }),
      ),
    ),
    largeImage
      ? createElement(
          "div",
          { role: "alert", style: { margin: "8px 0" } },
          `This image is large (${(largeImage.size / 1048576).toFixed(1)} MiB) and may be slow or run out of memory on weak devices. `,
          createElement("button", { type: "button", onClick: openLargeImage }, "Open anyway"),
        )
      : null,
    error
      ? createElement("p", { role: "alert", style: { color: "crimson", margin: "8px 0" } }, errorMessages?.[errorCode] ?? error)
      : null,
    createElement(
      "div",
      { style: rowStyle },
      createElement(
        "button",
        {
          type: "button",
          "aria-expanded": optionsVisible,
          onClick: () => setOptionsVisible((v) => !v),
        },
        optionsVisible ? "Hide options" : "Show options",
      ),
      createElement(
        "button",
        { type: "button", disabled: !ready || busy, onClick: rotateLeft },
        "Rotate left",
      ),
      createElement(
        "button",
        { type: "button", disabled: !ready || busy, onClick: rotateRight },
        "Rotate right",
      ),
      createElement(
        "button",
        {
          type: "button",
          "aria-pressed": mode === "crop",
          disabled: !ready || busy,
          onClick: () => (mode === "crop" ? cancelCrop() : setMode("crop")),
        },
        "Crop",
      ),
      mode === "crop"
        ? createElement(
            "button",
            { type: "button", disabled: !cropArea, onClick: applyCrop },
            "Apply crop",
          )
        : null,
      mode === "crop"
        ? createElement("button", { type: "button", onClick: cancelCrop }, "Cancel")
        : null,
      createElement(
        "button",
        { type: "button", disabled: !canUndo, onClick: undo },
        "Undo",
      ),
      createElement(
        "button",
        { type: "button", disabled: !canReset, onClick: reset },
        "Reset",
      ),
      createElement(
        "button",
        { type: "button", disabled: !ready || busy, onClick: handleSave },
        "Save",
      ),
      // Kept together so the three never split across lines.
      createElement(
        "span",
        { style: { display: "inline-flex", gap: "4px" } },
        createElement(
          "button",
          {
            type: "button",
            "aria-label": "Zoom out",
            disabled: !ready || zoom <= 1,
            onClick: zoomOut,
          },
          "-",
        ),
        createElement(
          "button",
          {
            type: "button",
            disabled: !ready || zoom === 1,
            onClick: resetZoom,
          },
          `${Math.round(zoom * 100)}%`,
        ),
        createElement(
          "button",
          {
            type: "button",
            "aria-label": "Zoom in",
            disabled: !ready || zoom >= 4,
            onClick: zoomIn,
          },
          "+",
        ),
        zoom > 1
          ? createElement(
              "button",
              {
                type: "button",
                "aria-pressed": mode === "move",
                onClick: () => setMode(mode === "move" ? "brush" : "move"),
              },
              mode === "move" ? "Paint" : "Move",
            )
          : null,
      ),
      createElement("small", null, `Undo works for the last ${UNDO_LIMIT} steps`),
    ),
    optionsVisible
      ? createElement(
          "div",
          { style: rowStyle },
          createElement(
            "label",
            { style: labelStyle },
            "Dot size (",
            settings.dotSize,
            "px)",
            createElement("input", {
              type: "range",
              min: 4,
              max: 80,
              value: settings.dotSize,
              onChange: (e) => updateSettings({ dotSize: Number(e.target.value) }),
            }),
          ),
          createElement(
            "label",
            { style: labelStyle },
            createElement("input", {
              type: "checkbox",
              checked: settings.blurEnabled,
              onChange: (e) => updateSettings({ blurEnabled: e.target.checked }),
            }),
            "Blur",
          ),
          createElement(
            "label",
            { style: labelStyle },
            "Blur level (",
            settings.blurLevel,
            ")",
            createElement("input", {
              type: "range",
              min: 1,
              max: 50,
              value: settings.blurLevel,
              disabled: !settings.blurEnabled,
              onChange: (e) => updateSettings({ blurLevel: Number(e.target.value) }),
            }),
          ),
          createElement(
            "label",
            { style: labelStyle },
            "Colour",
            createElement("input", {
              type: "color",
              value: settings.color,
              onChange: (e) => updateSettings({ color: e.target.value }),
            }),
          ),
          createElement(
            "label",
            { style: labelStyle },
            "Colour opacity (",
            settings.opacity,
            "%)",
            createElement("input", {
              type: "range",
              min: 0,
              max: 100,
              value: settings.opacity,
              onChange: (e) => updateSettings({ opacity: Number(e.target.value) }),
            }),
          ),
          createElement(
            "label",
            { style: labelStyle },
            "Max layers",
            createElement(
              "select",
              {
                value: settings.maxLayers,
                onChange: (e) => updateSettings({ maxLayers: Number(e.target.value) }),
              },
              createElement("option", { value: 1 }, "1"),
              createElement("option", { value: 2 }, "2"),
              createElement("option", { value: 3 }, "3"),
            ),
          ),
        )
      : null,
  );
}
