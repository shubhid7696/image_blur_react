export function preload(): Promise<void>;
export function fetchImageBytes(url: string): Promise<Uint8Array>;
export function blurImageUrl(url: string, sigma: number): Promise<Blob>;
/**
 * Apply brush strokes to an encoded image.
 *
 * `segments` is a flat list of 11 numbers per segment:
 * `[x1, y1, x2, y2, radius, strokeId, blur, red, green, blue, opacity]`
 * where `blur` is `0` (colour only) or a blur sigma `> 0` and `<= 100`,
 * `red`/`green`/`blue` are `0..255`, and `opacity` is `0..1` (`0` applies no colour).
 * Consecutive segments with the same `strokeId` form one stroke without internal
 * opacity buildup.
 *
 * `maxLayers` (`1`, `2`, or `3`, default `3`) caps how many of the newest
 * strokes covering each pixel are kept. At each pixel, the base is the original
 * blurred with the strongest sigma among the counted strokes (or the untouched
 * original if none blurs), and each counted stroke's colour is composited
 * source-over in drawing order.
 */
export function blurBrush(
  bytes: Uint8Array,
  segments: Float32Array | number[],
  maxLayers?: 1 | 2 | 3,
): Promise<Blob>;
export function toImageBlob(bytes: Uint8Array): Promise<Blob>;
