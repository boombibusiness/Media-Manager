import { net, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { MEDIA_PROTOCOL } from '../shared/constants';

const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
]);

const VIDEO_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
};

export interface ParsedByteRange {
  start: number;
  end: number;
}

/**
 * Parses an HTTP Range header (e.g., "bytes=0-1023", "bytes=1024-", "bytes=-500")
 * against a known file size. Returns null if invalid or unsatisfiable.
 */
export function parseHttpByteRange(
  rangeHeader: string | null | undefined,
  fileSize: number
): ParsedByteRange | null {
  if (!rangeHeader || fileSize <= 0) return null;
  const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start: number;
  let end: number;

  if (!rawStart && rawEnd) {
    // Suffix byte range: last N bytes
    const suffixLen = parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = parseInt(rawStart, 10);
    end = rawEnd ? parseInt(rawEnd, 10) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (start < 0 || start >= fileSize) return null;
    end = Math.min(end, fileSize - 1);
    if (end < start) return null;
  }

  return { start, end };
}

export function registerMediaProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        bypassCSP: false,
      },
    },
  ]);
}

export function registerMediaProtocolHandler(): void {
  protocol.handle(MEDIA_PROTOCOL, async (request) => {
    try {
      const url = new URL(request.url);
      const rawPath = url.searchParams.get('path');
      if (!rawPath) {
        return new Response('Missing path', { status: 400 });
      }

      const resolved = path.resolve(rawPath);
      const ext = path.extname(resolved).toLowerCase();
      const isImage = ALLOWED_IMAGE_EXTENSIONS.has(ext);
      const videoMime = VIDEO_MIME_TYPES[ext];

      if (!isImage && !videoMime) {
        return new Response('Forbidden file type', { status: 403 });
      }
      if (!fs.existsSync(resolved)) {
        return new Response('File not found', { status: 404 });
      }

      // Stream videos with full HTTP Range (206 Partial Content) support for instant 4K scrubbing
      if (videoMime) {
        const stat = await fs.promises.stat(resolved);
        const fileSize = stat.size;
        const rangeHeader = request.headers.get('range');

        if (rangeHeader) {
          const parsedRange = parseHttpByteRange(rangeHeader, fileSize);
          if (!parsedRange) {
            return new Response('Range Not Satisfiable', {
              status: 416,
              headers: {
                'Content-Range': `bytes */${fileSize}`,
                'Accept-Ranges': 'bytes',
                'Access-Control-Allow-Origin': '*',
              },
            });
          }

          const { start, end } = parsedRange;
          const chunkSize = end - start + 1;
          const nodeStream = fs.createReadStream(resolved, { start, end });
          const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

          return new Response(webStream, {
            status: 206,
            headers: {
              'Content-Type': videoMime,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-store',
            },
          });
        }

        const nodeStream = fs.createReadStream(resolved);
        const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
        return new Response(webStream, {
          status: 200,
          headers: {
            'Content-Type': videoMime,
            'Content-Length': String(fileSize),
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          },
        });
      }

      const fileRes = await net.fetch(pathToFileURL(resolved).toString());
      const headers = new Headers(fileRes.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(fileRes.body, {
        status: fileRes.status,
        statusText: fileRes.statusText,
        headers,
      });
    } catch {
      return new Response('Invalid media URL', { status: 400 });
    }
  });
}
