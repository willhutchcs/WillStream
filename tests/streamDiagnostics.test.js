'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  LOG_FILE_NAME,
  redactUrl,
  sanitizeDiagnostic,
  appendStreamDiagnostic,
} = require('../src/core/streamDiagnostics');

test('redacts credentials, query, hash, and long path tokens from diagnostic URLs', () => {
  assert.equal(
    redactUrl('https://user:pass@media.example/live/abcdefghijklmnopqrstuvwxyz0123456789?token=abc&sig=xyz#player'),
    'https://media.example/live/[redacted]',
  );
});

test('sanitizes sensitive fields and embedded signed URLs', () => {
  const safe = sanitizeDiagnostic({
    url: 'https://media.example/master.m3u8?token=private',
    authorization: 'Bearer secret',
    message: 'GET https://media.example/master.m3u8?token=private returned HTTP 403',
  });
  assert.equal(safe.url, 'https://media.example/master.m3u8');
  assert.equal(safe.authorization, '[redacted]');
  assert.equal(safe.message, 'GET https://media.example/master.m3u8 returned HTTP 403');
});

test('appends one sanitized JSON report per line', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'willstream-diagnostics-'));
  try {
    const filePath = await appendStreamDiagnostic(dir, {
      runId: 'test-run',
      url: 'https://media.example/live.m3u8?token=private',
      reason: 'manifest HTTP 404',
    });
    assert.equal(path.basename(filePath), LOG_FILE_NAME);
    const lines = (await fs.readFile(filePath, 'utf8')).trim().split('\n');
    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]);
    assert.equal(parsed.url, 'https://media.example/live.m3u8');
    assert.equal(parsed.reason, 'manifest HTTP 404');
    assert.ok(parsed.loggedAt);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
