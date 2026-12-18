import type { PointerEventHandler, ReactElement, RefObject } from "react";

export interface BlurEditorSettings {
  dotSize: number;
  blurEnabled: boolean;
  blurLevel: number;
  color: string;
  opacity: number;
  maxLayers: 1 | 2 | 3;
}

export interface UseBlurEditorOptions {
  src: string;
  sigma?: number;
  /** Open images over 20 MiB or 40 million pixels without asking first. Default false. */
  allowLargeImages?: boolean;
  /** Called with every failure. */
  onError?: (error: { code: ErrorCode; message: string }) => void;
}

export interface BlurEditorOverlayProps {
  ref: RefObject<HTMLCanvasElement | null>;
  onPointerDown: PointerEventHandler<HTMLCanvasElement>;
  onPointerMove: PointerEventHandler<HTMLCanvasElement>;
  onPointerUp: PointerEventHandler<HTMLCanvasElement>;
  onPointerCancel: PointerEventHandler<HTMLCanvasElement>;
}

export type BlurEditorMode = "brush" | "crop" | "move";

export interface CropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UseBlurEditorResult {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  overlayProps: BlurEditorOverlayProps;
  settings: BlurEditorSettings;
  updateSettings: (patch: Partial<BlurEditorSettings>) => void;
  mode: BlurEditorMode;
  setMode: (mode: BlurEditorMode) => void;
  rotateLeft: () => void;
  rotateRight: () => void;
  cropArea: CropArea | null;
  applyCrop: () => void;
  cancelCrop: () => void;
  undo: () => void;
  reset: () => void;
  save: () => Promise<Blob>;
  zoom: number;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  size: { width: number; height: number };
  canUndo: boolean;
  canReset: boolean;
  ready: boolean;
  busy: boolean;
  error: string | null;
  /** Never changes, so you can translate it; see `ErrorCode`. `null` when there is no error. */
  errorCode: ErrorCode | null;
  /** Set when the image is over the default limits and was held back; show a warning and call `openLargeImage`. */
  largeImage: { size: number } | null;
  openLargeImage: () => void;
}

/** Undo works for the last 14 steps only (enforced in src/editor.rs). */
export const UNDO_LIMIT: number;

export function useBlurEditor(options: UseBlurEditorOptions): UseBlurEditorResult;

export type ErrorCode =
  | "INVALID_SIGMA" | "INVALID_STROKE" | "INVALID_CROP" | "INVALID_MAX_LAYERS" | "INVALID_IMAGE"
  | "INPUT_TOO_LARGE" | "TOO_MANY_PIXELS" | "UNSUPPORTED_FORMAT" | "DAMAGED_IMAGE"
  | "INVALID_URL" | "FETCH_FAILED" | "BROWSER_NOT_SUPPORTED" | "TOO_LARGE_FOR_DEVICE"
  | "WORKER_FAILED" | "NO_IMAGE" | "UNKNOWN";

export interface BlurEditorProps {
  /** Your own text per error code (for other languages); falls back to the English message. */
  errorMessages?: Partial<Record<ErrorCode, string>>;
  src: string;
  sigma?: number;
  onSave?: (blob: Blob) => void;
  defaultOptionsVisible?: boolean;
  allowLargeImages?: boolean;
  /** Called with every failure. */
  onError?: (error: { code: ErrorCode; message: string }) => void;
  className?: string;
}

export function BlurEditor(props: BlurEditorProps): ReactElement | null;
