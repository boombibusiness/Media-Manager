import { parentPort } from 'node:worker_threads';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { RemoveBgPostprocessKind, RemoveBgPreprocessKind } from '../../shared/types';
import {
  composeCutoutPngBuffer,
  extractOutputMaskDimensions,
  postprocessMaskToAlphaUint8,
  prepareRemoveBgImage,
  preprocessRgbToNchw,
} from '../services/removebg-math';

interface WorkerInferenceRequest {
  type: 'infer';
  jobId: string;
  modelPath: string;
  inputSize: number;
  preprocess: RemoveBgPreprocessKind;
  postprocess: RemoveBgPostprocessKind;
  inputPath: string;
  outputPath: string;
}

interface WorkerResponse {
  jobId: string;
  type: 'progress' | 'done' | 'error';
  progress?: number;
  outputPath?: string;
  provider?: string;
  elapsedMs?: number;
  error?: string;
}

// Lazy-loaded native dependencies — never imported until inference is actually invoked
type OrtModule = typeof import('onnxruntime-node');
type SharpModule = typeof import('sharp');

let ortMod: OrtModule | null = null;
let sharpMod: SharpModule['default'] | null = null;

let cachedModelPath = '';
let cachedSession: import('onnxruntime-node').InferenceSession | null = null;
let cachedProvider = 'cpu';

async function loadNativeDeps(): Promise<{ ort: OrtModule; sharp: SharpModule['default'] }> {
  if (!ortMod) {
    ortMod = await import('onnxruntime-node');
  }
  if (!sharpMod) {
    const mod = await import('sharp');
    sharpMod = mod.default;
  }
  return { ort: ortMod, sharp: sharpMod };
}

/**
 * Default to the CPU execution provider for rock-solid compatibility across all Windows GPUs
 * and modern transformer-based segmentation graphs (InSPyReNet SwinB / BiRefNet), which can
 * throw Reshape errors inside DirectML on certain drivers.
 */
async function getOrCreateSession(
  ort: OrtModule,
  modelPath: string
): Promise<{ session: import('onnxruntime-node').InferenceSession; provider: string }> {
  if (cachedSession && cachedModelPath === modelPath) {
    return { session: cachedSession, provider: cachedProvider };
  }

  if (cachedSession) {
    await cachedSession.release().catch(() => {});
    cachedSession = null;
    cachedModelPath = '';
  }

  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
  });
  cachedSession = session;
  cachedModelPath = modelPath;
  cachedProvider = 'cpu';
  return { session, provider: 'cpu' };
}

function send(msg: WorkerResponse): void {
  parentPort?.postMessage(msg);
}

async function handleInfer(req: WorkerInferenceRequest): Promise<void> {
  const startedAt = Date.now();
  send({ jobId: req.jobId, type: 'progress', progress: 10 });

  const { ort, sharp } = await loadNativeDeps();
  const { session, provider } = await getOrCreateSession(ort, req.modelPath);
  send({ jobId: req.jobId, type: 'progress', progress: 25 });

  // Prepare guaranteed 3-channel sRGB source & fit:'fill' resized tensor input (zero cropping)
  const { origWidth, origHeight, origRgb, resizedRgb } = await prepareRemoveBgImage(
    sharp,
    req.inputPath,
    req.inputSize
  );

  const inputFloat = preprocessRgbToNchw(resizedRgb, req.inputSize, req.inputSize, req.preprocess);

  send({ jobId: req.jobId, type: 'progress', progress: 45 });

  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const inputTensor = new ort.Tensor('float32', inputFloat, [1, 3, req.inputSize, req.inputSize]);

  const outputs = await session.run({ [inputName]: inputTensor });
  const outputTensor = outputs[outputName];
  if (!outputTensor || !outputTensor.data) {
    throw new Error(`Model did not return expected output tensor "${outputName}"`);
  }

  send({ jobId: req.jobId, type: 'progress', progress: 75 });

  const { outHeight, outWidth } = extractOutputMaskDimensions(outputTensor.dims, req.inputSize);
  const rawMask = outputTensor.data as Float32Array;
  const smallAlpha = postprocessMaskToAlphaUint8(
    rawMask,
    outWidth * outHeight,
    req.postprocess
  );

  const pngBuffer = await composeCutoutPngBuffer(
    sharp,
    origRgb,
    origWidth,
    origHeight,
    smallAlpha,
    outWidth,
    outHeight
  );

  send({ jobId: req.jobId, type: 'progress', progress: 90 });

  await fsp.mkdir(path.dirname(req.outputPath), { recursive: true });
  const tmpOut = `${req.outputPath}.mm_tmp_${Date.now()}.png`;
  try {
    await fsp.writeFile(tmpOut, pngBuffer);
    await fsp.rename(tmpOut, req.outputPath);
  } catch (err) {
    await fsp.unlink(tmpOut).catch(() => {});
    throw err;
  }

  send({
    jobId: req.jobId,
    type: 'done',
    progress: 100,
    outputPath: req.outputPath,
    provider,
    elapsedMs: Date.now() - startedAt,
  });
}

parentPort?.on('message', (msg: WorkerInferenceRequest) => {
  if (!msg || msg.type !== 'infer') return;
  handleInfer(msg).catch((err) => {
    send({
      jobId: msg.jobId,
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  });
});
