'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BufferingTracker, StreamFallbackQueue } = require('../src/core/streamQueue');

test('StreamFallbackQueue steps down strictly from highest to lowest bitrate', () => {
  const queue = new StreamFallbackQueue();
  queue.setCandidates([
    { ok: true, embedUrl: 'https://low.example/1', bitrateBps: 1500000, bitrateLabel: '1.50 Mbps' },
    { ok: false, embedUrl: 'https://dead.example/2', bitrateBps: 9000000 },
    { ok: true, embedUrl: 'https://high.example/3', bitrateBps: 6500000, bitrateLabel: '6.50 Mbps' },
    { ok: true, embedUrl: 'https://mid.example/4', bitrateBps: 3200000, bitrateLabel: '3.20 Mbps' },
  ]);

  assert.equal(queue.getCurrent().embedUrl, 'https://high.example/3');
  assert.equal(queue.peekNext().embedUrl, 'https://mid.example/4');

  const second = queue.advanceToNext();
  assert.equal(second.embedUrl, 'https://mid.example/4');
  assert.equal(second.queuePosition, 2);
  assert.equal(second.queueTotal, 3);

  const third = queue.advanceToNext();
  assert.equal(third.embedUrl, 'https://low.example/1');
  assert.equal(queue.peekNext(), null);
  assert.equal(queue.advanceToNext(), null);

  // Manual jump back to mid should resume downward from mid -> low
  queue.setCurrentByUrl('https://mid.example/4');
  assert.equal(queue.peekNext().embedUrl, 'https://low.example/1');
});

test('BufferingTracker ignores pauses and startup grace, detects sustained stalls, and respects snooze', () => {
  const tracker = new BufferingTracker({
    consecutiveThresholdSec: 5,
    windowMs: 30000,
    windowEpisodesThreshold: 3,
    startupGraceMs: 8000,
    cooldownMs: 45000,
  });

  const t0 = 100000;
  tracker.reset(t0);

  // During startup grace period (< 8s), buffering does not prompt
  for (let sec = 1; sec <= 7; sec += 1) {
    const res = tracker.recordSample({
      now: t0 + sec * 1000,
      active: true,
      hasVideo: true,
      paused: false,
      readyState: 2,
      currentTime: 0,
    });
    assert.equal(res.shouldPrompt, false);
  }

  // User paused intentionally -> never prompts
  for (let sec = 9; sec <= 16; sec += 1) {
    const res = tracker.recordSample({
      now: t0 + sec * 1000,
      active: true,
      hasVideo: true,
      paused: true,
      readyState: 2,
      currentTime: 5,
    });
    assert.equal(res.shouldPrompt, false);
  }

  // Sustained 5s stall while unpaused -> triggers prompt
  let triggered = null;
  for (let sec = 17; sec <= 22; sec += 1) {
    triggered = tracker.recordSample({
      now: t0 + sec * 1000,
      active: true,
      hasVideo: true,
      paused: false,
      readyState: 2,
      currentTime: 10,
    });
  }
  assert.equal(triggered.shouldPrompt, true);
  assert.match(triggered.reason, /Stalled/);

  // Snooze suppresses prompts during cooldown
  tracker.snooze(t0 + 22000);
  const duringCooldown = tracker.recordSample({
    now: t0 + 30000,
    active: true,
    hasVideo: true,
    paused: false,
    readyState: 2,
    currentTime: 10,
  });
  assert.equal(duringCooldown.shouldPrompt, false);
});

test('BufferingTracker detects repeated micro-buffering episodes within 30s window', () => {
  const tracker = new BufferingTracker({
    consecutiveThresholdSec: 5,
    windowMs: 30000,
    windowEpisodesThreshold: 3,
    startupGraceMs: 0,
  });

  const t0 = 50000;
  tracker.reset(t0);

  // Episode 1 (1s stall, then plays)
  tracker.recordSample({ now: t0 + 1000, active: true, hasVideo: true, readyState: 2, currentTime: 1 });
  tracker.recordSample({ now: t0 + 2000, active: true, hasVideo: true, readyState: 4, currentTime: 2 });

  // Episode 2 (1s stall, then plays)
  tracker.recordSample({ now: t0 + 4000, active: true, hasVideo: true, readyState: 2, currentTime: 3 });
  tracker.recordSample({ now: t0 + 5000, active: true, hasVideo: true, readyState: 4, currentTime: 4 });

  // Episode 3 -> triggers repeated buffering prompt
  const res = tracker.recordSample({ now: t0 + 7000, active: true, hasVideo: true, readyState: 2, currentTime: 5 });
  assert.equal(res.shouldPrompt, true);
  assert.match(res.reason, /Repeated buffering/);
});
