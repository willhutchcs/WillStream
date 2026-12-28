'use strict';

class RateLimiter {
  constructor({ windowMs = 60_000, max = 600, maxEntries = 2000 } = {}) {
    this.windowMs = Math.max(1000, Number(windowMs) || 60_000);
    this.max = Math.max(1, Number(max) || 600);
    this.maxEntries = Math.max(10, Number(maxEntries) || 2000);
    this.entries = new Map();
  }

  _prune(now) {
    for (const [key, entry] of this.entries) {
      if (entry.resetAt <= now) this.entries.delete(key);
      else if (this.entries.size > this.maxEntries) this.entries.delete(key);
      else break;
    }
  }

  check(key, now = Date.now(), cost = 1, maxOverride = 0) {
    const cleanKey = String(key || 'unknown');
    const limit = Number(maxOverride) > 0 ? Number(maxOverride) : this.max;
    const ts = Number(now);
    this._prune(ts);
    let entry = this.entries.get(cleanKey);
    if (!entry || entry.resetAt <= ts) {
      entry = { count: 0, resetAt: ts + this.windowMs };
      this.entries.set(cleanKey, entry);
    }
    const amount = Math.max(1, Number(cost) || 1);
    if (entry.count + amount > limit) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: entry.resetAt,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - ts) / 1000)),
      };
    }
    entry.count += amount;
    return {
      allowed: true,
      remaining: Math.max(0, limit - entry.count),
      resetAt: entry.resetAt,
      retryAfterSec: 0,
    };
  }

  reset(key) {
    if (key === undefined) this.entries.clear();
    else this.entries.delete(String(key));
  }
}

module.exports = { RateLimiter };
