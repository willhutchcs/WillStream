'use strict';

const { parseAttributes, decodeHtmlEntities, normalizeUrl } = require('./inputParser');
const { detectAntiBotGate, isSameSiteFamily } = require('./iframeExtractor');

const NON_STREAM_LINK_HOSTS = [
  'google.com',
  'www.google.com',
  'facebook.com',
  'www.facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  't.me',
  'discord.gg',
  'discord.com',
  'youtube.com',
  'youtu.be',
];

const UTILITY_PATH_REGEX = /\/(login|signin|signup|register|privacy|terms|tos|dmca|contact|about|faq|cookie|advertise)(\/|$|\?)/i;

/**
 * Split user keyword input (comma or newline separated) into normalized phrases.
 * @param {string} rawKeywords
 * @returns {string[]}
 */
function parseKeywords(rawKeywords) {
  return String(rawKeywords || '')
    .split(/[\r\n,;]+/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Strip HTML tags and collapse whitespace into plain searchable text.
 * @param {string} htmlFragment
 * @returns {string}
 */
function stripHtmlText(htmlFragment) {
  return decodeHtmlEntities(String(htmlFragment || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Evaluate how strongly `searchableText` and `url` match any of `keywords`.
 * Supports multi-word keyword phrases (all words in a phrase must be present).
 * @param {string} text
 * @param {string} url
 * @param {string[]} keywords
 * @returns {{ matched: string[], score: number }}
 */
function scoreKeywordMatch(text, url, keywords) {
  const haystackText = String(text || '').toLowerCase();
  const haystackUrl = String(url || '').toLowerCase();
  const combined = `${haystackText} ${haystackUrl}`;
  const matched = [];
  let score = 0;

  for (const phrase of keywords) {
    const words = phrase.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    const allWordsPresent = words.every((w) => combined.includes(w));
    if (!allWordsPresent) continue;

    matched.push(phrase);
    score += 25;
    if (haystackText.includes(phrase)) {
      score += 20;
    }
    if (haystackUrl.includes(phrase.replace(/\s+/g, '-')) || haystackUrl.includes(phrase.replace(/\s+/g, ''))) {
      score += 15;
    }
  }

  return { matched, score };
}

/**
 * Resolve a raw href against a base URL and validate it as a safe HTTP(S) target.
 * @param {string} rawHref
 * @param {string} baseUrl
 * @param {object | null} adBlocker
 * @returns {string | null}
 */
function resolveSafeCandidateHref(rawHref, baseUrl, adBlocker = null) {
  const cleaned = decodeHtmlEntities(String(rawHref || '').trim());
  if (
    !cleaned ||
    cleaned === '#' ||
    cleaned.startsWith('#') ||
    cleaned.startsWith('javascript:') ||
    cleaned.startsWith('mailto:') ||
    cleaned.startsWith('tel:') ||
    cleaned.startsWith('data:')
  ) {
    return null;
  }

  let resolved;
  try {
    resolved = new URL(cleaned, baseUrl);
  } catch {
    return null;
  }

  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    return null;
  }

  const finalUrl = resolved.toString();
  const host = resolved.hostname.toLowerCase();
  if (NON_STREAM_LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
    return null;
  }
  if (UTILITY_PATH_REGEX.test(resolved.pathname)) {
    return null;
  }
  if (adBlocker && adBlocker.evaluate(finalUrl).blocked) {
    return null;
  }
  return finalUrl;
}

/**
 * Filter, deduplicate, and rank raw { href, text, containerText, title } items
 * against user keywords.
 *
 * @param {Array<{ href: string, text?: string, containerText?: string, title?: string }>} rawLinks
 * @param {string} baseUrl
 * @param {string[]} keywords
 * @param {object | null} adBlocker
 * @returns {Array<{ url: string, title: string, matchedKeywords: string[], score: number, sourceUrl: string }>}
 */
function rankMatchedLinks(rawLinks, baseUrl, keywords, adBlocker = null) {
  if (!Array.isArray(keywords) || keywords.length === 0) return [];
  const byUrl = new Map();

  let baseNormalized = baseUrl;
  try {
    baseNormalized = new URL(baseUrl).toString();
  } catch {
    // Keep as-is
  }

  for (const item of rawLinks) {
    const resolvedUrl = resolveSafeCandidateHref(item.href, baseUrl, adBlocker);
    if (!resolvedUrl || resolvedUrl === baseNormalized) continue;

    const linkText = stripHtmlText(item.text || '');
    const containerText = stripHtmlText(item.containerText || '');
    const attrTitle = stripHtmlText(item.title || '');

    // Avoid huge outer layout divs that accidentally contain dozens of unrelated matches
    const boundedContainer = containerText.length <= 320 ? containerText : '';
    const searchable = [linkText, attrTitle, boundedContainer].filter(Boolean).join(' ');
    const { matched, score } = scoreKeywordMatch(searchable, resolvedUrl, keywords);

    if (matched.length === 0) continue;

    const displayTitle =
      (linkText && !/^(watch|stream|play|link\s*\d*|hd|sd)$/i.test(linkText) ? linkText : '') ||
      attrTitle ||
      boundedContainer ||
      new URL(resolvedUrl).hostname;

    const prev = byUrl.get(resolvedUrl);
    if (!prev || score > prev.score) {
      byUrl.set(resolvedUrl, {
        url: resolvedUrl,
        title: displayTitle.slice(0, 120),
        matchedKeywords: matched,
        score,
        sourceUrl: baseUrl,
      });
    }
  }

  return Array.from(byUrl.values()).sort((a, b) => b.score - a.score);
}

/**
 * Extract links inside <div> blocks (including <div href|data-href|data-url>
 * and <a href> inside <div>) matching any of the user's keywords from static HTML.
 *
 * @param {string} html
 * @param {string} baseUrl
 * @param {string[]} keywords
 * @param {object | null} adBlocker
 * @returns {{ matches: Array<object>, detectedGate: string | null }}
 */
function extractMatchingLinksFromHtml(html, baseUrl, keywords, adBlocker = null) {
  const detectedGate = detectAntiBotGate(html);
  const rawLinks = [];
  const source = String(html || '');

  // 1. Direct <div ... href|data-href|data-url="...">...</div>
  const divAttrRegex = /<div\b([^>]*\b(?:href|data-href|data-url)\s*=[^>]*)>([\s\S]{0,400}?)<\/div>/gi;
  let match;
  while ((match = divAttrRegex.exec(source)) !== null) {
    const attrs = parseAttributes(match[1] || '');
    const href = attrs.href || attrs['data-href'] || attrs['data-url'] || '';
    if (!href) continue;
    rawLinks.push({
      href,
      text: match[2] || '',
      title: attrs.title || attrs['aria-label'] || '',
    });
  }

  // 2. <div ...>...<a href="...">...</a>...</div> blocks (compact inner HTML up to 600 chars)
  const divBlockRegex = /<div\b[^>]*>([\s\S]{1,650}?)<\/div>/gi;
  while ((match = divBlockRegex.exec(source)) !== null) {
    const inner = match[1] || '';
    if (!/<a\b/i.test(inner)) continue;

    // Skip outer container divs that wrap multiple nested divs
    const nestedDivCount = (inner.match(/<div\b/gi) || []).length;
    if (nestedDivCount > 2) continue;

    const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let aMatch;
    while ((aMatch = anchorRegex.exec(inner)) !== null) {
      const attrs = parseAttributes(aMatch[1] || '');
      const href = attrs.href || attrs['data-href'] || attrs['data-url'] || '';
      if (!href) continue;
      rawLinks.push({
        href,
        text: aMatch[2] || '',
        containerText: inner,
        title: attrs.title || attrs['aria-label'] || '',
      });
    }
  }

  // 3. Fallback: standalone <a href="..."> whose own text/title/href matches
  const allAnchorRegex = /<a\b([^>]*)>([\s\S]{0,250}?)<\/a>/gi;
  while ((match = allAnchorRegex.exec(source)) !== null) {
    const attrs = parseAttributes(match[1] || '');
    const href = attrs.href || attrs['data-href'] || '';
    if (!href) continue;
    rawLinks.push({
      href,
      text: match[2] || '',
      title: attrs.title || attrs['aria-label'] || '',
    });
  }

  return {
    matches: rankMatchedLinks(rawLinks, baseUrl, keywords, adBlocker),
    detectedGate,
  };
}

/**
 * Fetch a custom source website with ad/off-site redirect protection and
 * extract matching stream links.
 *
 * @param {string} rawSiteUrl
 * @param {string[]} keywords
 * @param {{ adBlocker?: object | null, timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 */
const listingCache = new Map();

function looksLikeDynamicShell(html) {
  const source = String(html || '');
  return /<script[^>]+type=["']module["']|__NUXT_DATA__|__NEXT_DATA__|<div[^>]+id=["'](?:root|app|__next)["']/i.test(source);
}

function jsonStreamCatalogEndpoint(html, siteUrl) {
  const source = String(html || '');
  if (/(?:sfFetch|fetch)\s*\(\s*['"]\/streams['"]\s*\)/i.test(source)) {
    return new URL('/streams', siteUrl).href;
  }
  const apiBase = source.match(/\bapiBase\s*:\s*["'](https?:\/\/[^"']+\/api)["']/i);
  if (apiBase) {
    const endpoint = new URL(`${apiBase[1]}/streams`);
    if (isSameSiteFamily(endpoint.hostname, new URL(siteUrl).hostname)) return endpoint.href;
  }
  return '';
}

async function searchJsonStreamCatalog(siteUrl, keywords, fetchImpl = fetch, endpoint = new URL('/streams', siteUrl).href) {
  let response;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    response = await fetchImpl(endpoint, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (response.status !== 204) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!response.ok || response.status === 204) throw new Error(`Stream catalog returned HTTP ${response.status}`);
  const data = await response.json();
  const groups = data?.streams && typeof data.streams === 'object' ? data.streams : {};
  const matches = [];
  if (Array.isArray(groups)) {
    for (const group of groups) {
      for (const stream of Array.isArray(group.streams) ? group.streams : []) {
        for (const source of [stream, ...(Array.isArray(stream.substreams) ? stream.substreams : [])]) {
          const path = String(source.uri_name || '');
          if (!/^[a-z0-9/_-]+$/i.test(path)) continue;
          const url = new URL(`/live/${path}`, siteUrl).href;
          const embedUrl = String(source.iframe || '');
          if (!/^https?:\/\//i.test(embedUrl)) continue;
          const title = String(stream.name || path);
          const { matched, score } = scoreKeywordMatch(title, url, keywords);
          if (score > 0) matches.push({ url, embedUrl, title, matchedKeywords: matched, score, sourceUrl: siteUrl });
        }
      }
    }
    return matches.sort((a, b) => b.score - a.score);
  }
  for (const [category, streams] of Object.entries(groups)) {
    if (!/^[a-z0-9-]+$/i.test(category) || !Array.isArray(streams)) continue;
    for (const stream of streams) {
      const key = String(stream.stream_key || '');
      if (!/^[a-z0-9-]+$/i.test(key)) continue;
      const url = new URL(`/player/${category}/${key}`, siteUrl).href;
      const title = String(stream.name || key);
      const { matched, score } = scoreKeywordMatch(title, url, keywords);
      if (score > 0) matches.push({ url, title, matchedKeywords: matched, score, sourceUrl: siteUrl });
    }
  }
  return matches.sort((a, b) => b.score - a.score);
}

async function fetchAndScrapeSite(rawSiteUrl, keywords, options = {}) {
  const initialUrl = normalizeUrl(rawSiteUrl);
  const cached = options.cacheListing && listingCache.get(initialUrl);
  if (cached && Date.now() - cached.at < 45000) {
    return { siteUrl: cached.url, status: 200, dynamicShell: looksLikeDynamicShell(cached.html), jsonStreamCatalog: jsonStreamCatalogEndpoint(cached.html, cached.url), ...extractMatchingLinksFromHtml(cached.html, cached.url, keywords, options.adBlocker || null) };
  }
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

  try {
    let currentUrl = initialUrl;
    let response = null;
    const maxRedirects = 5;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (adBlocker && adBlocker.evaluate(currentUrl).blocked) {
        return {
          siteUrl: currentUrl,
          matches: [],
          detectedGate: null,
          blockedRedirect: `Blocked ad URL on source site: ${currentUrl}`,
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
            siteUrl: currentUrl,
            matches: [],
            detectedGate: null,
            blockedRedirect: `Blocked non-HTTP redirect to ${nextUrl}`,
          };
        }
        if (adBlocker && adBlocker.evaluate(nextUrl).blocked) {
          return {
            siteUrl: currentUrl,
            matches: [],
            detectedGate: null,
            blockedRedirect: `Blocked ad redirect to ${nextUrl}`,
          };
        }
        if (!isSameSiteFamily(nextParsed.hostname.toLowerCase(), initialHost)) {
          return {
            siteUrl: currentUrl,
            matches: [],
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
    const { matches, detectedGate } = extractMatchingLinksFromHtml(html, finalUrl, keywords, adBlocker);
    if (options.cacheListing && response.ok && !detectedGate && html.length < 2 * 1024 * 1024) {
      if (listingCache.size >= 80) listingCache.delete(listingCache.keys().next().value);
      listingCache.set(initialUrl, { url: finalUrl, html, at: Date.now() });
    }

    if (detectedGate) {
      return { siteUrl: finalUrl, matches: [], detectedGate, status: response.status };
    }
    if (!response.ok && matches.length === 0) {
      return {
        siteUrl: finalUrl,
        matches: [],
        detectedGate: null,
        status: response.status,
        httpError: `HTTP ${response.status} ${response.statusText || ''}`.trim(),
      };
    }

    return { siteUrl: finalUrl, matches, detectedGate: null, status: response.status, dynamicShell: looksLikeDynamicShell(html), jsonStreamCatalog: jsonStreamCatalogEndpoint(html, finalUrl) };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  parseKeywords,
  stripHtmlText,
  scoreKeywordMatch,
  resolveSafeCandidateHref,
  rankMatchedLinks,
  extractMatchingLinksFromHtml,
  fetchAndScrapeSite,
  searchJsonStreamCatalog,
};
