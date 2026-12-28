import path from 'node:path';
import type sharp from 'sharp';
import type {
  RemoveBgModelSpec,
  RemoveBgOutputMode,
  RemoveBgPostprocessKind,
  RemoveBgPreprocessKind,
} from '../../shared/types';
import { isValidPngBytes } from '../../shared/cutout-math';
import { getUniqueFilePath } from './paths';

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

export type SharpFn = typeof sharp;

/**
 * Converts interleaved HWC RGB uint8 buffer (width * height * 3) into NCHW Float32Array [1, 3, height, width].
 * - 'isnet': (pixel / maxPixel) - 0.5  (with maxPixel === 0 guard)
 * - 'imagenet': ((pixel / 255) - mean[c]) / std[c]
 */
export function preprocessRgbToNchw(
  rgb: Uint8Array,
  width: number,
  height: number,
  mode: RemoveBgPreprocessKind
): Float32Array {
  const pixelCount = width * height;
  if (rgb.length !== pixelCount * 3) {
    throw new Error(`Expected exactly ${pixelCount * 3} RGB bytes, got ${rgb.length}`);
  }

  const out = new Float32Array(3 * pixelCount);

  if (mode === 'isnet') {
    let maxPixel = 0;
    for (let i = 0; i < pixelCount * 3; i++) {
      if (rgb[i] > maxPixel) maxPixel = rgb[i];
    }
    const denom = maxPixel === 0 ? 1 : maxPixel;

    for (let i = 0; i < pixelCount; i++) {
      const base = i * 3;
      out[i] = rgb[base] / denom - 0.5;
      out[pixelCount + i] = rgb[base + 1] / denom - 0.5;
      out[2 * pixelCount + i] = rgb[base + 2] / denom - 0.5;
    }
    return out;
  }

  // 'imagenet'
  for (let i = 0; i < pixelCount; i++) {
    const base = i * 3;
    out[i] = (rgb[base] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
    out[pixelCount + i] = (rgb[base + 1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
    out[2 * pixelCount + i] = (rgb[base + 2] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
  }
  return out;
}

/**
 * Extracts spatial output mask dimensions [outH, outW] from an ONNX output tensor shape
 * such as [1, 1, H, W], [1, H, W], or [H, W].
 */
export function extractOutputMaskDimensions(
  dims: readonly number[] | undefined,
  fallbackSize: number
): { outHeight: number; outWidth: number } {
  if (dims && dims.length >= 2) {
    const outHeight = Number(dims[dims.length - 2]);
    const outWidth = Number(dims[dims.length - 1]);
    if (
      Number.isInteger(outHeight) &&
      outHeight > 0 &&
      Number.isInteger(outWidth) &&
      outWidth > 0
    ) {
      return { outHeight, outWidth };
    }
  }
  return { outHeight: fallbackSize, outWidth: fallbackSize };
}

/**
 * Converts a 1-channel float32 model output [1, 1, outH, outW] into a uint8 alpha mask [0..255].
 * - 'auto': checks if raw output falls outside [-0.01, 1.01] (logits) -> applies sigmoid;
 *           otherwise treats values as [0, 1] probabilities and clamps directly.
 * - 'sigmoid': always applies logistic sigmoid 1 / (1 + exp(-x))
 * - 'minmax': min-max normalizes output to [0, 1]
 */
export function postprocessMaskToAlphaUint8(
  rawOutput: Float32Array | number[],
  pixelCount: number,
  mode: RemoveBgPostprocessKind
): Uint8Array {
  const alpha = new Uint8Array(pixelCount);
  const len = Math.min(pixelCount, rawOutput.length);
  if (len === 0) return alpha;

  let resolvedMode: 'sigmoid' | 'clamp' | 'minmax';
  if (mode === 'auto') {
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (let i = 0; i < len; i++) {
      const v = rawOutput[i];
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
    const isLogits = minVal < -0.01 || maxVal > 1.01;
    resolvedMode = isLogits ? 'sigmoid' : 'clamp';
  } else if (mode === 'sigmoid') {
    resolvedMode = 'sigmoid';
  } else {
    resolvedMode = 'minmax';
  }

  if (resolvedMode === 'sigmoid') {
    for (let i = 0; i < len; i++) {
      const clampedLogit = Math.max(-60, Math.min(60, rawOutput[i]));
      const prob = 1 / (1 + Math.exp(-clampedLogit));
      alpha[i] = Math.round(Math.max(0, Math.min(1, prob)) * 255);
    }
    return alpha;
  }

  if (resolvedMode === 'clamp') {
    for (let i = 0; i < len; i++) {
      const v = Number.isFinite(rawOutput[i]) ? rawOutput[i] : 0;
      alpha[i] = Math.round(Math.max(0, Math.min(1, v)) * 255);
    }
    return alpha;
  }

  // 'minmax'
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < len; i++) {
    const v = rawOutput[i];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const range = maxVal - minVal;
  if (!Number.isFinite(range) || range <= 1e-8) {
    const fallback = Math.round(
      Math.max(0, Math.min(1, Number.isFinite(minVal) ? minVal : 0)) * 255
    );
    alpha.fill(fallback, 0, len);
    return alpha;
  }

  for (let i = 0; i < len; i++) {
    const norm = (rawOutput[i] - minVal) / range;
    alpha[i] = Math.round(Math.max(0, Math.min(1, norm)) * 255);
  }
  return alpha;
}

/**
 * Interleaves full-resolution 3-channel RGB and 1-channel Alpha into 4-channel RGBA.
 */
export function compositeRgbAndAlpha(
  rgb: Uint8Array,
  alpha: Uint8Array,
  pixelCount: number
): Uint8Array {
  const rgba = new Uint8Array(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const rgbIdx = i * 3;
    const rgbaIdx = i * 4;
    rgba[rgbaIdx] = rgb[rgbIdx];
    rgba[rgbaIdx + 1] = rgb[rgbIdx + 1];
    rgba[rgbaIdx + 2] = rgb[rgbIdx + 2];
    rgba[rgbaIdx + 3] = alpha[i];
  }
  return rgba;
}

/**
 * Loads an input image (path or Buffer), normalizes EXIF orientation and colorspace to guaranteed
 * 3-channel sRGB, and produces a `fit: 'fill'` resized RGB buffer for ONNX inference (zero cropping).
 */
export async function prepareRemoveBgImage(
  sharpFn: SharpFn,
  input: string | Buffer,
  inputSize: number
): Promise<{
  origWidth: number;
  origHeight: number;
  origRgb: Buffer;
  resizedRgb: Uint8Array;
}> {
  const fullRes = await sharpFn(input)
    .rotate()
    .removeAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (fullRes.info.channels !== 3) {
    throw new Error(`Expected 3 RGB channels for source image, got ${fullRes.info.channels}`);
  }

  const origWidth = fullRes.info.width;
  const origHeight = fullRes.info.height;

  // Resize directly from the already-rotated 3-channel sRGB buffer with fit: 'fill' so non-square
  // portraits are stretched cleanly to (inputSize x inputSize) with zero cropping.
  const resized = await sharpFn(fullRes.data, {
    raw: { width: origWidth, height: origHeight, channels: 3 },
  })
    .resize(inputSize, inputSize, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (
    resized.info.channels !== 3 ||
    resized.info.width !== inputSize ||
    resized.info.height !== inputSize
  ) {
    throw new Error(
      `Unexpected resized input buffer: ${resized.info.width}x${resized.info.height}x${resized.info.channels}`
    );
  }

  return {
    origWidth,
    origHeight,
    origRgb: fullRes.data,
    resizedRgb: new Uint8Array(
      resized.data.buffer,
      resized.data.byteOffset,
      resized.data.byteLength
    ),
  };
}

/**
 * Resizes a 1-channel raw uint8 alpha mask (outWidth x outHeight) back to (origWidth x origHeight)
 * using `fit: 'fill'` + `.extractChannel(0)` (preventing sharp from expanding 1ch raw to 3ch sRGB),
 * then joins it cleanly as the alpha channel onto the full-resolution 3-channel RGB image.
 */
export async function composeCutoutPngBuffer(
  sharpFn: SharpFn,
  origRgb: Buffer,
  origWidth: number,
  origHeight: number,
  maskAlpha: Uint8Array,
  outWidth: number,
  outHeight: number
): Promise<Buffer> {
  if (maskAlpha.length < outWidth * outHeight) {
    throw new Error(`Mask buffer too small: ${maskAlpha.length} < ${outWidth * outHeight}`);
  }

  const maskBuf = Buffer.from(maskAlpha.buffer, maskAlpha.byteOffset, outWidth * outHeight);
  const fullMask = await sharpFn(maskBuf, {
    raw: { width: outWidth, height: outHeight, channels: 1 },
  })
    .resize(origWidth, origHeight, { fit: 'fill' })
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (
    fullMask.info.channels !== 1 ||
    fullMask.info.width !== origWidth ||
    fullMask.info.height !== origHeight
  ) {
    throw new Error(
      `Unexpected resized alpha mask: ${fullMask.info.width}x${fullMask.info.height}x${fullMask.info.channels}`
    );
  }

  return sharpFn(origRgb, {
    raw: { width: origWidth, height: origHeight, channels: 3 },
  })
    .joinChannel(fullMask.data, {
      raw: { width: origWidth, height: origHeight, channels: 1 },
    })
    .png({ compressionLevel: 6 })
    .toBuffer();
}

export async function resolveRemoveBgOutputPath(
  inputPath: string,
  outputMode: RemoveBgOutputMode,
  outputDir: string
): Promise<string> {
  const parsed = path.parse(inputPath);
  const destDir =
    outputMode === 'alongside' || !outputDir.trim()
      ? parsed.dir
      : path.resolve(outputDir);
  const desiredFileName = `${parsed.name}_nobg.png`;
  return getUniqueFilePath(destDir, desiredFileName);
}

export function validateRemoveBgModelSpec(spec: RemoveBgModelSpec): {
  ok: boolean;
  error?: string;
} {
  if (!spec.id || !/^[a-z0-9-]+$/.test(spec.id)) {
    return { ok: false, error: `Invalid model id: ${spec.id}` };
  }
  if (!spec.fileName || !spec.fileName.endsWith('.onnx')) {
    return { ok: false, error: `Model fileName must end with .onnx: ${spec.fileName}` };
  }
  try {
    const parsed = new URL(spec.url);
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: `Model URL must use https: ${spec.url}` };
    }
  } catch {
    return { ok: false, error: `Invalid model URL: ${spec.url}` };
  }
  if (!Number.isInteger(spec.inputSize) || spec.inputSize < 64 || spec.inputSize > 4096) {
    return { ok: false, error: `Invalid inputSize: ${spec.inputSize}` };
  }
  if (spec.sha256 && !/^[a-f0-9]{64}$/i.test(spec.sha256)) {
    return { ok: false, error: `Invalid SHA-256 hex digest for ${spec.id}` };
  }
  return { ok: true };
}

const MAX_EDITED_PNG_BYTES = 150 * 1024 * 1024; // 150 MB

/**
 * Validates that an edited cutout save target is an authorized absolute `.png` path
 * (must be one of the session's generated cutout paths or inside an allowed directory)
 * and that the payload is a valid non-empty PNG buffer.
 */
export function validateEditedCutoutSave(
  outputPath: string,
  pngBytes: Uint8Array,
  knownOutputPaths: ReadonlySet<string>,
  allowedDirs: readonly string[] = []
): { ok: true; resolvedPath: string } | { ok: false; error: string } {
  if (!outputPath || typeof outputPath !== 'string' || !outputPath.trim()) {
    return { ok: false, error: 'Missing target output path.' };
  }
  if (!path.isAbsolute(outputPath)) {
    return { ok: false, error: 'Output path must be an absolute path.' };
  }
  if (path.extname(outputPath).toLowerCase() !== '.png') {
    return { ok: false, error: 'Edited cutouts can only be saved to .png files.' };
  }

  const resolvedPath = path.resolve(outputPath);
  const normalizedKey = resolvedPath.toLowerCase();

  let isAuthorized = knownOutputPaths.has(normalizedKey);
  if (!isAuthorized && allowedDirs.length > 0) {
    for (const dir of allowedDirs) {
      if (!dir) continue;
      const resolvedDir = path.resolve(dir);
      const rel = path.relative(resolvedDir, resolvedPath);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        isAuthorized = true;
        break;
      }
    }
  }

  if (!isAuthorized) {
    return { ok: false, error: 'Target path is not an authorized Remove BG cutout output.' };
  }

  if (!pngBytes || pngBytes.byteLength === 0) {
    return { ok: false, error: 'Edited PNG buffer is empty.' };
  }
  if (pngBytes.byteLength > MAX_EDITED_PNG_BYTES) {
    return { ok: false, error: 'Edited PNG exceeds maximum allowed size (150 MB).' };
  }
  if (!isValidPngBytes(pngBytes)) {
    return { ok: false, error: 'Payload is not a valid PNG image.' };
  }

  return { ok: true, resolvedPath };
}
