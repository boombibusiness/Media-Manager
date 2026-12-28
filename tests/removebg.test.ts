import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LEGACY_REMOVEBG_FILENAMES, REMOVEBG_MODELS } from '../src/shared/constants';
import {
  clampCropRect,
  computeTransparentTrimBounds,
  isValidPngBytes,
} from '../src/shared/cutout-math';
import {
  composeCutoutPngBuffer,
  compositeRgbAndAlpha,
  extractOutputMaskDimensions,
  postprocessMaskToAlphaUint8,
  prepareRemoveBgImage,
  preprocessRgbToNchw,
  resolveRemoveBgOutputPath,
  validateEditedCutoutSave,
  validateRemoveBgModelSpec,
} from '../src/main/services/removebg-math';
import { RemoveBgService } from '../src/main/services/removebg';
import type { RemoveBgModelProgressEvent, RemoveBgModelSpec } from '../src/shared/types';

function makeStreamResponse(chunks: Uint8Array[], status = 200): Response {
  const totalBytes = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'content-length': String(totalBytes) },
  });
}

describe('Remove BG model registry & validation', () => {
  it('validates all built-in REMOVEBG_MODELS specs (InSPyReNet Ultra + BiRefNet General)', () => {
    expect(REMOVEBG_MODELS.length).toBe(2);
    const ids = REMOVEBG_MODELS.map((m) => m.id);
    expect(ids).toEqual(['inspyrenet-ultra', 'birefnet-general']);
    expect(REMOVEBG_MODELS[0].badge).toBe('Recommended');
    expect(REMOVEBG_MODELS[1].badge).toBe('Max Detail');

    for (const model of REMOVEBG_MODELS) {
      expect(validateRemoveBgModelSpec(model)).toEqual({ ok: true });
      expect(model.preprocess).toBe('imagenet');
      expect(model.postprocess).toBe('auto');
    }
  });

  it('rejects malformed model specs', () => {
    const base: RemoveBgModelSpec = { ...REMOVEBG_MODELS[0] };
    expect(validateRemoveBgModelSpec({ ...base, id: 'Bad ID!' }).ok).toBe(false);
    expect(validateRemoveBgModelSpec({ ...base, fileName: 'weights.bin' }).ok).toBe(false);
    expect(validateRemoveBgModelSpec({ ...base, url: 'http://example.com/m.onnx' }).ok).toBe(false);
    expect(validateRemoveBgModelSpec({ ...base, inputSize: 32 }).ok).toBe(false);
    expect(validateRemoveBgModelSpec({ ...base, sha256: 'not-a-valid-sha' }).ok).toBe(false);
  });
});

describe('Remove BG preprocessing & postprocessing math', () => {
  it('preprocesses RGB to NCHW for isnet with maxPixel scaling', () => {
    const rgb = new Uint8Array([200, 100, 0, 50, 200, 100]);
    const nchw = preprocessRgbToNchw(rgb, 2, 1, 'isnet');
    expect(nchw.length).toBe(6);
    expect(nchw[0]).toBeCloseTo(0.5, 5);
    expect(nchw[1]).toBeCloseTo(-0.25, 5);
    expect(nchw[2]).toBeCloseTo(0.0, 5);
    expect(nchw[3]).toBeCloseTo(0.5, 5);
    expect(nchw[4]).toBeCloseTo(-0.5, 5);
    expect(nchw[5]).toBeCloseTo(0.0, 5);
  });

  it('guards against maxPixel === 0 on all-black isnet inputs (no NaN)', () => {
    const rgb = new Uint8Array(2 * 2 * 3);
    const nchw = preprocessRgbToNchw(rgb, 2, 2, 'isnet');
    for (let i = 0; i < nchw.length; i++) {
      expect(Number.isFinite(nchw[i])).toBe(true);
      expect(nchw[i]).toBeCloseTo(-0.5, 5);
    }
  });

  it('preprocesses RGB to NCHW using ImageNet mean/std for InSPyReNet/BiRefNet', () => {
    const rgb = new Uint8Array([255, 255, 255]);
    const nchw = preprocessRgbToNchw(rgb, 1, 1, 'imagenet');
    expect(nchw[0]).toBeCloseTo((1 - 0.485) / 0.229, 4);
    expect(nchw[1]).toBeCloseTo((1 - 0.456) / 0.224, 4);
    expect(nchw[2]).toBeCloseTo((1 - 0.406) / 0.225, 4);
  });

  it('throws if RGB buffer length does not match width * height * 3', () => {
    expect(() => preprocessRgbToNchw(new Uint8Array([1, 2]), 2, 2, 'imagenet')).toThrow();
  });

  it('extracts actual spatial dimensions from output tensor dims', () => {
    expect(extractOutputMaskDimensions([1, 1, 1024, 1024], 512)).toEqual({
      outHeight: 1024,
      outWidth: 1024,
    });
    expect(extractOutputMaskDimensions([1, 512, 768], 1024)).toEqual({
      outHeight: 512,
      outWidth: 768,
    });
    expect(extractOutputMaskDimensions(undefined, 1024)).toEqual({
      outHeight: 1024,
      outWidth: 1024,
    });
  });

  it('postprocesses auto mode cleanly for both [0, 1] probabilities and raw logits', () => {
    // Already in [0, 1] -> clamps directly without applying sigmoid
    const probs = postprocessMaskToAlphaUint8(new Float32Array([0, 0.25, 0.5, 1.0]), 4, 'auto');
    expect(Array.from(probs)).toEqual([0, 64, 128, 255]);

    // Raw logits outside [-0.01, 1.01] -> applies sigmoid
    const logits = postprocessMaskToAlphaUint8(
      new Float32Array([-10, 0, 10]),
      3,
      'auto'
    );
    expect(logits[0]).toBe(0);
    expect(logits[1]).toBe(128);
    expect(logits[2]).toBe(255);
  });

  it('postprocesses minmax and sigmoid modes accurately', () => {
    const alpha = postprocessMaskToAlphaUint8(new Float32Array([-2, 0, 2, 6]), 4, 'minmax');
    expect(Array.from(alpha)).toEqual([0, 64, 128, 255]);

    const sig = postprocessMaskToAlphaUint8(
      new Float32Array([-100, -10, 0, 10, 100]),
      5,
      'sigmoid'
    );
    expect(Array.from(sig)).toEqual([0, 0, 128, 255, 255]);
  });

  it('composites 3-channel RGB and 1-channel Alpha into RGBA', () => {
    const rgb = new Uint8Array([10, 20, 30, 40, 50, 60]);
    const alpha = new Uint8Array([255, 128]);
    const rgba = compositeRgbAndAlpha(rgb, alpha, 2);
    expect(Array.from(rgba)).toEqual([10, 20, 30, 255, 40, 50, 60, 128]);
  });
});

describe('Remove BG non-square portrait image pipeline (sharp)', () => {
  it('preserves full 1200x1600 portrait dimensions without cropping or horizontal scanlines', async () => {
    const width = 1200;
    const height = 1600;
    const rawRgb = Buffer.alloc(width * height * 3);

    // Top 15% rows ("head"): bright red (220, 30, 30); remaining rows ("torso"): blue (30, 90, 220)
    const headCutoffY = Math.floor(height * 0.15);
    for (let y = 0; y < height; y++) {
      const isHead = y < headCutoffY;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 3;
        rawRgb[idx] = isHead ? 220 : 30;
        rawRgb[idx + 1] = isHead ? 30 : 90;
        rawRgb[idx + 2] = isHead ? 30 : 220;
      }
    }

    const portraitPng = await sharp(rawRgb, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer();

    const prepared = await prepareRemoveBgImage(sharp, portraitPng, 1024);
    expect(prepared.origWidth).toBe(width);
    expect(prepared.origHeight).toBe(height);
    expect(prepared.origRgb.length).toBe(width * height * 3);
    expect(prepared.resizedRgb.length).toBe(1024 * 1024 * 3);

    // Verify fit: 'fill' kept the very top rows ("head" red) inside the 1024x1024 input tensor
    const topCenterIdx = (10 * 1024 + 512) * 3;
    expect(prepared.resizedRgb[topCenterIdx]).toBeGreaterThan(200);
    expect(prepared.resizedRgb[topCenterIdx + 2]).toBeLessThan(60);

    // Build a 1024x1024 1-channel foreground mask covering x in [25%..75%] across y in [5%..95%]
    const mask = new Uint8Array(1024 * 1024);
    for (let y = 52; y < 972; y++) {
      for (let x = 256; x < 768; x++) {
        mask[y * 1024 + x] = 255;
      }
    }

    const cutoutPng = await composeCutoutPngBuffer(
      sharp,
      prepared.origRgb,
      prepared.origWidth,
      prepared.origHeight,
      mask,
      1024,
      1024
    );

    const decoded = await sharp(cutoutPng).raw().toBuffer({ resolveWithObject: true });
    expect(decoded.info.width).toBe(width);
    expect(decoded.info.height).toBe(height);
    expect(decoded.info.channels).toBe(4);

    const pxAt = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      return [decoded.data[i], decoded.data[i + 1], decoded.data[i + 2], decoded.data[i + 3]];
    };

    // Head center (y = 140 -> 8.75% down, x = 600 -> 50% across): red AND fully opaque
    const headCenter = pxAt(600, 140);
    expect(headCenter[0]).toBe(220);
    expect(headCenter[3]).toBe(255);

    // Torso center (y = 1100 -> 68.75% down, x = 600): blue AND fully opaque
    const torsoCenter = pxAt(600, 1100);
    expect(torsoCenter[2]).toBe(220);
    expect(torsoCenter[3]).toBe(255);

    // Background margins (left & right at both head and torso heights) must be uniformly transparent
    // (if 1ch->3ch expansion happened, scanlines/striping would corrupt alpha across the row)
    for (const sampleY of [140, 400, 800, 1100, 1450]) {
      expect(pxAt(100, sampleY)[3]).toBe(0);
      expect(pxAt(1100, sampleY)[3]).toBe(0);
      expect(pxAt(600, sampleY)[3]).toBe(255);
    }

    // Very top & very bottom margins outside [5%..95%] must be transparent
    expect(pxAt(600, 20)[3]).toBe(0);
    expect(pxAt(600, 1580)[3]).toBe(0);
  });
});

describe('Remove BG output resolution & model file lifecycle', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm-removebg-test-'));
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('resolves alongside and custom folder output paths with collision-safe renaming', async () => {
    const srcDir = path.join(tmpDir, 'source');
    const outDir = path.join(tmpDir, 'exports');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(outDir, { recursive: true });

    const inputPath = path.join(srcDir, 'portrait.jpg');
    await fsp.writeFile(inputPath, 'fake-jpg');

    const alongside = await resolveRemoveBgOutputPath(inputPath, 'alongside', '');
    expect(alongside).toBe(path.join(srcDir, 'portrait_nobg.png'));

    const custom = await resolveRemoveBgOutputPath(inputPath, 'folder', outDir);
    expect(custom).toBe(path.join(outDir, 'portrait_nobg.png'));

    await fsp.writeFile(custom, 'existing-cutout');
    const nextUnique = await resolveRemoveBgOutputPath(inputPath, 'folder', outDir);
    expect(nextUnique).toBe(path.join(outDir, 'portrait_nobg (1).png'));
  });

  it('downloads models cleanly, cleans up legacy .onnx files, and deletes model files', async () => {
    const modelsDir = path.join(tmpDir, 'models');
    await fsp.mkdir(modelsDir, { recursive: true });

    // Seed legacy model files to confirm automatic cleanup
    for (const legacyName of LEGACY_REMOVEBG_FILENAMES) {
      await fsp.writeFile(path.join(modelsDir, legacyName), 'old-weights');
    }

    const progressEvents: RemoveBgModelProgressEvent[] = [];
    const svc = new RemoveBgService({
      modelsDir,
      workerPath: path.join(tmpDir, 'unused-worker.mjs'),
      onModelProgress: (ev) => progressEvents.push(ev),
      onJobUpdate: () => {},
      onLog: () => {},
    });

    const initialModels = await svc.listModels();
    expect(initialModels.every((m) => !m.installed)).toBe(true);
    for (const legacyName of LEGACY_REMOVEBG_FILENAMES) {
      expect(fs.existsSync(path.join(modelsDir, legacyName))).toBe(false);
    }

    // Download inspyrenet-ultra
    const mockFetchOk = (async () =>
      makeStreamResponse([
        new Uint8Array([1, 2, 3, 4]),
        new Uint8Array([5, 6, 7, 8]),
      ])) as unknown as typeof fetch;

    const status = await svc.downloadModel('inspyrenet-ultra', mockFetchOk);
    expect(status.installed).toBe(true);
    expect(status.sizeBytes).toBe(8);
    expect(fs.existsSync(status.localPath)).toBe(true);
    expect(progressEvents.some((e) => e.status === 'done')).toBe(true);

    // Delete installed model + stray .tmp
    const strayTmp = path.join(modelsDir, `${status.fileName}.123.downloading.tmp`);
    await fsp.writeFile(strayTmp, 'partial');
    const updatedList = await svc.deleteModel('inspyrenet-ultra');
    const ultra = updatedList.find((m) => m.id === 'inspyrenet-ultra');
    expect(ultra?.installed).toBe(false);
    expect(fs.existsSync(status.localPath)).toBe(false);
    expect(fs.existsSync(strayTmp)).toBe(false);

    await svc.dispose();
  });

  it('validates and atomically saves edited cutout PNGs while rejecting invalid paths/buffers', async () => {
    const modelsDir = path.join(tmpDir, 'models');
    const outDir = path.join(tmpDir, 'outputs');
    await fsp.mkdir(outDir, { recursive: true });

    const validPng = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    })
      .png()
      .toBuffer();

    expect(isValidPngBytes(validPng)).toBe(true);
    expect(isValidPngBytes(new Uint8Array([1, 2, 3, 4]))).toBe(false);

    const targetPath = path.join(outDir, 'subject_nobg.png');
    const known = new Set<string>([path.resolve(targetPath).toLowerCase()]);

    // Reject relative, non-png, unauthorized, empty, and non-PNG magic byte payloads
    expect(validateEditedCutoutSave('relative/out.png', validPng, known).ok).toBe(false);
    expect(validateEditedCutoutSave(path.join(outDir, 'subject.jpg'), validPng, known).ok).toBe(false);
    expect(
      validateEditedCutoutSave(path.join(tmpDir, 'other', 'bad.png'), validPng, known, [outDir]).ok
    ).toBe(false);
    expect(validateEditedCutoutSave(targetPath, new Uint8Array(0), known).ok).toBe(false);
    expect(validateEditedCutoutSave(targetPath, new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]), known).ok).toBe(false);

    // Valid save via RemoveBgService
    const svc = new RemoveBgService({
      modelsDir,
      workerPath: path.join(tmpDir, 'unused-worker.mjs'),
      onModelProgress: () => {},
      onJobUpdate: () => {},
      onLog: () => {},
    });
    svc.registerOutputPath(targetPath);

    const saved = await svc.saveEditedCutout(targetPath, validPng);
    expect(saved.outputPath).toBe(path.resolve(targetPath));
    expect(saved.size).toBe(validPng.byteLength);
    expect(fs.existsSync(targetPath)).toBe(true);

    // Unauthorized save rejects
    await expect(
      svc.saveEditedCutout(path.join(tmpDir, 'unauthorized.png'), validPng)
    ).rejects.toThrow(/authorized/i);

    await svc.dispose();
  });
});

describe('Cutout editor transparent trim & crop math', () => {
  it('computes tight bounding box around non-transparent pixels', () => {
    const w = 10;
    const h = 8;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Paint opaque pixels from (2, 3) to (7, 5), plus a sub-threshold faint speck at (0, 0)
    rgba[3] = 4; // alpha <= 8 threshold -> ignored
    for (let y = 3; y <= 5; y++) {
      for (let x = 2; x <= 7; x++) {
        rgba[(y * w + x) * 4 + 3] = 255;
      }
    }

    const bounds = computeTransparentTrimBounds(rgba, w, h, 8);
    expect(bounds).toEqual({ x: 2, y: 3, width: 6, height: 3 });

    // Fully transparent image returns null
    const empty = new Uint8ClampedArray(w * h * 4);
    expect(computeTransparentTrimBounds(empty, w, h, 8)).toBeNull();
  });

  it('clamps crop rects safely within image bounds', () => {
    expect(clampCropRect({ x: -10, y: 5, width: 500, height: 20 }, 100, 100)).toEqual({
      x: 0,
      y: 5,
      width: 100,
      height: 20,
    });
    expect(clampCropRect({ x: 99.6, y: 99.6, width: 0, height: 0 }, 100, 100)).toEqual({
      x: 99,
      y: 99,
      width: 1,
      height: 1,
    });
  });
});
