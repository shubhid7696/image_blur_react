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
}

/** Undo works for the last 14 steps only (enforced in src/editor.rs). */
export const UNDO_LIMIT: number;

export function useBlurEditor(options: UseBlurEditorOptions): UseBlurEditorResult;

export interface BlurEditorProps {
  src: string;
  sigma?: number;
  onSave?: (blob: Blob) => void;
  defaultOptionsVisible?: boolean;
  className?: string;
}

export function BlurEditor(props: BlurEditorProps): ReactElement | null;
