'use strict';

/**
 * Self-contained script injected into stream frames (with userGesture=true)
 * to automatically start paused video players or click legitimate play buttons.
 *
 * Designed to avoid clicking full-screen clickjacker overlays or external links,
 * and stops automatically once playback begins or after the initial load window.
 */
const AUTO_PLAY_SCRIPT = `(() => {
  if (window.__willstreamAutoPlayRunning) return 'already-running';
  window.__willstreamAutoPlayRunning = true;

  const MAX_ATTEMPTS = 24;
  const INTERVAL_MS = 600;
  const MAX_CLICKS = 3;

  const KNOWN_SELECTORS = [
    '.vjs-big-play-button',
    '.plyr__control--overlaid',
    '.jw-display-icon-container',
    '.jw-icon-display',
    '.play-wrapper',
    '.fp-playbtn',
    '.fp-play',
    '.ytp-large-play-button',
    '.dplayer-play-icon',
    '.art-state',
    'button[aria-label*="play" i]',
    '[role="button"][aria-label*="play" i]',
    'button[title*="play" i]',
    '[role="button"][title*="play" i]',
    '[class*="play-btn" i]',
    '[class*="play-button" i]',
    '[class*="playButton" i]',
    '[class*="big-play" i]',
    '[class*="play-icon" i]',
    '[id*="play-btn" i]',
    '[id*="playBtn" i]'
  ];

  let attempts = 0;
  let clicks = 0;
  let lastClickAt = 0;
  let timer = null;
  let stopped = false;

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= 12 && rect.height >= 12;
  }

  function isUnsafeLink(el) {
    const anchor = el.closest ? el.closest('a[href]') : null;
    if (!anchor) return false;
    if (anchor.target === '_blank') return true;
    const href = anchor.getAttribute('href') || '';
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return false;
    try {
      const target = new URL(href, window.location.href);
      return target.origin !== window.location.origin;
    } catch {
      return true;
    }
  }

  function isLikelyClickjackerOverlay(el, isKnownSelector) {
    if (isKnownSelector) return false;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const coversViewport = rect.width >= vw * 0.9 && rect.height >= vh * 0.9;
    return coversViewport && el.tagName !== 'VIDEO';
  }

  function isAnyVideoPlaying() {
    const videos = Array.from(document.querySelectorAll('video'));
    return videos.some((v) => !v.paused && !v.ended && v.readyState >= 2);
  }

  function tryPlayVideos() {
    const videos = Array.from(document.querySelectorAll('video'));
    for (const video of videos) {
      if (video.paused && !video.ended) {
        try {
          const promise = video.play();
          if (promise && typeof promise.catch === 'function') {
            promise.catch(() => {});
          }
        } catch {
          // Ignore synchronous play errors
        }
      }
    }
  }

  function findPlayCandidate() {
    for (const selector of KNOWN_SELECTORS) {
      let matches = [];
      try {
        matches = Array.from(document.querySelectorAll(selector));
      } catch {
        continue;
      }
      const isKnown = selector.startsWith('.');
      for (const el of matches) {
        if (!isVisible(el)) continue;
        if (isUnsafeLink(el)) continue;
        if (isLikelyClickjackerOverlay(el, isKnown)) continue;
        // Skip pause buttons
        const label = ((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '')).toLowerCase();
        if (label.includes('pause')) continue;
        return el;
      }
    }

    // Fallback: look for a centered clickable element sitting over a paused <video>
    const videos = Array.from(document.querySelectorAll('video')).filter(isVisible);
    for (const video of videos) {
      const vr = video.getBoundingClientRect();
      const cx = vr.left + vr.width / 2;
      const cy = vr.top + vr.height / 2;
      const topEl = document.elementFromPoint(cx, cy);
      if (!topEl || topEl === video) continue;
      const clickable = topEl.closest('button, [role="button"], [onclick]') || topEl;
      if (isVisible(clickable) && !isUnsafeLink(clickable) && !isLikelyClickjackerOverlay(clickable, false)) {
        return clickable;
      }
    }

    return null;
  }

  function dispatchClick(el) {
    const rect = el.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const opts = { bubbles: true, cancelable: true, view: window, clientX, clientY };
    try {
      el.dispatchEvent(new MouseEvent('mousedown', opts));
      el.dispatchEvent(new MouseEvent('mouseup', opts));
      el.dispatchEvent(new MouseEvent('click', opts));
      if (typeof el.click === 'function') {
        el.click();
      }
    } catch {
      // Ignore DOM click errors
    }
  }

  function stop() {
    stopped = true;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    window.__willstreamAutoPlayRunning = false;
  }

  function tick() {
    attempts += 1;

    if (isAnyVideoPlaying()) {
      stop();
      return;
    }

    tryPlayVideos();
    if (isAnyVideoPlaying()) {
      stop();
      return;
    }

    const now = Date.now();
    if (clicks < MAX_CLICKS && now - lastClickAt >= 900) {
      const candidate = findPlayCandidate();
      if (candidate) {
        dispatchClick(candidate);
        clicks += 1;
        lastClickAt = now;
      }
    }

    if (attempts >= MAX_ATTEMPTS) {
      stop();
    }
  }

  tick();
  if (!stopped) {
    timer = setInterval(tick, INTERVAL_MS);
  }
  return stopped ? 'already-playing' : 'started';
})();`;

module.exports = {
  AUTO_PLAY_SCRIPT,
};
