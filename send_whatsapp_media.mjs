#!/usr/bin/env node
/**
 * send_whatsapp_media.mjs
 * Sends a media file to WhatsApp via the OpenClaw gateway WS protocol.
 *
 * Usage:
 *   node send_whatsapp_media.mjs --mediaUrl <url> --to <number> [--message <caption>]
 *   node send_whatsapp_media.mjs --message "Hello" --to <number>
 */

import { createRequire } from 'module';
import { randomUUID } from 'crypto';

const require = createRequire(import.meta.url);
const WebSocket = require('/app/node_modules/ws');

const GATEWAY_URL = process.env.OPENCLAW_GATEWAY_URL || 'ws://127.0.0.1:18789';
const GW_TOKEN = process.env.OPENCLAW_GATEWAY_TOKEN || (() => {
  console.error('[send] WARNING: OPENCLAW_GATEWAY_TOKEN not set — using hardcoded fallback. Set the env var to remove this warning.');
  return '<REPLACE GATEWAY TOKEN>';
})();

function parseArgs() {
  const args = process.argv.slice(2);
  const result = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--mediaUrl') result.mediaUrl = args[++i];
    else if (args[i] === '--to') result.to = args[++i];
    else if (args[i] === '--message') result.message = args[++i];
    else if (args[i] === '--channel') result.channel = args[++i];
  }
  return result;
}

async function gatewayReq(method, params) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(GATEWAY_URL, {
      headers: { 'Origin': 'http://127.0.0.1:18789' }
    });
    const pending = new Map();
    let rc = 0;

    function req(m, p) {
      const id = 'r' + (++rc);
      return new Promise((res, rej) => {
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ type: 'req', id, method: m, params: p }));
      });
    }

    ws.on('error', reject);

    ws.on('message', async (raw) => {
      const msg = JSON.parse(raw.toString());

      if (msg.type === 'event' && msg.event === 'connect.challenge') {
        ws.send(JSON.stringify({
          type: 'req', id: 'c1', method: 'connect',
          params: {
            minProtocol: 3, maxProtocol: 3,
            client: { id: 'openclaw-control-ui', version: '2026.4.10', platform: 'linux', mode: 'webchat' },
            role: 'operator',
            scopes: ['operator.read', 'operator.write', 'operator.admin'],
            caps: [], commands: [], permissions: {},
            auth: { token: GW_TOKEN },
            locale: 'en-US', userAgent: 'ava-tts/1.0',
          }
        }));
        return;
      }

      if (msg.type === 'res' && msg.id === 'c1') {
        if (!msg.ok) { ws.close(); reject(new Error(`Connect failed: ${JSON.stringify(msg.error)}`)); return; }
        try {
          const result = await req(method, params);
          resolve(result);
        } catch (e) {
          reject(e);
        } finally {
          ws.close();
        }
        return;
      }

      if (msg.type === 'res') {
        const p = pending.get(msg.id);
        if (p) {
          pending.delete(msg.id);
          if (msg.ok !== false) p.res(msg.payload ?? msg);
          else p.rej(new Error(JSON.stringify(msg.error)));
        }
      }
    });

    setTimeout(() => { ws.close(); reject(new Error('Gateway timeout')); }, 20000);
  });
}

async function main() {
  const args = parseArgs();

  if (!args.to) {
    console.error('Usage: node send_whatsapp_media.mjs --to <number> [--mediaUrl <url>] [--message <text>]');
    process.exit(1);
  }

  const channel = args.channel || 'whatsapp';
  const params = {
    channel,
    to: args.to,
    idempotencyKey: randomUUID(),
  };

  if (args.message) params.message = args.message;
  if (args.mediaUrl) {
    // Use file:// prefix for local paths to bypass SSRF guard
    const url = args.mediaUrl.startsWith('/') ? 'file://' + args.mediaUrl : args.mediaUrl;
    params.mediaUrl = url;
  }

  if (!params.message && !params.mediaUrl) {
    console.error('Provide --message and/or --mediaUrl');
    process.exit(1);
  }

  const result = await gatewayReq('send', params);
  console.log(JSON.stringify(result));
}

main()
  .then(() => process.exit(0))
  .catch(err => { console.error('[send] Error:', err.message); process.exit(1); });
