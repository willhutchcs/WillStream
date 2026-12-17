'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseSourcesText, SourceFileStore } = require('../src/core/sourceFileStore');

test('parseSourcesText handles comments, bare URLs, labels, and [disabled] prefix', () => {
  const raw = [
    '# Comment line',
    '',
    'https://site-a.example/live',
    'Sports Hub | site-b.example/streams',
    '[disabled] Backup Site | https://site-c.example/',
    'https://site-a.example/live',
  ].join('\n');

  const parsed = parseSourcesText(raw);
  assert.equal(parsed.length, 3);
  assert.deepEqual(
    parsed.map((s) => ({ name: s.name, url: s.url, enabled: s.enabled })),
    [
      { name: 'site-a.example', url: 'https://site-a.example/live', enabled: true },
      { name: 'Sports Hub', url: 'https://site-b.example/streams', enabled: true },
      { name: 'Backup Site', url: 'https://site-c.example/', enabled: false },
    ]
  );
});

test('SourceFileStore persists to plain text, preserves comments, and picks up manual edits', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-sources-'));
  const filePath = path.join(tmpDir, 'sources.txt');

  try {
    const store = new SourceFileStore(filePath);
    store.ensureExists([{ name: 'Seed Site', url: 'https://seed.example/live' }]);

    let list = store.listSources();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Seed Site');

    const added = store.saveSource({ name: 'Second', url: 'second.example/watch' });
    store.toggleSource(added.id, false);

    const textOnDisk = fs.readFileSync(filePath, 'utf8');
    assert.match(textOnDisk, /^# WillStream Site Finder/m);
    assert.match(textOnDisk, /^Seed Site \| https:\/\/seed\.example\/live$/m);
    assert.match(textOnDisk, /^\[disabled\] Second \| https:\/\/second\.example\/watch$/m);

    // Simulate user manually adding a line in a text editor
    fs.appendFileSync(filePath, 'Manual Site | https://manual.example/tv\n', 'utf8');
    list = store.listSources();
    assert.equal(list.length, 3);
    assert.equal(list[2].name, 'Manual Site');
    assert.equal(list[2].url, 'https://manual.example/tv');

    assert.equal(store.deleteSource(added.id), true);
    assert.equal(store.listSources().length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
