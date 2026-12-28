import { net, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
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

export function registerMediaProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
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
      if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
        return new Response('Forbidden file type', { status: 403 });
      }
      if (!fs.existsSync(resolved)) {
        return new Response('File not found', { status: 404 });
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
