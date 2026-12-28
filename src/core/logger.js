'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SENSITIVE_KEY_RE = /(token|password|secret|authorization|cookie|key)/i;

function redactValue(value, depth = 0) {
  if (depth > 5) return '[deep]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value
      .replace(/([?&](?:token|password|secret|key|sig)=)[^&#\s]+/gi, '$1[redacted]')
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactValue(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY_RE.test(key) ? '[redacted]' : redactValue(item, depth + 1);
  }
  return out;
}

function createLogger({ dir = '', fileName = 'willstream.log', maxBytes = 5 * 1024 * 1024, maxFiles = 5, now = () => new Date() } = {}) {
  const filePath = dir ? path.join(dir, fileName) : '';
  let listeners = [];

  function rotateIfNeeded() {
    if (!filePath) return;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size < maxBytes) return;
    } catch {
      return;
    }
    try {
      const oldest = `${filePath}.${maxFiles - 1}`;
      if (fs.existsSync(oldest)) fs.rmSync(oldest, { force: true });
      for (let i = maxFiles - 2; i >= 1; i -= 1) {
        const src = `${filePath}.${i}`;
        const dst = `${filePath}.${i + 1}`;
        if (fs.existsSync(src)) fs.renameSync(src, dst);
      }
      fs.renameSync(filePath, `${filePath}.1`);
    } catch {
      // Rotation failures must not break request handling.
    }
  }

  function write(level, event, fields = {}) {
    const entry = {
      ts: now().toISOString(),
      level: String(level || 'info'),
      event: String(event || ''),
      ...redactValue(fields || {}),
    };
    const line = JSON.stringify(entry);
    for (const listener of listeners) {
      try { listener(entry); } catch { /* ignore */ }
    }
    if (!filePath) return entry;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      rotateIfNeeded();
      fs.appendFileSync(filePath, `${line}\n`, 'utf8');
    } catch {
      // Logging failure must never crash the app.
    }
    return entry;
  }

  function readRecent(limit = 100) {
    if (!filePath) return [];
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      return text
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-Math.max(1, Math.min(500, limit)))
        .map((line) => {
          try { return JSON.parse(line); } catch { return { level: 'raw', message: line }; }
        });
    } catch {
      return [];
    }
  }

  return {
    filePath,
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
    write,
    readRecent,
    onEntry: (listener) => {
      if (typeof listener === 'function') listeners.push(listener);
    },
  };
}

module.exports = {
  createLogger,
  redactValue,
};
