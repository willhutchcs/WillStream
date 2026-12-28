'use strict';

/**
 * Mirror a GitHub release (assets + notes) from a source repo to a target
 * public releases feed so installed desktop/TV clients can update without
 * an access token.
 *
 * Usage:
 *   node scripts/release/mirror-public-release.js --tag v1.2.1
 * Optional flags: --source willhutchcs/WillStream --target willhutchcs/WillStream
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const DEFAULT_SOURCE = 'willhutchcs/WillStream';
const DEFAULT_TARGET = 'willhutchcs/WillStream';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const value = argv[i + 1];
    if (value && !value.startsWith('--')) {
      args[name] = value;
      i += 1;
    } else {
      args[name] = true;
    }
  }
  return args;
}

function gh(args, options = {}) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const tag = String(args.tag || '').trim();
  const source = String(args.source || DEFAULT_SOURCE).trim();
  const target = String(args.target || DEFAULT_TARGET).trim();
  if (!tag) {
    console.error('Usage: node scripts/release/mirror-public-release.js --tag vMAJOR.MINOR.PATCH [--source owner/repo] [--target owner/repo]');
    process.exit(1);
  }
  const releaseRaw = gh(['release', 'view', tag, '--repo', source, '--json', 'tagName,name,body,isDraft,isPrerelease,assets']);
  const release = JSON.parse(releaseRaw);
  const assets = Array.isArray(release.assets) ? release.assets : [];
  if (assets.length === 0) {
    console.error(`Release ${tag} in ${source} has no assets to mirror.`);
    process.exit(1);
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-mirror-'));
  try {
    const files = [];
    for (const asset of assets) {
      const name = String(asset.name || '').trim();
      if (!name) continue;
      gh(['release', 'download', tag, '--repo', source, '--pattern', name, '--dir', tempDir]);
      const filePath = path.join(tempDir, name);
      if (fs.existsSync(filePath)) files.push(filePath);
    }
    if (files.length === 0) throw new Error('No release assets were downloaded.');

    let targetExists = true;
    try {
      gh(['release', 'view', tag, '--repo', target]);
    } catch {
      targetExists = false;
    }
    if (!targetExists) {
      const notesFile = path.join(tempDir, 'release-notes.md');
      fs.writeFileSync(notesFile, release.body || '', 'utf8');
      gh([
        'release', 'create', tag,
        '--repo', target,
        '--title', release.name || `WillStream ${tag.replace(/^v/i, '')}`,
        '--notes-file', notesFile,
        ...(release.isPrerelease ? ['--prerelease'] : []),
      ], { inherit: true });
    } else if (release.body) {
      const notesFile = path.join(tempDir, 'release-notes.md');
      fs.writeFileSync(notesFile, release.body, 'utf8');
      gh(['release', 'edit', tag, '--repo', target, '--title', release.name || tag, '--notes-file', notesFile]);
    }
    gh(['release', 'upload', tag, ...files, '--repo', target, '--clobber'], { inherit: true });
    console.log(`Mirrored ${files.length} asset(s) for ${tag} to https://github.com/${target}/releases/tag/${tag}`);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main();
