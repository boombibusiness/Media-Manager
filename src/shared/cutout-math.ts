export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export function isValidPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/**
 * Computes the tightest bounding box enclosing all pixels whose alpha channel exceeds
 * `alphaThreshold` (default 8 out of 255). Returns null if the entire image is transparent.
 */
export function computeTransparentTrimBounds(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  alphaThreshold = 8
): CropRect | null {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return null;
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const alpha = rgba[rowOffset + x * 4 + 3];
      if (alpha > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

/**
 * Clamps a crop rectangle cleanly inside [0..imgWidth, 0..imgHeight] as integer pixel bounds
 * guaranteed to be at least 1x1.
 */
export function clampCropRect(
  rect: CropRect,
  imgWidth: number,
  imgHeight: number
): CropRect {
  const safeW = Math.max(1, Math.floor(imgWidth));
  const safeH = Math.max(1, Math.floor(imgHeight));

  const x1 = Math.max(0, Math.min(safeW - 1, Math.floor(Math.min(rect.x, rect.x + rect.width))));
  const y1 = Math.max(0, Math.min(safeH - 1, Math.floor(Math.min(rect.y, rect.y + rect.height))));
  const x2 = Math.max(x1 + 1, Math.min(safeW, Math.ceil(Math.max(rect.x, rect.x + rect.width))));
  const y2 = Math.max(y1 + 1, Math.min(safeH, Math.ceil(Math.max(rect.y, rect.y + rect.height))));

  return {
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
  };
}
