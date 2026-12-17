'use strict';

const CHAT_CONTAINER_HINT_RE = /(chat|chatbox|shoutbox|messages?|comments?|cbox|tlk|stream-?chat|live-?chat)/i;

function normalizeWhitespace(value) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function looksLikeChatContainerMeta(metaText) {
  return CHAT_CONTAINER_HINT_RE.test(String(metaText || ''));
}

/**
 * Split a raw chat line or (authorHint, fullText) into { author, text } safely.
 */
function extractMessageParts(rawText, authorHint = '') {
  const cleanFull = normalizeWhitespace(rawText);
  if (!cleanFull || cleanFull.length < 2 || cleanFull.length > 320) {
    return null;
  }

  let author = normalizeWhitespace(authorHint).replace(/:$/, '').slice(0, 28);
  let text = cleanFull;

  if (author && text.toLowerCase().startsWith(author.toLowerCase())) {
    const remainder = text.slice(author.length).replace(/^[:\s-]+/, '').trim();
    if (remainder) {
      text = remainder;
    }
  } else if (!author) {
    const colonMatch = cleanFull.match(/^([A-Za-z0-9_.\- ]{2,24}):\s+(.+)$/);
    if (colonMatch && !/^https?$/i.test(colonMatch[1])) {
      author = colonMatch[1].trim();
      text = colonMatch[2].trim();
    }
  }

  if (!text || text.length > 280) return null;
  return {
    author,
    text,
    key: `${author.toLowerCase()}|${text.toLowerCase()}`,
  };
}

/**
 * Self-contained browser script injected into stream/host frames to detect live chat
 * containers spawning new message <div>s (or <li>s) and queue messages for Electron polling.
 */
const CHAT_OBSERVER_SCRIPT = `(() => {
  if (window.__willstreamChatInstalled) return true;
  window.__willstreamChatInstalled = true;

  const HINT_RE = /(chat|chatbox|shoutbox|messages?|comments?|cbox|tlk|stream-?chat|live-?chat)/i;
  const NOISE_TEXT_RE = /^(send|login|sign in|sign up|register|connect|loading|rules|clear|mute|hide|show|join chat|type a message\\.{0,3})$/i;
  const queue = [];
  const seenKeys = new Set();
  const seenOrder = [];
  const candidateCounts = new WeakMap();
  const discoveredContainers = new Set();
  let lastHeartbeat = Date.now();

  function cleanText(s) {
    return String(s || '').replace(/[\\r\\n\\t]+/g, ' ').replace(/\\s{2,}/g, ' ').trim();
  }

  function pushKey(key) {
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    seenOrder.push(key);
    if (seenOrder.length > 300) {
      const oldest = seenOrder.shift();
      if (oldest) seenKeys.delete(oldest);
    }
    return true;
  }

  function isExcludedElement(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'NAV' || tag === 'HEADER' || tag === 'FOOTER' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (el.closest('nav, header, footer')) return true;
    return false;
  }

  function hasChatHint(el) {
    if (!el || el.nodeType !== 1) return false;
    const meta = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '') + ' ' + (el.getAttribute('role') || '') + ' ' + (el.getAttribute('aria-label') || '');
    return HINT_RE.test(meta);
  }

  function extractFromNode(node) {
    if (!node || isExcludedElement(node)) return null;
    if (node.querySelectorAll && node.querySelectorAll('a').length > 3) return null;

    const raw = cleanText(node.innerText || node.textContent || '');
    if (!raw || raw.length < 2 || raw.length > 300 || NOISE_TEXT_RE.test(raw)) return null;

    let author = '';
    const authorEl = node.querySelector?.('[class*="user" i], [class*="author" i], [class*="name" i], [class*="nick" i], strong, b');
    if (authorEl && authorEl !== node) {
      const aText = cleanText(authorEl.textContent || '');
      if (aText && aText.length <= 28 && aText.length < raw.length) {
        author = aText.replace(/:$/, '');
      }
    }

    let text = raw;
    if (author && text.toLowerCase().startsWith(author.toLowerCase())) {
      const rest = text.slice(author.length).replace(/^[:\\s-]+/, '').trim();
      if (rest) text = rest;
    } else if (!author) {
      const m = raw.match(/^([A-Za-z0-9_.\\- ]{2,24}):\\s+(.+)$/);
      if (m && !/^https?$/i.test(m[1])) {
        author = m[1].trim();
        text = m[2].trim();
      }
    }

    if (!text || text.length > 260 || NOISE_TEXT_RE.test(text)) return null;
    const key = author.toLowerCase() + '|' + text.toLowerCase();
    if (!pushKey(key)) return null;

    return {
      author,
      text,
      timestamp: Date.now(),
    };
  }

  function scanExistingChatContainers() {
    const candidates = document.querySelectorAll('[id*="chat" i], [class*="chat" i], [role="log"]');
    for (const el of candidates) {
      if (isExcludedElement(el)) continue;
      const children = Array.from(el.children || []).filter((c) => !isExcludedElement(c));
      if (children.length >= 2 && children.length <= 200) {
        discoveredContainers.add(el);
        for (const child of children.slice(-18)) {
          const parsed = extractFromNode(child);
          if (parsed) queue.push(parsed);
        }
      }
    }
  }

  function observeTarget(target, addedNodes) {
    if (!target || isExcludedElement(target)) return;
    const msgChildren = addedNodes.filter((n) => n && n.nodeType === 1 && !isExcludedElement(n));
    if (msgChildren.length === 0) return;

    let tracked = discoveredContainers.has(target) || Boolean(target.closest && hasChatHint(target));
    if (!tracked) {
      let cur = target;
      for (let d = 0; d < 3 && cur; d++) {
        if (hasChatHint(cur)) {
          tracked = true;
          discoveredContainers.add(cur);
          break;
        }
        cur = cur.parentElement;
      }
    }

    if (!tracked) {
      const prev = candidateCounts.get(target) || 0;
      const validMsgs = msgChildren.filter((c) => {
        const t = cleanText(c.textContent || '');
        return t.length >= 3 && t.length <= 260 && !NOISE_TEXT_RE.test(t) && (!c.querySelectorAll || c.querySelectorAll('a').length <= 2);
      });
      const nextCount = prev + validMsgs.length;
      candidateCounts.set(target, nextCount);
      if (nextCount >= 2 && target.children && target.children.length >= 2) {
        tracked = true;
        discoveredContainers.add(target);
      }
    }

    if (!tracked) return;

    for (const item of msgChildren) {
      const parsed = extractFromNode(item);
      if (parsed) {
        queue.push(parsed);
        if (queue.length > 80) queue.shift();
      }
    }
  }

  function attachObserver() {
    if (!document.body) return;
    scanExistingChatContainers();
    const obs = new MutationObserver((mutations) => {
      lastHeartbeat = Date.now();
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes && m.addedNodes.length > 0) {
          observeTarget(m.target, Array.from(m.addedNodes));
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachObserver, { once: true });
  } else {
    attachObserver();
  }

  window.__willstreamDrainChat = () => {
    if (queue.length === 0) return [];
    return queue.splice(0, queue.length);
  };
  return true;
})()`;

module.exports = {
  CHAT_CONTAINER_HINT_RE,
  CHAT_OBSERVER_SCRIPT,
  normalizeWhitespace,
  looksLikeChatContainerMeta,
  extractMessageParts,
};
