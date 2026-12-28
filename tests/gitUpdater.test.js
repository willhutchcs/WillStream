'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkForGitUpdates, applyGitUpdate } = require('../src/core/gitUpdater');
const { buildFloatingNotifications, stepNotificationFocus } = require('../src/core/notificationState');

test('buildFloatingNotifications renders GitHub update alert and supports Left/Right focus', () => {
  const items = buildFloatingNotifications({
    updateAlert: {
      hasUpdate: true,
      behindCount: 3,
      branch: 'main',
      latestMessage: 'Improve Willblock accuracy',
      remoteSha: 'deadbeef',
    },
    slotsCount: 0,
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'update');
  assert.equal(items[0].badge, 'GITHUB UPDATE');
  assert.ok(items[0].title.includes('3 new commits'));
  assert.deepEqual(items[0].buttons.map((b) => b.id), ['update', 'dismiss']);

  let st = stepNotificationFocus(items, { focusedKind: 'update', focusedButtonIndex: 0 }, 'ArrowRight');
  assert.deepEqual(st, { focusedKind: 'update', focusedButtonIndex: 1 });
  st = stepNotificationFocus(items, st, 'ArrowLeft');
  assert.deepEqual(st, { focusedKind: 'update', focusedButtonIndex: 0 });

  const signed = buildFloatingNotifications({
    updateAlert: {
      hasUpdate: true,
      kind: 'signed',
      version: '2.0.0',
      branch: 'stable',
      latestMessage: 'Signed release v2.0.0 available',
      updating: true,
    },
    slotsCount: 0,
  });
  assert.equal(signed[0].badge, 'SIGNED UPDATE');
  assert.match(signed[0].title, /Downloading verified update/i);
  assert.match(signed[0].subtitle, /Verifying signature and checksum/i);
});

test('checkForGitUpdates detects upstream commits and applyGitUpdate pulls and runs npm install when needed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-git-update-'));
  fs.mkdirSync(path.join(tmpDir, '.git'), { recursive: true });
  try {
    let headSha = '1111';
    let remoteSha = '1111';
    let npmRan = false;
    const calls = [];

    const fakeExecGit = async (args) => {
      calls.push(args.join(' '));
      const cmd = args[0];
      if (cmd === 'remote') return { stdout: 'https://github.com/willhutchcs/WillStream.git', stderr: '' };
      if (cmd === 'fetch') return { stdout: '', stderr: '' };
      if (cmd === 'symbolic-ref') return { stdout: 'origin/main', stderr: '' };
      if (cmd === 'rev-parse') {
        return { stdout: args[1] === 'HEAD' ? headSha : remoteSha, stderr: '' };
      }
      if (cmd === 'rev-list') {
        const range = String(args[2] || '');
        const base = range.split('..')[0];
        const baseVal = base === 'HEAD' ? headSha : base;
        return { stdout: baseVal === remoteSha ? '0' : '2', stderr: '' };
      }
      if (cmd === 'log') {
        return { stdout: 'Add home update prompt', stderr: '' };
      }
      if (cmd === 'pull') {
        headSha = remoteSha;
        return { stdout: 'Fast-forward', stderr: '' };
      }
      if (cmd === 'diff') {
        return { stdout: 'package.json\nsrc/main/main.js', stderr: '' };
      }
      return { stdout: '', stderr: '' };
    };

    const upToDate = await checkForGitUpdates(tmpDir, { execGit: fakeExecGit });
    assert.equal(upToDate.ok, true);
    assert.equal(upToDate.hasUpdate, false);

    remoteSha = '2222';
    const pending = await checkForGitUpdates(tmpDir, { execGit: fakeExecGit });
    assert.equal(pending.ok, true);
    assert.equal(pending.hasUpdate, true);
    assert.equal(pending.behindCount, 2);
    assert.equal(pending.branch, 'main');
    assert.equal(pending.latestMessage, 'Add home update prompt');

    const applied = await applyGitUpdate(tmpDir, pending.branch, {
      execGit: fakeExecGit,
      execNpm: async () => {
        npmRan = true;
        return { stdout: '', stderr: '' };
      },
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.afterHead, '2222');
    assert.equal(applied.npmUpdated, true);
    assert.equal(npmRan, true);
    assert.ok(calls.some((c) => c.includes('pull --ff-only --autostash origin main')));

    // When HEAD on disk already moved to 2222 while running process started at 1111
    const inPlaceUpdate = await checkForGitUpdates(tmpDir, { execGit: fakeExecGit, startedSha: '1111' });
    assert.equal(inPlaceUpdate.hasUpdate, true);
    assert.equal(inPlaceUpdate.localSha, '1111');
    assert.equal(inPlaceUpdate.remoteSha, '2222');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
