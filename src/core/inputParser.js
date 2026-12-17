'use strict';

const HTML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&#x2F;': '/',
};

/**
 * Decode common HTML entities found inside pasted iframe attributes.
 * @param {string} value
 * @returns {string}
 */
function decodeHtmlEntities(value) {
  if (!value) return '';
  return value.replace(/&(?:amp|lt|gt|quot|#39|#x27|#x2F);/gi, (m) => {
    const key = m.toLowerCase();
    return HTML_ENTITIES[key] ?? m;
  });
}

/**
 * Parse attributes from an opening HTML tag string.
 * @param {string} attrString
 * @returns {Record<string, string>}
 */
function parseAttributes(attrString) {
  const attrs = {};
  const attrRegex = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const name = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeHtmlEntities(rawVal.trim());
  }
  return attrs;
}

/**
 * Normalize a user-supplied URL string (supports protocol-relative // and bare domains).
 * @param {string} rawUrl
 * @returns {string}
 */
function normalizeUrl(rawUrl) {
  const trimmed = decodeHtmlEntities((rawUrl || '').trim());
  if (!trimmed) {
    throw new Error('Please enter a stream URL or an <iframe> snippet.');
  }

  let candidate = trimmed;
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Could not parse a valid URL from the input.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}". Only http and https are allowed.`);
  }

  return parsed.toString();
}

/**
 * Parse either a direct URL or an HTML <iframe> snippet into structured stream launch config.
 * @param {string} rawInput
 * @returns {{
 *   url: string,
 *   fromIframe: boolean,
 *   iframeAttributes: Record<string, string>,
 *   allow: string,
 *   title: string
 * }}
 */
function parseStreamInput(rawInput) {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a stream URL or an <iframe> snippet.');
  }

  const iframeMatch = trimmed.match(/<iframe\b([^>]*)>/i);
  if (iframeMatch) {
    const attrs = parseAttributes(iframeMatch[1] || '');
    if (!attrs.src) {
      throw new Error('Found an <iframe> tag, but it is missing a valid src attribute.');
    }
    const url = normalizeUrl(attrs.src);
    let fallbackTitle = '';
    try {
      fallbackTitle = new URL(url).hostname;
    } catch {
      fallbackTitle = 'Stream';
    }
    return {
      url,
      fromIframe: true,
      iframeAttributes: attrs,
      allow: attrs.allow || 'autoplay; fullscreen; encrypted-media; picture-in-picture',
      title: attrs.title || fallbackTitle,
    };
  }

  // Also reject arbitrary HTML without an iframe tag so users get a clear error
  if (trimmed.startsWith('<') && trimmed.includes('>')) {
    throw new Error('HTML snippet detected, but no <iframe> tag with a src attribute was found.');
  }

  const url = normalizeUrl(trimmed);
  return {
    url,
    fromIframe: false,
    iframeAttributes: {},
    allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture',
    title: new URL(url).hostname,
  };
}

/**
 * Split user input into individual stream links or <iframe> snippets when multiple
 * items are pasted (newline, comma, semicolon, or space-separated URLs).
 * Keeps a single <iframe> HTML snippet intact.
 *
 * @param {string} rawInput
 * @returns {string[]}
 */
function splitMultipleInputs(rawInput) {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return [];

  // Extract multiple <iframe>...</iframe> tags if present
  const iframeBlocks = trimmed.match(/<iframe\b[^>]*>[\s\S]*?<\/iframe>|<iframe\b[^>]*\/?>/gi);
  if (iframeBlocks && iframeBlocks.length > 1) {
    return Array.from(new Set(iframeBlocks.map((s) => s.trim()).filter(Boolean)));
  }
  if (iframeBlocks && iframeBlocks.length === 1 && trimmed.startsWith('<')) {
    return [trimmed];
  }

  // Split by newlines, commas, semicolons, or whitespace between URLs
  const tokens = trimmed
    .split(/[\r\n,;]+|\s+(?=(?:https?:\/\/|\/\/))/i)
    .map((t) => t.trim())
    .filter(Boolean);

  // Also handle bare space-separated hostnames like "a.example/1 b.example/2"
  if (tokens.length === 1 && !tokens[0].includes('<') && /\s+/.test(tokens[0])) {
    const spaceParts = tokens[0].split(/\s+/).filter(Boolean);
    if (spaceParts.length > 1 && spaceParts.every((p) => /\.[a-z]{2,}/i.test(p))) {
      return Array.from(new Set(spaceParts));
    }
  }

  return Array.from(new Set(tokens));
}

module.exports = {
  decodeHtmlEntities,
  parseAttributes,
  normalizeUrl,
  parseStreamInput,
  splitMultipleInputs,
};
