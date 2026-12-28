'use strict';

/**
 * Tracks video playback progress and detects sustained or repeated buffering
 * while ignoring intentional pauses and initial startup grace periods.
 */
class BufferingTracker {
  /**
   * @param {{
   *   consecutiveThresholdSec?: number,
   *   windowMs?: number,
   *   windowStallSamplesThreshold?: number,
   *   windowEpisodesThreshold?: number,
   *   startupGraceMs?: number,
   *   cooldownMs?: number,
   * }} [options]
   */
  constructor(options = {}) {
    this.consecutiveThresholdSec = options.consecutiveThresholdSec ?? 5;
    this.windowMs = options.windowMs ?? 30000;
    this.windowStallSamplesThreshold = options.windowStallSamplesThreshold ?? 7;
    this.windowEpisodesThreshold = options.windowEpisodesThreshold ?? 3;
    this.startupGraceMs = options.startupGraceMs ?? 8000;
    this.cooldownMs = options.cooldownMs ?? 45000;
    this.reset(Date.now());
  }

  reset(now = Date.now()) {
    this.startedAt = now;
    this.cooldownUntil = 0;
    this.lastTime = null;
    this.lastSampleAt = null;
    this.wasStalled = false;
    this.consecutiveStallSec = 0;
    this.stallTimestamps = [];
    this.episodeTimestamps = [];
  }

  snooze(now = Date.now()) {
    this.cooldownUntil = now + this.cooldownMs;
    this.consecutiveStallSec = 0;
    this.wasStalled = false;
    this.stallTimestamps = [];
    this.episodeTimestamps = [];
  }

  /**
   * Record one video sample (intended ~1s cadence).
   * @param {{
   *   now?: number,
   *   active: boolean,
   *   hasVideo: boolean,
   *   paused?: boolean,
   *   ended?: boolean,
   *   readyState?: number,
   *   currentTime?: number,
   * }} sample
   * @returns {{ shouldPrompt: boolean, reason: string }}
   */
  recordSample(sample) {
    const now = sample.now ?? Date.now();
    if (!sample.active || !sample.hasVideo || sample.paused || sample.ended) {
      this.consecutiveStallSec = 0;
      this.wasStalled = false;
      this.lastTime = typeof sample.currentTime === 'number' ? sample.currentTime : null;
      this.lastSampleAt = now;
      return { shouldPrompt: false, reason: '' };
    }

    if (now < this.startedAt + this.startupGraceMs || now < this.cooldownUntil) {
      this.lastTime = typeof sample.currentTime === 'number' ? sample.currentTime : null;
      this.lastSampleAt = now;
      return { shouldPrompt: false, reason: '' };
    }

    const currentTime = typeof sample.currentTime === 'number' ? sample.currentTime : 0;
    const readyState = typeof sample.readyState === 'number' ? sample.readyState : 0;
    const dtSec = this.lastSampleAt ? Math.max(0.2, (now - this.lastSampleAt) / 1000) : 1;

    const timeFrozen = this.lastTime !== null && Math.abs(currentTime - this.lastTime) < 0.05;
    const stalled = readyState < 3 || timeFrozen;

    this.lastTime = currentTime;
    this.lastSampleAt = now;

    // Trim sliding window
    const cutoff = now - this.windowMs;
    this.stallTimestamps = this.stallTimestamps.filter((ts) => ts >= cutoff);
    this.episodeTimestamps = this.episodeTimestamps.filter((ts) => ts >= cutoff);

    if (!stalled) {
      this.consecutiveStallSec = 0;
      this.wasStalled = false;
      return { shouldPrompt: false, reason: '' };
    }

    this.consecutiveStallSec += dtSec;
    this.stallTimestamps.push(now);
    if (!this.wasStalled) {
      this.episodeTimestamps.push(now);
    }
    this.wasStalled = true;

    if (this.consecutiveStallSec >= this.consecutiveThresholdSec) {
      return {
        shouldPrompt: true,
        reason: `Stalled for ${Math.round(this.consecutiveStallSec)}s`,
      };
    }

    if (
      this.episodeTimestamps.length >= this.windowEpisodesThreshold ||
      this.stallTimestamps.length >= this.windowStallSamplesThreshold
    ) {
      return {
        shouldPrompt: true,
        reason: `Repeated buffering (${this.episodeTimestamps.length} stalls in ${Math.round(this.windowMs / 1000)}s)`,
      };
    }

    return { shouldPrompt: false, reason: '' };
  }
}

/**
 * Manages alternative stream candidates ordered strictly from highest to lowest bitrate.
 */
class StreamFallbackQueue {
  constructor() {
    this.candidates = [];
    this.currentIndex = -1;
  }

  clear() {
    this.candidates = [];
    this.currentIndex = -1;
  }

  /**
   * Store playable candidates ordered highest -> lowest bitrate.
   * @param {Array<object>} results
   * @param {string} [activeEmbedUrl]
   */
  setCandidates(results, activeEmbedUrl = '') {
    const playable = (Array.isArray(results) ? results : [])
      .filter((r) => r && r.ok && r.embedUrl)
      .map((r) => ({ ...r }))
      .sort((a, b) => {
        if (Number.isFinite(a.selectionScore) && Number.isFinite(b.selectionScore)) {
          const difference = b.selectionScore - a.selectionScore;
          if (difference) return difference;
        }
        const bwDiff = (b.bitrateBps || 0) - (a.bitrateBps || 0);
        if (bwDiff !== 0) return bwDiff;
        const areaDiff = (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
        if (areaDiff !== 0) return areaDiff;
        return (a.elapsedMs || Infinity) - (b.elapsedMs || Infinity);
      });

    this.candidates = playable;
    if (playable.length === 0) {
      this.currentIndex = -1;
      return;
    }

    if (activeEmbedUrl) {
      const idx = playable.findIndex((c) => c.embedUrl === activeEmbedUrl);
      if (idx > 0) playable.unshift(...playable.splice(idx, 1));
      this.currentIndex = 0;
    } else {
      this.currentIndex = 0;
    }
  }

  setCurrentByUrl(embedUrl) {
    if (!embedUrl) return;
    const idx = this.candidates.findIndex((c) => c.embedUrl === embedUrl);
    if (idx >= 0) {
      this.currentIndex = idx;
    }
  }

  getCurrent() {
    if (this.currentIndex < 0 || this.currentIndex >= this.candidates.length) {
      return null;
    }
    return this.candidates[this.currentIndex];
  }

  peekNext() {
    const nextIdx = this.currentIndex + 1;
    if (nextIdx < 0 || nextIdx >= this.candidates.length) {
      return null;
    }
    return {
      ...this.candidates[nextIdx],
      queuePosition: nextIdx + 1,
      queueTotal: this.candidates.length,
    };
  }

  advanceToNext() {
    const next = this.peekNext();
    if (!next) return null;
    this.currentIndex += 1;
    return next;
  }

  listAll() {
    return this.candidates.map((c, idx) => ({
      ...c,
      isCurrent: idx === this.currentIndex,
    }));
  }
}

module.exports = {
  BufferingTracker,
  StreamFallbackQueue,
};
