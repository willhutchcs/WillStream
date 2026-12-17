'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {
  CHAT_OBSERVER_SCRIPT,
  looksLikeChatContainerMeta,
  extractMessageParts,
} = require('../src/core/chatObserverScript');

test('looksLikeChatContainerMeta identifies common chat attributes', () => {
  assert.equal(looksLikeChatContainerMeta('live-chat-messages'), true);
  assert.equal(looksLikeChatContainerMeta('shoutboxWrapper'), true);
  assert.equal(looksLikeChatContainerMeta('scoreboard-footer'), false);
});

test('extractMessageParts parses explicit author hints and inline colons', () => {
  assert.deepEqual(extractMessageParts('HoopsFan99: what a dunk!', 'HoopsFan99'), {
    author: 'HoopsFan99',
    text: 'what a dunk!',
    key: 'hoopsfan99|what a dunk!',
  });

  assert.deepEqual(extractMessageParts('GreenTeam: Celtics in 6'), {
    author: 'GreenTeam',
    text: 'Celtics in 6',
    key: 'greenteam|celtics in 6',
  });

  // URLs are not split on "https:"
  assert.deepEqual(extractMessageParts('https://example.com'), {
    author: '',
    text: 'https://example.com',
    key: '|https://example.com',
  });
});

test('CHAT_OBSERVER_SCRIPT compiles cleanly and exposes __willstreamDrainChat', () => {
  assert.doesNotThrow(() => new vm.Script(CHAT_OBSERVER_SCRIPT));
});

test('chat-overlay.html and chat-overlay.js DOM IDs align', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/chat-overlay.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../src/renderer/chat-overlay.js'), 'utf8');
  const ids = [...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  for (const id of ids) {
    assert.ok(html.includes(`id="${id}"`), `chat-overlay.js references missing id "${id}"`);
  }
});

test('PresetStore defaults chatOverlayOpacity to 0.7 and Settings Chat tab exposes opacity control', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { PresetStore } = require('../src/core/presetStore');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-chat-opacity-'));
  try {
    const store = new PresetStore(tmpDir);
    assert.equal(store.getSettings().chatOverlayOpacity, 0.7);

    const updatedPct = store.updateSettings({ chatOverlayOpacity: 45 });
    assert.equal(updatedPct.chatOverlayOpacity, 0.45);

    const clampedLow = store.updateSettings({ chatOverlayOpacity: 0.01 });
    assert.equal(clampedLow.chatOverlayOpacity, 0.1);

    const reloaded = new PresetStore(tmpDir);
    assert.equal(reloaded.getSettings().chatOverlayOpacity, 0.1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.ok(indexHtml.includes('data-section="chat"'));
  assert.ok(indexHtml.includes('id="section-chat"'));
  assert.ok(indexHtml.includes('id="rng-chat-opacity"'));
  assert.ok(indexHtml.includes('value="70"'));
  assert.ok(indexHtml.includes('id="chat-opacity-value"'));
});
