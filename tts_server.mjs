#!/usr/bin/env node
/**
 * tts_server.mjs - Lightweight HTTP server for serving TTS audio files
 * Runs on port 8765, serves files from /tmp/ava_tts/
 * Meant to run as a background process.
 */

import { createServer } from 'http';
import { createReadStream, statSync, existsSync } from 'fs';
import { join, extname } from 'path';

const PORT = 8765;
const SERVE_DIR = '/tmp/ava_tts';

const MIME_TYPES = {
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.mp4': 'audio/mp4',
};

const server = createServer((req, res) => {
  // Only allow GET requests to filenames (no path traversal)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405); res.end(); return;
  }

  const filename = req.url?.replace(/^\//, '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!filename) { res.writeHead(400); res.end(); return; }

  const filePath = join(SERVE_DIR, filename);
  if (!existsSync(filePath)) { res.writeHead(404); res.end('Not found'); return; }

  const ext = extname(filename).toLowerCase();
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = statSync(filePath);

  res.writeHead(200, {
    'Content-Type': mimeType,
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
  });

  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[tts-server] Listening on http://127.0.0.1:${PORT}/ serving ${SERVE_DIR}`);
});

process.on('SIGTERM', () => { server.close(); process.exit(0); });
process.on('SIGINT', () => { server.close(); process.exit(0); });
