'use strict';

const { parseAttributes, decodeHtmlEntities, normalizeUrl } = require('./inputParser');
const { matchesDomain } = require('./adblock');

const NON_STREAM_HOSTS = [
  'google.com',
  'www.google.com',
  'recaptcha.net',
  'hcaptcha.com',
  'challenges.cloudflare.com',
  'platform.twitter.com',
  'connect.facebook.net',
  'www.facebook.com',
  'disqus.com',
  'www.googletagmanager.com',
  'bantertalks.com',
];

const GATE_MARKERS = [
  /challenges\.cloudflare\.com\/turnstile/i,
  /cf-turnstile/i,
  /g-recaptcha/i,
  /h-captcha/i,
  /verify you are human/i,
];

/**
 * Resolve a raw iframe src against a base page URL, returning null if invalid
 * or non-HTTP(S).
 * @param {string} rawSrc
 * @param {string} baseUrl
 * @returns {string | null}
 */
function resolveIframeUrl(rawSrc, baseUrl) {
  const cleaned = decodeHtmlEntities((rawSrc || '').trim());
  if (!cleaned || cleaned === 'about:blank' || cleaned.startsWith('javascript:') || cleaned.startsWith('data:')) {
    return null;
  }
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Score how likely an iframe candidate is to be the main video/stream player.
 * @param {object} item
 * @returns {number}
 */
function scoreCandidate(item) {
  let score = 0;
  const urlLower = (item.url || '').toLowerCase();
  const metaLower = `${item.title || ''} ${item.id || ''} ${item.className || ''}`.toLowerCase();

  if (/(embed|player|stream|live|watch|video|channel|tv|cast|hls|m3u8)/i.test(urlLower)) {
    score += 40;
  }
  if (/(embed|player|stream|video|frame|live)/i.test(metaLower)) {
    score += 20;
  }
  if (item.allow && /(autoplay|encrypted-media|fullscreen|picture-in-picture)/i.test(item.allow)) {
    score += 15;
  }
  if (item.allowFullscreen) {
    score += 15;
  }
  if (/(chat|comment|discord|twitter|facebook|widget|banner|donate)/i.test(urlLower + ' ' + metaLower)) {
    score -= 35;
  }

  const w = Number.parseInt(item.width, 10);
  const h = Number.parseInt(item.height, 10);
  if (Number.isFinite(w) && Number.isFinite(h)) {
    if (w <= 10 || h <= 10) {
      score -= 80; // Likely hidden tracking pixel
    } else if (w >= 300 && h >= 180) {
      score += 15;
    }
  }

  return score;
}

/**
 * Filter, deduplicate, and rank raw iframe descriptors.
 * @param {Array<{
 *   rawSrc: string,
 *   title?: string,
 *   allow?: string,
 *   allowFullscreen?: boolean,
 *   width?: string | number,
 *   height?: string | number,
 *   id?: string,
 *   className?: string,
 * }>} rawItems
 * @param {string} baseUrl
 * @param {{ evaluate?: (url: string) => { blocked: boolean } } | null} adBlocker
 * @returns {Array<object>}
 */
function rankIframeCandidates(rawItems, baseUrl, adBlocker = null) {
  const seen = new Set();
  const candidates = [];

  for (const raw of rawItems) {
    const resolvedUrl = resolveIframeUrl(raw.rawSrc, baseUrl);
    if (!resolvedUrl || seen.has(resolvedUrl)) continue;

    let hostname = '';
    try {
      hostname = new URL(resolvedUrl).hostname.toLowerCase();
    } catch {
      continue;
    }

    if (NON_STREAM_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`))) {
      continue;
    }
    const candidateText = `${resolvedUrl} ${raw.title || ''} ${raw.id || ''} ${raw.className || ''}`.toLowerCase();
    if (/(?:^|[./-])chat(?:[./-]|$)|(?:^|\/)ads?\.html(?:[?#\s]|$)|(?:^|[./-])widget(?:[./-]|$)/i.test(candidateText)) {
      continue;
    }
    if (adBlocker && adBlocker.evaluate(resolvedUrl).blocked) {
      continue;
    }

    seen.add(resolvedUrl);

    const candidate = {
      url: resolvedUrl,
      hostname,
      title: (raw.title || '').trim() || hostname,
      allow: (raw.allow || '').trim() || 'autoplay; fullscreen; encrypted-media; picture-in-picture',
      allowFullscreen: Boolean(raw.allowFullscreen),
      width: raw.width ? String(raw.width) : '',
      height: raw.height ? String(raw.height) : '',
      id: (raw.id || '').trim(),
      className: (raw.className || '').trim(),
      score: 0,
    };
    candidate.score = scoreCandidate(candidate);
    candidates.push(candidate);
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

/**
 * Detect whether an HTML document appears gated by a CAPTCHA or anti-bot check.
 * @param {string} html
 * @returns {string | null}
 */
function detectAntiBotGate(html) {
  if (!html) return null;
  for (const pattern of GATE_MARKERS) {
    if (pattern.test(html)) {
      return 'The target page appears to be protected by a CAPTCHA or anti-bot challenge.';
    }
  }
  return null;
}

/**
 * Detect whether HTML already appears to be a direct video/player page
 * (e.g. contains <video> or common web player libraries) with no outer wrapper needed.
 * @param {string} html
 * @returns {boolean}
 */
function hasDirectPlayerMarkers(html) {
  if (!html) return false;
  return /(<video\b|<source\b[^>]+(m3u8|mp4|mpd)|hls\.min\.js|hls\.js|videojs|jwplayer|clappr|plyr|shaka-player|dash\.all)/i.test(
    html
  );
}

/**
 * Extract and rank <iframe> candidates from static HTML.
 * @param {string} html
 * @param {string} baseUrl
 * @param {object | null} adBlocker
 * @returns {{ candidates: Array<object>, detectedGate: string | null, hasDirectPlayer: boolean }}
 */
function extractIframesFromHtml(html, baseUrl, adBlocker = null) {
  const detectedGate = detectAntiBotGate(html);
  const hasDirectPlayer = hasDirectPlayerMarkers(html);
  const rawItems = [];
  const iframeTagRegex = /<iframe\b([^>]*)>/gi;
  let match;

  while ((match = iframeTagRegex.exec(html || '')) !== null) {
    const attrs = parseAttributes(match[1] || '');
    const rawSrc =
      attrs.src ||
      attrs['data-src'] ||
      attrs['data-lazy-src'] ||
      attrs['data-url'] ||
      attrs['data-embed'] ||
      attrs['data-iframe'] ||
      '';
    if (!rawSrc) continue;

    rawItems.push({
      rawSrc,
      title: attrs.title || '',
      allow: attrs.allow || '',
      allowFullscreen: Object.prototype.hasOwnProperty.call(attrs, 'allowfullscreen'),
      width: attrs.width || '',
      height: attrs.height || '',
      id: attrs.id || '',
      className: attrs.class || '',
    });
  }

  // Some event pages publish their player URLs in inline JSON and create the
  // actual iframe only after JavaScript runs. Read those URLs without treating
  // the page's separate chat and ad iframes as streams.
  for (const variable of ['INITIAL_SOURCES', 'BACKUP_SOURCES']) {
    const arrayMatch = String(html || '').match(new RegExp(`\\b(?:const|let|var)\\s+${variable}\\s*=\\s*(\\[[^;]*\\])\\s*;`));
    if (!arrayMatch) continue;
    if (variable === 'BACKUP_SOURCES') {
      const kickoff = String(html || '').match(/\b(?:const|let|var)\s+MATCH_TS\s*=\s*(\d+)/);
      if (kickoff && Date.now() < Number(kickoff[1]) * 1000 - 120000) continue;
    }
    try {
      const sources = JSON.parse(arrayMatch[1]);
      if (Array.isArray(sources)) {
        for (const source of sources.slice(0, 20)) {
          if (source && typeof source.url === 'string') rawItems.push({ rawSrc: source.url, title: source.name || source.quality || variable });
        }
      }
    } catch {
      // Malformed site data should not block ordinary iframe extraction.
    }
  }

  const playerLinks = [];
  const anchorRegex = /<a\b([^>]*)>/gi;
  while ((match = anchorRegex.exec(html || '')) !== null) {
    const attrs = parseAttributes(match[1] || '');
    if (!/(^|\s)(?:stream-link|watch-link|player-link)(\s|$)/i.test(attrs.class || '')) continue;
    if (!attrs.href) continue;
    playerLinks.push({ rawSrc: attrs.href, title: attrs.title || attrs['aria-label'] || '', className: attrs.class || '' });
  }

  return {
    candidates: rankIframeCandidates(rawItems, baseUrl, adBlocker),
    playerLinks: rankIframeCandidates(playerLinks, baseUrl, adBlocker).slice(0, 12),
    detectedGate,
    hasDirectPlayer,
  };
}

/**
 * Check whether two hostnames belong to the same domain family
 * (e.g. example.com and www.example.com).
 * @param {string} hostA
 * @param {string} hostB
 * @returns {boolean}
 */
function isSameSiteFamily(hostA, hostB) {
  if (!hostA || !hostB) return false;
  return matchesDomain(hostA, hostB) || matchesDomain(hostB, hostA);
}

/**
 * Fetch a webpage via HTTP(S) with ad/off-site redirect protection and extract static <iframe> sources.
 * @param {string} rawPageUrl
 * @param {{ referer?: string, adBlocker?: object | null, timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 */
async function fetchAndExtractIframes(rawPageUrl, options = {}) {
  const initialUrl = normalizeUrl(rawPageUrl);
  const initialHost = new URL(initialUrl).hostname.toLowerCase();
  const timeoutMs = options.timeoutMs || 10000;
  const fetchFn = options.fetchImpl || fetch;
  const adBlocker = options.adBlocker || null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  };
  if (options.referer) {
    headers.Referer = options.referer;
  }

  try {
    let currentUrl = initialUrl;
    let response = null;
    const maxRedirects = 5;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (adBlocker && adBlocker.evaluate(currentUrl).blocked) {
        return {
          sourceUrl: currentUrl,
          candidates: [],
          detectedGate: null,
          blockedRedirect: `Blocked ad/tracker URL during inspect: ${currentUrl}`,
        };
      }

      response = await fetchFn(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers && response.headers.get ? response.headers.get('location') : null;
        if (!location) break;

        let nextUrl;
        try {
          nextUrl = new URL(location, currentUrl).toString();
        } catch {
          break;
        }

        const nextParsed = new URL(nextUrl);
        if (nextParsed.protocol !== 'http:' && nextParsed.protocol !== 'https:') {
          return {
            sourceUrl: currentUrl,
            candidates: [],
            detectedGate: null,
            blockedRedirect: `Blocked non-HTTP redirect to ${nextUrl}`,
          };
        }

        if (adBlocker && adBlocker.evaluate(nextUrl).blocked) {
          return {
            sourceUrl: currentUrl,
            candidates: [],
            detectedGate: null,
            blockedRedirect: `Blocked ad redirect to ${nextUrl}`,
          };
        }

        if (!isSameSiteFamily(nextParsed.hostname.toLowerCase(), initialHost)) {
          return {
            sourceUrl: currentUrl,
            candidates: [],
            detectedGate: null,
            blockedRedirect: `Blocked off-site redirect to ${nextParsed.hostname}`,
          };
        }

        currentUrl = nextUrl;
        continue;
      }

      break;
    }

    const finalUrl = (response && response.url) || currentUrl;
    const html = await response.text();
    const { candidates, playerLinks, detectedGate, hasDirectPlayer } = extractIframesFromHtml(html, finalUrl, adBlocker);

    if (detectedGate) {
      return { sourceUrl: finalUrl, candidates: [], detectedGate, hasDirectPlayer, status: response.status };
    }
    if (!response.ok && candidates.length === 0) {
      return {
        sourceUrl: finalUrl,
        candidates: [],
        detectedGate: null,
        hasDirectPlayer,
        status: response.status,
        httpError: `Page returned HTTP ${response.status} ${response.statusText || ''}`.trim(),
      };
    }

    return { sourceUrl: finalUrl, candidates, playerLinks, detectedGate: null, hasDirectPlayer, status: response.status };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  resolveIframeUrl,
  scoreCandidate,
  rankIframeCandidates,
  detectAntiBotGate,
  hasDirectPlayerMarkers,
  extractIframesFromHtml,
  isSameSiteFamily,
  fetchAndExtractIframes,
};
