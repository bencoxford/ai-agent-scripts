#!/usr/bin/env node
/**
 * wav-to-opus.js - Convert WAV to Opus (OGG container, libopus codec)
 * Usage: node wav-to-opus.js <input.wav> <output.opus>
 *
 * WhatsApp voice notes require OGG/Opus. This script uses the bundled
 * ffmpeg-static binary at workspace/bin/ffmpeg.
 */

const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const [,, input, output] = process.argv;
if (!input || !output) {
  console.error('Usage: node wav-to-opus.js <input.wav> <output.opus>');
  process.exit(1);
}

if (!fs.existsSync(input)) {
  console.error(`Input file not found: ${input}`);
  process.exit(1);
}

const FFMPEG = path.join(__dirname, '..', 'bin', 'ffmpeg');
if (!fs.existsSync(FFMPEG)) {
  console.error(`ffmpeg not found at ${FFMPEG}`);
  process.exit(1);
}

const result = spawnSync(FFMPEG, [
  '-i', input,
  '-c:a', 'libopus',
  '-b:a', '32k',
  '-vbr', 'on',
  '-compression_level', '10',
  '-ar', '24000',        // 24kHz - Opus standard for voice
  '-ac', '1',            // mono
  '-application', 'voip', // optimised for voice
  output,
  '-y',                  // overwrite
], { stdio: ['ignore', 'pipe', 'pipe'] });

if (result.status !== 0) {
  console.error('ffmpeg failed:', result.stderr?.toString().slice(-500));
  process.exit(result.status ?? 1);
}

const size = fs.statSync(output).size;
console.log(`Converted: ${path.basename(input)} → ${path.basename(output)} (${(size/1024).toFixed(1)}KB)`);
