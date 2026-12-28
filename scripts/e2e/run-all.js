'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const scripts = ['multistream.js', 'updater.js', 'webapp.js', 'webapp-player.js'];
const only = process.env.E2E_ONLY ? process.env.E2E_ONLY.split(',').map((s) => s.trim()).filter(Boolean) : null;

for (const script of scripts) {
  if (only && !only.some((filter) => script.includes(filter))) continue;
  const fullPath = path.join(__dirname, script);
  console.log(`\n=== Running E2E: ${script} ===`);
  const result = spawnSync(process.execPath, [fullPath], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`E2E failed: ${script}`);
    process.exit(result.status || 1);
  }
}
console.log('\nAll E2E checks passed.');
