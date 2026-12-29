import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  AETranscodeCodec,
  AppSettings,
  LogMessageEvent,
} from '../../shared/types';
import {
  getUniqueFilePath,
  resolveBinaryPath,
  type BinaryLocatorOptions,
} from './paths';
import { ProcessRegistry } from './process-registry';

export interface VideoProbeInfo {
  codec: string;
  width: number;
  height: number;
  durationSec: number;
}

export interface TranscodeResult {
  transcoded: boolean;
  outputPath: string;
  usedFallbackSoftware?: boolean;
  reason?: string;
}

interface RawFfprobeJson {
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    duration?: string | number;
  }>;
  format?: {
    duration?: string | number;
  };
}

const INCOMPATIBLE_AE_CODECS = new Set(['av01', 'av1', 'vp9']);

export function parseFfprobeJson(rawJson: string): VideoProbeInfo | null {
  try {
    const data = JSON.parse(rawJson) as RawFfprobeJson;
    const videoStream = data.streams?.find((s) => s.codec_type === 'video');
    if (!videoStream) return null;

    const codec = (videoStream.codec_name || '').toLowerCase().trim();
    const width = Number(videoStream.width) || 0;
    const height = Number(videoStream.height) || 0;
    const rawDuration = videoStream.duration ?? data.format?.duration ?? 0;
    const durationSec = Number(rawDuration) || 0;

    return { codec, width, height, durationSec };
  } catch {
    return null;
  }
}

export function shouldTranscodeForAE(
  probe: VideoProbeInfo | null,
  settings: Pick<AppSettings, 'aeTranscodeEnabled' | 'aeTranscodeScope' | 'audioOnly'>
): boolean {
  if (!probe || !settings.aeTranscodeEnabled || settings.audioOnly) {
    return false;
  }
  if (!INCOMPATIBLE_AE_CODECS.has(probe.codec.toLowerCase())) {
    return false;
  }

  const scope = settings.aeTranscodeScope || '4k';
  if (scope === 'all') return true;

  const hasBothDims = probe.width > 0 && probe.height > 0;
  const shortSide = hasBothDims ? Math.min(probe.width, probe.height) : probe.height;
  const longSide = hasBothDims ? Math.max(probe.width, probe.height) : probe.height;

  if (scope === '4k') {
    return shortSide >= 2160 || longSide >= 3840;
  }

  // '2k_4k' (>1080p)
  return shortSide > 1080 || longSide >= 2560;
}

export function getTranscodeExtension(codec: AETranscodeCodec): '.mov' | '.mp4' {
  return codec === 'prores_422_lt' ? '.mov' : '.mp4';
}

export function buildFfmpegArgs(
  inputPath: string,
  tempOutputPath: string,
  codec: AETranscodeCodec,
  useNvenc = false
): string[] {
  const base = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-nostats',
    '-i',
    inputPath,
  ];

  if (codec === 'prores_422_lt') {
    return [
      ...base,
      '-c:v',
      'prores_ks',
      '-profile:v',
      '1',
      '-vendor',
      'apl0',
      '-pix_fmt',
      'yuv422p10le',
      '-c:a',
      'pcm_s16le',
      tempOutputPath,
    ];
  }

  if (useNvenc) {
    return [
      ...base,
      '-c:v',
      'h264_nvenc',
      '-cq',
      '16',
      '-preset',
      'p5',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '320k',
      '-movflags',
      '+faststart',
      tempOutputPath,
    ];
  }

  return [
    ...base,
    '-c:v',
    'libx264',
    '-crf',
    '16',
    '-preset',
    'slow',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '320k',
    '-movflags',
    '+faststart',
    tempOutputPath,
  ];
}

export function parseFfmpegProgressPercent(chunk: string, durationSec: number): number | null {
  if (!durationSec || durationSec <= 0 || !chunk) return null;

  const lines = chunk.split(/[\r\n]+/);
  let latestPct: number | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const usMatch = line.match(/out_time_us=(-?\d+)/);
    if (usMatch) {
      const us = parseInt(usMatch[1], 10);
      if (Number.isFinite(us) && us >= 0) {
        const outSec = us / 1_000_000;
        latestPct = Math.max(0, Math.min(99, Math.round((outSec / durationSec) * 100)));
      }
      continue;
    }

    const msMatch = line.match(/out_time_ms=(-?\d+)/);
    if (msMatch) {
      const ms = parseInt(msMatch[1], 10);
      if (Number.isFinite(ms) && ms >= 0) {
        const outSec = ms / 1_000_000;
        latestPct = Math.max(0, Math.min(99, Math.round((outSec / durationSec) * 100)));
      }
      continue;
    }

    const timeMatch = line.match(/(?:out_time|time)=(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (timeMatch) {
      const sec =
        parseInt(timeMatch[1], 10) * 3600 +
        parseInt(timeMatch[2], 10) * 60 +
        parseFloat(timeMatch[3]);
      if (Number.isFinite(sec) && sec >= 0) {
        latestPct = Math.max(0, Math.min(99, Math.round((sec / durationSec) * 100)));
      }
    }
  }

  return latestPct;
}

export async function probeVideoFile(
  filePath: string,
  binaryOptions: BinaryLocatorOptions
): Promise<{ info: VideoProbeInfo | null; error?: string }> {
  const ffprobe = resolveBinaryPath('ffprobe', binaryOptions);
  if (!fs.existsSync(ffprobe)) {
    return { info: null, error: `ffprobe not found at ${ffprobe}` };
  }
  if (!fs.existsSync(filePath)) {
    return { info: null, error: `file not found at ${filePath}` };
  }

  return new Promise((resolve) => {
    const proc = spawn(
      ffprobe,
      ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', filePath],
      { windowsHide: true }
    );
    let stdout = '';
    let stderr = '';
    proc.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    proc.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    proc.on('error', (err) => resolve({ info: null, error: err.message }));
    proc.on('close', (code) => {
      if (code !== 0) {
        return resolve({
          info: null,
          error: stderr.trim() || `ffprobe exited with code ${code}`,
        });
      }
      const parsed = parseFfprobeJson(stdout);
      if (!parsed) {
        return resolve({ info: null, error: 'no video stream found in ffprobe output' });
      }
      resolve({ info: parsed });
    });
  });
}

function runFfmpegOnce(
  ffmpegPath: string,
  args: string[],
  durationSec: number,
  registry: ProcessRegistry,
  onProgress?: (percent: number) => void
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const proc = registry.track(spawn(ffmpegPath, args, { windowsHide: true }));
    let stderr = '';

    proc.stdout?.on('data', (d: Buffer) => {
      const pct = parseFfmpegProgressPercent(d.toString('utf8'), durationSec);
      if (pct !== null) onProgress?.(pct);
    });

    proc.stderr?.on('data', (d: Buffer) => {
      const text = d.toString('utf8');
      stderr += text;
      const pct = parseFfmpegProgressPercent(text, durationSec);
      if (pct !== null) onProgress?.(pct);
    });

    proc.on('error', (err) => {
      resolve({ code: -1, stderr: err.message });
    });

    proc.on('close', (code) => {
      resolve({ code: code ?? -1, stderr: stderr.trim() });
    });
  });
}

export async function transcodeVideoForAE(
  inputPath: string,
  settings: AppSettings,
  deps: {
    binaryOptions: BinaryLocatorOptions;
    registry: ProcessRegistry;
    onLog: (msg: string, type?: LogMessageEvent['type']) => void;
    onProgress?: (percent: number) => void;
    onTranscodeStart?: (detail: string) => void;
  }
): Promise<TranscodeResult> {
  if (!settings.aeTranscodeEnabled || settings.audioOnly) {
    return { transcoded: false, outputPath: inputPath };
  }

  const fileName = path.basename(inputPath);
  const { info: probe, error: probeError } = await probeVideoFile(inputPath, deps.binaryOptions);
  if (!probe) {
    deps.onLog(
      `Transcode skipped for "${fileName}": ffprobe could not inspect file (${probeError || 'unknown error'}).`,
      'warn'
    );
    return { transcoded: false, outputPath: inputPath, reason: probeError };
  }

  if (!shouldTranscodeForAE(probe, settings)) {
    deps.onLog(
      `Transcode skipped: "${fileName}" is ${probe.codec} ${probe.width}x${probe.height} (does not match AE convert rule).`
    );
    return { transcoded: false, outputPath: inputPath };
  }

  const ffmpegPath = resolveBinaryPath('ffmpeg', deps.binaryOptions);
  if (!fs.existsSync(ffmpegPath)) {
    deps.onLog(`Transcode skipped: ffmpeg not found at ${ffmpegPath}.`, 'warn');
    return { transcoded: false, outputPath: inputPath, reason: 'ffmpeg missing' };
  }

  const codec = settings.aeTranscodeCodec || 'h264_high';
  const ext = getTranscodeExtension(codec);
  const parsed = path.parse(inputPath);
  const tempOutputPath = path.join(parsed.dir, `${parsed.name}.mm_tmp_${Date.now()}${ext}`);
  const codecLabel = codec === 'prores_422_lt' ? 'ProRes 422 LT' : 'H.264 High';

  deps.onTranscodeStart?.(`Transcoding (${codecLabel})...`);
  deps.onLog(
    `Transcode check: "${fileName}" is ${probe.codec} ${probe.width}x${probe.height} -> converting to ${codecLabel}...`,
    'warn'
  );
  deps.onProgress?.(0);

  let usedFallbackSoftware = false;
  const tryNvenc = codec === 'h264_high' && Boolean(settings.aeTranscodeNvenc);

  let result = await runFfmpegOnce(
    ffmpegPath,
    buildFfmpegArgs(inputPath, tempOutputPath, codec, tryNvenc),
    probe.durationSec,
    deps.registry,
    deps.onProgress
  );

  if (result.code !== 0 && tryNvenc) {
    await fsp.unlink(tempOutputPath).catch(() => {});
    deps.onLog('NVIDIA NVENC failed or unavailable — falling back to software libx264...', 'warn');
    usedFallbackSoftware = true;
    result = await runFfmpegOnce(
      ffmpegPath,
      buildFfmpegArgs(inputPath, tempOutputPath, 'h264_high', false),
      probe.durationSec,
      deps.registry,
      deps.onProgress
    );
  }

  if (result.code !== 0) {
    await fsp.unlink(tempOutputPath).catch(() => {});
    deps.onLog(
      `AE transcode failed (exit code ${result.code})${result.stderr ? `: ${result.stderr}` : ''}. Kept original file.`,
      'error'
    );
    return { transcoded: false, outputPath: inputPath, reason: result.stderr || 'ffmpeg failed' };
  }

  let outSize = 0;
  try {
    outSize = (await fsp.stat(tempOutputPath)).size;
  } catch {
    outSize = 0;
  }

  if (outSize <= 0) {
    await fsp.unlink(tempOutputPath).catch(() => {});
    deps.onLog('AE transcode produced an empty file. Kept original file.', 'error');
    return { transcoded: false, outputPath: inputPath, reason: 'empty output' };
  }

  let finalPath: string;
  if (settings.aeTranscodeOriginal === 'keep') {
    finalPath = await getUniqueFilePath(parsed.dir, `${parsed.name}_AE${ext}`);
    await fsp.rename(tempOutputPath, finalPath);
    deps.onLog(`AE transcode complete (kept original): ${path.basename(finalPath)}`, 'success');
  } else {
    const desiredName = `${parsed.name}${ext}`;
    if (parsed.ext.toLowerCase() === ext) {
      await fsp.unlink(inputPath);
      await fsp.rename(tempOutputPath, inputPath);
      finalPath = inputPath;
    } else {
      finalPath = await getUniqueFilePath(parsed.dir, desiredName);
      await fsp.rename(tempOutputPath, finalPath);
      await fsp.unlink(inputPath).catch(() => {});
    }
    deps.onLog(`AE transcode complete (replaced original): ${path.basename(finalPath)}`, 'success');
  }

  deps.onProgress?.(100);
  return { transcoded: true, outputPath: finalPath, usedFallbackSoftware };
}
