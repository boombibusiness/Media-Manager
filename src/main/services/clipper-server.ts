import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { parseHttpByteRange } from '../protocols';

const VIDEO_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
};

/**
 * Lightweight loopback-only HTTP media server (127.0.0.1 on ephemeral port 0)
 * dedicated to Chromium `<video>` Range streaming in Clipper.
 *
 * Security:
 * - Binds strictly to 127.0.0.1 (unreachable over LAN/internet).
 * - Requires a random per-boot token on every request (403 on mismatch).
 * - Serves ONLY explicitly registered media IDs (never raw filesystem paths).
 * - Destroys underlying fs.ReadStream immediately on socket close so Windows
 *   file locks are released cleanly.
 */
export class ClipperMediaServer {
  private server: http.Server | null = null;
  private port = 0;
  private readonly token: string;
  private readonly idToPath = new Map<string, string>();
  private readonly pathToId = new Map<string, string>();
  private readonly activeStreams = new Set<fs.ReadStream>();
  private startPromise: Promise<number> | null = null;

  constructor() {
    this.token = crypto.randomBytes(24).toString('hex');
  }

  getToken(): string {
    return this.token;
  }

  getPort(): number {
    return this.port;
  }

  async start(): Promise<number> {
    if (this.server && this.port > 0) return this.port;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise<number>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handleRequest(req, res).catch(() => {
          if (!res.headersSent) {
            res.writeHead(500);
          }
          res.end();
        });
      });

      server.on('error', (err) => {
        this.startPromise = null;
        reject(err);
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          this.startPromise = null;
          reject(new Error('Failed to bind Clipper loopback media server.'));
          return;
        }
        this.server = server;
        this.port = addr.port;
        resolve(this.port);
      });
    });

    return this.startPromise;
  }

  async registerFile(filePath: string): Promise<{ id: string; url: string }> {
    const port = await this.start();
    const resolved = path.resolve(filePath);
    const normKey = resolved.toLowerCase();

    let id = this.pathToId.get(normKey);
    if (!id) {
      id = crypto.randomBytes(12).toString('hex');
      this.idToPath.set(id, resolved);
      this.pathToId.set(normKey, id);
    }

    return {
      id,
      url: `http://127.0.0.1:${port}/media/${id}?token=${this.token}`,
    };
  }

  unregisterPath(filePath: string): void {
    if (!filePath) return;
    const normKey = path.resolve(filePath).toLowerCase();
    const id = this.pathToId.get(normKey);
    if (id) {
      this.pathToId.delete(normKey);
      this.idToPath.delete(id);
    }
  }

  clearRegistrations(): void {
    this.idToPath.clear();
    this.pathToId.clear();
  }

  getActiveStreamCount(): number {
    return this.activeStreams.size;
  }

  destroyActiveStreams(): void {
    for (const stream of Array.from(this.activeStreams)) {
      try {
        stream.destroy();
      } catch {
        // ignore
      }
      this.activeStreams.delete(stream);
    }
  }

  private trackStream(stream: fs.ReadStream, res: http.ServerResponse): void {
    this.activeStreams.add(stream);
    const cleanup = () => {
      this.activeStreams.delete(stream);
    };
    stream.once('close', cleanup);
    stream.once('end', cleanup);
    stream.once('error', () => {
      cleanup();
      if (!res.writableEnded) res.end();
    });
    res.once('close', () => {
      if (!stream.destroyed) stream.destroy();
      cleanup();
    });
  }

  async shutdown(): Promise<void> {
    this.clearRegistrations();
    this.destroyActiveStreams();

    const srv = this.server;
    this.server = null;
    this.port = 0;
    this.startPromise = null;
    if (!srv) return;

    try {
      srv.closeIdleConnections?.();
      srv.closeAllConnections?.();
    } catch {
      // ignore
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = setTimeout(done, 500);
      timer.unref?.();
      try {
        srv.close(() => {
          clearTimeout(timer);
          done();
        });
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  }

  async close(): Promise<void> {
    await this.shutdown();
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${this.port || 80}`);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }

    const reqToken = parsedUrl.searchParams.get('token') || '';
    if (!reqToken || reqToken !== this.token) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    const match = parsedUrl.pathname.match(/^\/media\/([a-f0-9]+)$/i);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const filePath = this.idToPath.get(match[1]);
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Media not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = VIDEO_MIME_TYPES[ext] || 'application/octet-stream';
    const stat = await fs.promises.stat(filePath);
    const fileSize = stat.size;
    const rangeHeader = req.headers.range;

    const commonHeaders: Record<string, string> = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    };

    if (rangeHeader) {
      const parsedRange = parseHttpByteRange(rangeHeader, fileSize);
      if (!parsedRange) {
        res.writeHead(416, {
          ...commonHeaders,
          'Content-Range': `bytes */${fileSize}`,
        });
        res.end();
        return;
      }

      const { start, end } = parsedRange;
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        ...commonHeaders,
        'Content-Length': String(chunkSize),
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      });

      if (method === 'HEAD') {
        res.end();
        return;
      }

      const stream = fs.createReadStream(filePath, { start, end });
      this.trackStream(stream, res);
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': String(fileSize),
    });

    if (method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    this.trackStream(stream, res);
    stream.pipe(res);
  }
}
