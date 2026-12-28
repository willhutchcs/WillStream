'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');

function canonicalUpdatePayload(manifest) {
  const payload = {
    schemaVersion: Number(manifest?.schemaVersion || 1),
    channel: String(manifest?.channel || 'stable'),
    version: String(manifest?.version || ''),
    publishedAt: String(manifest?.publishedAt || ''),
    artifacts: Array.isArray(manifest?.artifacts)
      ? manifest.artifacts.map((artifact) => ({
        platform: String(artifact?.platform || ''),
        arch: String(artifact?.arch || ''),
        url: String(artifact?.url || ''),
        sha256: String(artifact?.sha256 || '').toLowerCase(),
        size: Number(artifact?.size) || 0,
      }))
      : [],
  };
  return Buffer.from(JSON.stringify(payload), 'utf8');
}

function signUpdateManifest(manifest, privateKeyPem) {
  const signature = crypto.sign(null, canonicalUpdatePayload(manifest), privateKeyPem);
  return { ...manifest, signature: signature.toString('base64') };
}

function verifyUpdateManifest(manifest, publicKeyPem, now = Date.now()) {
  if (!manifest || typeof manifest !== 'object') {
    return { ok: false, error: 'Update manifest is missing.' };
  }
  if (!manifest.version || !Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    return { ok: false, error: 'Update manifest is incomplete.' };
  }
  if (manifest.expiresAt && Date.parse(manifest.expiresAt) < Number(now)) {
    return { ok: false, error: 'Update manifest has expired.' };
  }
  if (!manifest.signature || !publicKeyPem) {
    return { ok: false, error: 'Update manifest is not signed.' };
  }
  try {
    const valid = crypto.verify(
      null,
      canonicalUpdatePayload(manifest),
      publicKeyPem,
      Buffer.from(String(manifest.signature), 'base64')
    );
    if (!valid) return { ok: false, error: 'Update manifest signature is invalid.' };
  } catch (err) {
    return { ok: false, error: `Update signature verification failed: ${err.message || err}` };
  }
  return { ok: true, manifest };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let read = 0;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function verifyArtifactFile(filePath, artifact) {
  if (!artifact || !artifact.sha256) return { ok: false, error: 'Artifact checksum is missing.' };
  try {
    const actual = sha256File(filePath);
    const expected = String(artifact.sha256).toLowerCase();
    if (actual !== expected) {
      return { ok: false, error: `Checksum mismatch (expected ${expected.slice(0, 12)}..., got ${actual.slice(0, 12)}...).` };
    }
    const size = fs.statSync(filePath).size;
    if (artifact.size && Number(artifact.size) !== size) {
      return { ok: false, error: `Artifact size mismatch (expected ${artifact.size}, got ${size}).` };
    }
    return { ok: true, sha256: actual, size };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = {
  canonicalUpdatePayload,
  signUpdateManifest,
  verifyUpdateManifest,
  sha256File,
  verifyArtifactFile,
};
