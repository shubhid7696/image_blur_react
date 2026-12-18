export function preload(): Promise<void>;
export function fetchImageBytes(url: string): Promise<Uint8Array>;
/** Blurs a whole image and returns it in the same format (the browser reads and writes the file). */
export function blurImageUrl(url: string, sigma: number): Promise<Blob>;
/** The file type judged by the first bytes: "image/png", "image/jpeg", "image/webp", or "" for anything else. */
export function imageType(bytes: Uint8Array): string;
/** Pixel caps: the default, and the highest `allowLargeImages` can reach. */
export const DEFAULT_MAX_PIXELS: number;
export const LARGEST_MAX_PIXELS: number;
