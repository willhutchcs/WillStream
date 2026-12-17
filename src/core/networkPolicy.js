'use strict';

/**
 * Set or replace an HTTP header case-insensitively on a headers map.
 * @param {Record<string, string | string[]>} headers
 * @param {string} name
 * @param {string} value
 */
function setHeaderCaseInsensitive(headers, name, value) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      delete headers[key];
    }
  }
  headers[name] = value;
}

/**
 * Find a header value case-insensitively.
 * @param {Record<string, string | string[]>} headers
 * @param {string} name
 * @returns {string | string[] | undefined}
 */
function getHeaderCaseInsensitive(headers, name) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      return headers[key];
    }
  }
  return undefined;
}

/**
 * Derive an origin string (scheme://host[:port]) from a URL, or '' if invalid.
 * @param {string} rawUrl
 * @returns {string}
 */
function deriveOrigin(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Normalize a user-provided Referer or Origin header value.
 * Bare hostnames like "example.com" are promoted to "https://example.com/".
 * @param {string} rawValue
 * @param {{ originOnly?: boolean }} [options]
 * @returns {string}
 */
function normalizeHeaderUrl(rawValue, options = {}) {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return '';
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return options.originOnly ? parsed.origin : parsed.toString();
  } catch {
    return trimmed;
  }
}

/**
 * Strip Electron and app-name tokens from Chromium's User-Agent string so
 * strict HLS CDNs and Cloudflare edge servers treat the player as standard Chrome.
 * @param {string} rawUa
 * @returns {string}
 */
function cleanUserAgent(rawUa) {
  return String(rawUa || '')
    .replace(/\s*\bwillstream\/[^\s]+/gi, '')
    .replace(/\s*\bElectron\/[^\s]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Apply custom Referer and Origin headers to outgoing Electron requestHeaders.
 * By default, only applies Referer to the stream document load itself so
 * HLS/XHR sub-requests keep the player's own Origin/Referer and pass CORS.
 * Skips localhost wrapper requests.
 *
 * @param {Record<string, string | string[]>} requestHeaders
 * @param {string} requestUrl
 * @param {{
 *   referer?: string,
 *   origin?: string,
 *   autoOriginFromReferer?: boolean,
 *   applyToSubresources?: boolean,
 *   resourceType?: string,
 *   targetUrl?: string,
 *   referrer?: string,
 * }} policy
 * @returns {Record<string, string | string[]>}
 */
function applyOutgoingHeaders(requestHeaders, requestUrl, policy = {}) {
  const updated = { ...requestHeaders };

  if (requestUrl && requestUrl.startsWith('http://127.0.0.1:')) {
    return updated;
  }

  const customReferer = (policy.referer || '').trim();
  const customOrigin = (policy.origin || '').trim();
  const autoOrigin = policy.autoOriginFromReferer !== false;
  const applyToSubresources = Boolean(policy.applyToSubresources);

  const hasResourceType = typeof policy.resourceType === 'string' && policy.resourceType.length > 0;
  const isTargetSubFrame =
    policy.resourceType === 'subFrame' &&
    ((policy.targetUrl && requestUrl === policy.targetUrl) ||
      String(policy.referrer || '').startsWith('http://127.0.0.1:'));
  const isDocumentLoad = !hasResourceType || policy.resourceType === 'mainFrame' || isTargetSubFrame;

  if (customReferer && (isDocumentLoad || applyToSubresources)) {
    setHeaderCaseInsensitive(updated, 'Referer', customReferer);
  }

  if (customOrigin) {
    setHeaderCaseInsensitive(updated, 'Origin', customOrigin);
  } else if (autoOrigin && customReferer && (!hasResourceType || applyToSubresources)) {
    const existingOrigin = getHeaderCaseInsensitive(updated, 'Origin');
    if (existingOrigin !== undefined) {
      const derived = deriveOrigin(customReferer);
      if (derived) {
        setHeaderCaseInsensitive(updated, 'Origin', derived);
      }
    }
  }

  return updated;
}

/**
 * Strip X-Frame-Options and CSP frame-ancestors directives when iframe wrapper
 * mode needs to embed pages that otherwise forbid framing.
 *
 * @param {Record<string, string[]>} responseHeaders
 * @returns {Record<string, string[]>}
 */
function stripFrameRestrictions(responseHeaders) {
  const updated = { ...responseHeaders };
  for (const key of Object.keys(updated)) {
    const lower = key.toLowerCase();
    if (lower === 'x-frame-options') {
      delete updated[key];
      continue;
    }
    if (lower === 'content-security-policy' && Array.isArray(updated[key])) {
      const cleaned = updated[key]
        .map((csp) =>
          csp
            .split(';')
            .map((part) => part.trim())
            .filter((part) => part && !/^frame-ancestors\b/i.test(part))
            .join('; ')
        )
        .filter(Boolean);
      if (cleaned.length > 0) {
        updated[key] = cleaned;
      } else {
        delete updated[key];
      }
    }
  }
  return updated;
}

module.exports = {
  setHeaderCaseInsensitive,
  getHeaderCaseInsensitive,
  deriveOrigin,
  normalizeHeaderUrl,
  cleanUserAgent,
  applyOutgoingHeaders,
  stripFrameRestrictions,
};
