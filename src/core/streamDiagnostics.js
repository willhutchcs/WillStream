'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const LOG_FILE_NAME = 'stream-diagnostics.jsonl';
const MAX_LOG_BYTES = 2 * 1024 * 1024;

function createDiagnosticRunId(now = Date.now()) {
  return `ws-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function redactUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '[redacted URL]';
    const parts = url.pathname.split('/').map((part) => {
      if (part.length >= 32 || /^[a-f0-9]{24,}$/i.test(part)) return '[redacted]';
      return part;
    });
    return `${url.protocol}//${url.host}${parts.join('/')}`;
  } catch {
    return '[redacted URL]';
  }
}

function redactText(value) {
  return String(value || '').replace(/https?:\/\/[^\s"'<>\])}]+/gi, (match) => redactUrl(match));
}

function sanitizeDiagnostic(value, key = '', depth = 0) {
  if (/authorization|cookie|password|secret|token/i.test(key)) return '[redacted]';
  if (depth > 8) return '[truncated]';
  if (typeof value === 'string') {
    return /url|uri|src|referer|referrer|manifest/i.test(key) ? redactUrl(value) : redactText(value);
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeDiagnostic(item, key, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [childKey, childValue] of Object.entries(value).slice(0, 150)) {
      out[childKey] = sanitizeDiagnostic(childValue, childKey, depth + 1);
    }
    return out;
  }
  return String(value ?? '');
}

function formatDiagnosticReport(report) {
  return JSON.stringify(sanitizeDiagnostic(report), null, 2);
}

async function appendStreamDiagnostic(userDataDir, report) {
  if (!userDataDir) return '';
  const dir = path.resolve(userDataDir);
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, LOG_FILE_NAME);
  const entry = `${JSON.stringify(sanitizeDiagnostic({ ...report, loggedAt: new Date().toISOString() }))}\n`;
  try {
    const stat = await fs.stat(filePath);
    if (stat.size + Buffer.byteLength(entry) > MAX_LOG_BYTES) {
      const previous = `${filePath}.1`;
      await fs.rm(previous, { force: true });
      await fs.rename(filePath, previous);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  await fs.appendFile(filePath, entry, 'utf8');
  return filePath;
}

module.exports = {
  LOG_FILE_NAME,
  createDiagnosticRunId,
  redactUrl,
  sanitizeDiagnostic,
  formatDiagnosticReport,
  appendStreamDiagnostic,
};
