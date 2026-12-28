#!/usr/bin/env node
'use strict';

/**
 * Create a signed update manifest for packaged release artifacts.
 *
 * Usage:
 *   node scripts/release/create-update-manifest.js \
 *     --private-key ./update-private.pem --version 1.2.0 \
 *     --artifact ./dist/WillStream-1.2.0.exe --platform win32 --arch x64 \
 *     --url https://github.com/willhutchcs/WillStream/releases/download/v1.2.0/WillStream-1.2.0.exe \
 *     --out ./dist/update-manifest.json
 */

const fs = require('node:fs');
const path = require('node:path');
const { signUpdateManifest, sha256File } = require('../../src/core/updateVerifier');

function arg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const privateKeyPath = arg('private-key');
const artifactPath = arg('artifact');
const platform = arg('platform', process.platform);
const arch = arg('arch', process.arch);
const url = arg('url');
const version = arg('version');
const channel = arg('channel', 'stable');
const outPath = arg('out', 'update-manifest.json');

if (!privateKeyPath || !artifactPath || !url || !version) {
  console.error('Missing required args: --private-key --artifact --url --version [--platform --arch --channel --out]');
  process.exit(1);
}

const privateKey = fs.readFileSync(path.resolve(privateKeyPath), 'utf8');
const artifactAbs = path.resolve(artifactPath);
const stat = fs.statSync(artifactAbs);
const manifest = {
  schemaVersion: 1,
  channel,
  version,
  publishedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
  artifacts: [{
    platform,
    arch,
    url,
    sha256: sha256File(artifactAbs),
    size: stat.size,
  }],
};
const signed = signUpdateManifest(manifest, privateKey);
fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(path.resolve(outPath), JSON.stringify(signed, null, 2), 'utf8');
console.log(`Signed update manifest written to ${path.resolve(outPath)} (version ${version}, ${platform}/${arch})`);
