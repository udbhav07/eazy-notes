import { SCREENSHOT_MIN_SIDE_PX } from './constants.ts';
import { AppError } from './errors.ts';

/** A rectangle; CSS px from the overlay, device px for the result. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A drag smaller than 5×5 CSS px is a silent cancel (M-13). */
export function isTooSmall(rect: Rect): boolean {
  return rect.width < SCREENSHOT_MIN_SIDE_PX || rect.height < SCREENSHOT_MIN_SIDE_PX;
}

/**
 * Maps the overlay's CSS-px rectangle onto the captured bitmap (M-12). `scale = bitmapWidth / innerWidth`
 * covers both display scaling and page zoom. Edges are rounded and clamped to the bitmap.
 * Throws `capture-failed` when nothing of the rectangle lies on the bitmap.
 */
export function crop(
  rect: Rect,
  innerWidth: number,
  bitmap: { width: number; height: number },
): Rect {
  const scale = bitmap.width / innerWidth;
  const clamp = (value: number, max: number): number =>
    Math.min(Math.max(Math.round(value * scale), 0), max);
  const left = clamp(rect.x, bitmap.width);
  const top = clamp(rect.y, bitmap.height);
  const right = clamp(rect.x + rect.width, bitmap.width);
  const bottom = clamp(rect.y + rect.height, bitmap.height);
  if (!(right > left && bottom > top)) throw new AppError('capture-failed');
  return { x: left, y: top, width: right - left, height: bottom - top };
}
