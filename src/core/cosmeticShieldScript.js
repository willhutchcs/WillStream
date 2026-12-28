'use strict';

/**
 * In-frame Cosmetic & Click-Hijack Shield injected into stream frames when
 * adblock + cosmetic shielding are enabled.
 *
 * Defenses:
 * 1. Injects CSS hiding common ad banners, popunder overlays, and ad iframes
 *    without touching legitimate player containers or controls.
 * 2. Neutralizes window.open inside the page context.
 * 3. Sweeps and hides invisible/transparent click-hijack overlays placed over
 *    the video player, and external target="_blank" floating banner links.
 */
const COSMETIC_SHIELD_SCRIPT = `(() => {
  if (window.__willstreamCosmeticShieldActive) return 'already-active';
  window.__willstreamCosmeticShieldActive = true;

  // 1. Neutralize window.open at the JS layer as backup to setWindowOpenHandler
  try {
    Object.defineProperty(window, 'open', {
      configurable: true,
      writable: true,
      value: function () { return null; }
    });
  } catch {
    try { window.open = function () { return null; }; } catch {}
  }

  // 2. Inject cosmetic CSS for common stream-page ad slots & popups
  const STYLE_ID = 'willstream-cosmetic-shield-style';
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      'ins.adsbygoogle,',
      '[id*="ad-overlay" i]:not(video):not(.video-js):not(.plyr):not(.jwplayer),',
      '[class*="ad-overlay" i]:not(video):not(.video-js):not(.plyr):not(.jwplayer),',
      '[class*="ad-banner" i]:not(video),',
      '[id*="ad-banner" i]:not(video),',
      '[class*="popunder" i]:not(video),',
      '[id*="popunder" i]:not(video),',
      '[class*="popup-ad" i]:not(video),',
      '[id*="popup-ad" i]:not(video),',
      '.parallax:has(> script[src*="czernik.org"]),',
      '.adsbox,',
      '.ad-container:not(:has(video)),',
      'iframe[src*="doubleclick.net"],',
      'iframe[src*="googlesyndication.com"],',
      'iframe[src*="adsterra"],',
      'iframe[src*="exoclick"],',
      'iframe[src*="popads"]',
      '{ display: none !important; visibility: hidden !important; pointer-events: none !important; }'
    ].join('\\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function isProtectedPlayerElement(el) {
    if (!el || !el.tagName) return true;
    const tag = el.tagName.toUpperCase();
    if (tag === 'HTML' || tag === 'BODY' || tag === 'VIDEO' || tag === 'CANVAS' || tag === 'IFRAME') {
      return true;
    }
    if (el.querySelector && el.querySelector('video, canvas, iframe')) {
      return true;
    }
    if (el.closest && el.closest('.vjs-control-bar, .plyr__controls, .jw-controls, .jw-controlbar')) {
      return true;
    }
    const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
    const id = (el.id || '').toLowerCase();
    if (
      cls.includes('vjs-') ||
      cls.includes('plyr') ||
      cls.includes('jw-') ||
      cls.includes('clappr') ||
      cls.includes('dplayer') ||
      cls.includes('art-') ||
      id.includes('player')
    ) {
      return true;
    }
    return false;
  }

  function isExternalAnchor(el) {
    if (!el || !el.closest) return false;
    const anchor = el.tagName === 'A' ? el : el.closest('a[href]');
    if (!anchor) return false;
    const href = anchor.getAttribute('href') || '';
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return false;
    if (anchor.target === '_blank') return true;
    try {
      return new URL(href, window.location.href).origin !== window.location.origin;
    } catch {
      return true;
    }
  }

  function isTransparentColor(bg) {
    if (!bg || bg === 'transparent' || bg === 'none') return true;
    const match = bg.match(/rgba\\([^,]+,[^,]+,[^,]+,\\s*([0-9.]+)\\s*\\)/i);
    if (match) {
      return parseFloat(match[1]) <= 0.12;
    }
    return false;
  }

  function hideAdElement(el) {
    try {
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('pointer-events', 'none', 'important');
      el.setAttribute('data-willstream-shielded', '1');
    } catch {
      // Ignore read-only styles
    }
  }

  function sweep() {
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    if (vw < 40 || vh < 40) return;

    const candidates = document.querySelectorAll('div, a, span, section, aside');
    for (const el of candidates) {
      if (el.getAttribute && el.getAttribute('data-willstream-shielded') === '1') continue;
      if (isProtectedPlayerElement(el)) continue;

      let style;
      try {
        style = window.getComputedStyle(el);
      } catch {
        continue;
      }
      if (style.display === 'none' || style.visibility === 'hidden') continue;

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      // Fake age checks that insist on clicking browser "Allow" are push-ad
      // prompts. They are page elements, so network and popup blocking alone
      // cannot remove them.
      const text = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      if (text.length < 350 && /confirm.{0,100}over\\s*18.{0,100}click.{0,30}allow|click.{0,30}allow.{0,100}(?:view|watch|continue)|allow.{0,40}notifications/i.test(text)) {
        hideAdElement(el);
        let parent = el.parentElement;
        for (let depth = 0; depth < 3 && parent && !isProtectedPlayerElement(parent); depth += 1) {
          const parentText = (parent.innerText || '').replace(/\\s+/g, ' ').trim();
          if (parentText.length > 500 || !/allow/i.test(parentText)) break;
          const parentStyle = window.getComputedStyle(parent);
          if (parentStyle.position === 'fixed' || parentStyle.position === 'absolute') {
            hideAdElement(parent);
            break;
          }
          parent = parent.parentElement;
        }
        continue;
      }
      if (style.position !== 'fixed' && style.position !== 'absolute') continue;

      const coversMostly = rect.width >= vw * 0.55 && rect.height >= vh * 0.55;
      const z = Number.parseInt(style.zIndex, 10);
      const highZ = Number.isFinite(z) && z >= 10;

      // Case A: Invisible full-screen / player-covering clickjacker overlay
      const transparent = parseFloat(style.opacity) <= 0.15 || isTransparentColor(style.backgroundColor);
      const hasButtons = Boolean(el.querySelector && el.querySelector('button, [role="button"]'));
      if (coversMostly && transparent && (!hasButtons || isExternalAnchor(el))) {
        hideAdElement(el);
        continue;
      }

      // Case B: High-z overlay wrapping an off-origin / _blank external link
      if (highZ && isExternalAnchor(el) && (coversMostly || rect.height >= 40)) {
        hideAdElement(el);
      }
    }
  }

  sweep();
  let sweepQueued = false;
  const observer = new MutationObserver(() => {
    if (sweepQueued) return;
    sweepQueued = true;
    setTimeout(() => {
      sweepQueued = false;
      sweep();
    }, 150);
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  setInterval(sweep, 1500);
  return 'active';
})();`;

module.exports = {
  COSMETIC_SHIELD_SCRIPT,
};
