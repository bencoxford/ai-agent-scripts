#!/usr/bin/env node
/**
 * send-email.js
 * Send email via Gmail SMTP using an App Password.
 *
 * Usage:
 *   node send-email.js --to <email> --subject <subject> --body <text>
 *
 * Env vars required:
 *   GMAIL_APP_PASSWORD  - 16-char Gmail App Password
 *   GMAIL_FROM          - sender email
 */

'use strict';

const net = require('net');
const tls = require('tls');

const GMAIL_HOST = 'smtp.gmail.com';
const GMAIL_PORT = 465; // SSL

function parseArgs() {
  const args = process.argv.slice(2);
  const result = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--to') result.to = args[++i];
    else if (args[i] === '--subject') result.subject = args[++i];
    else if (args[i] === '--body') result.body = args[++i];
    else if (args[i] === '--html') result.html = args[++i];
  }
  return result;
}

function base64(str) {
  return Buffer.from(str).toString('base64');
}

function buildEmail({ from, to, subject, body, html }) {
  const boundary = 'boundary_' + Date.now();
  const date = new Date().toUTCString();

  if (html) {
    return [
      `From: Ava <${from}>`,
      `To: ${to}`,
      `Subject: ${subject}`,
      `Date: ${date}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      ``,
      `--${boundary}`,
      `Content-Type: text/plain; charset=utf-8`,
      ``,
      body || html.replace(/<[^>]+>/g, ''),
      ``,
      `--${boundary}`,
      `Content-Type: text/html; charset=utf-8`,
      ``,
      html,
      ``,
      `--${boundary}--`,
    ].join('\r\n');
  }

  return [
    `From: Ava <${from}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${date}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    ``,
    body,
  ].join('\r\n');
}

function sendEmail({ from, to, subject, body, html, password }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: GMAIL_HOST, port: GMAIL_PORT }, () => {
      const email = buildEmail({ from, to, subject, body, html });
      const auth = base64(`\0${from}\0${password}`);
      let step = 0;

      const steps = [
        () => socket.write(`EHLO localhost\r\n`),
        () => socket.write(`AUTH PLAIN ${auth}\r\n`),
        () => socket.write(`MAIL FROM:<${from}>\r\n`),
        () => socket.write(`RCPT TO:<${to}>\r\n`),
        () => socket.write(`DATA\r\n`),
        () => socket.write(email + '\r\n.\r\n'),
        () => { socket.write(`QUIT\r\n`); resolve('Email sent!'); },
      ];

      socket.on('data', (data) => {
        const line = data.toString();
        // console.log('S:', line.trim());
        const code = parseInt(line.slice(0, 3));
        if (code >= 400) {
          reject(new Error('SMTP error: ' + line.trim()));
          socket.destroy();
          return;
        }
        if (steps[step]) steps[step++]();
      });

      socket.on('error', reject);
    });

    socket.on('error', reject);
    setTimeout(() => { socket.destroy(); reject(new Error('Timeout')); }, 15000);
  });
}

async function main() {
  const from = process.env.GMAIL_FROM;
  const password = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');

  if (!from || !password) {
    console.error('Missing GMAIL_FROM or GMAIL_APP_PASSWORD env vars');
    process.exit(1);
  }

  const args = parseArgs();
  if (!args.to || !args.subject || (!args.body && !args.html)) {
    console.error('Usage: node send-email.js --to <email> --subject <subject> --body <text> [--html <html>]');
    process.exit(1);
  }

  console.log(`Sending to ${args.to}...`);
  await sendEmail({ from, to: args.to, subject: args.subject, body: args.body, html: args.html, password });
  console.log('✅ Done!');
}

main().catch(err => { console.error('❌ Error:', err.message); process.exit(1); });
