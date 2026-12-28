'use strict';

/**
 * Built-in curated host blocklist for common ad networks, popunder scripts,
 * and tracking/telemetry hosts frequently embedded inside web stream players.
 */
const DEFAULT_BLOCKED_DOMAINS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'googletagservices.com',
  'googletagmanager.com',
  'google-analytics.com',
  'imasdk.googleapis.com',
  'adnxs.com',
  'adsrvr.org',
  'adform.net',
  'adcolony.com',
  'adsterra.com',
  'adsterratech.com',
  'admaven.com',
  'ad-maven.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'propellerclick.com',
  'acscdn.com',
  'adsco.re',
  'czernik.org',
  'tallytrivial.com',
  'xadsmart.com',
  'livenswhacked.com',
  'scatteramarth.com',
  'mohabatsquints.com',
  'visariomedia.com',
  'zjdzkzkt.com',
  'nqvitcrts.com',
  'd13k7prax1yi04.cloudfront.net',
  'yamaexchange.com',
  'onclickalgo.com',
  'onclkds.com',
  'exoclick.com',
  'exosrv.com',
  'juicyads.com',
  'trafficjunky.net',
  'trafficstars.com',
  'hilltopads.net',
  'pubfuture.com',
  'mgid.com',
  'taboola.com',
  'outbrain.com',
  'criteo.com',
  'criteo.net',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'casalemedia.com',
  'smartadserver.com',
  'sharethrough.com',
  '33across.com',
  'quantserve.com',
  'scorecardresearch.com',
  'hotjar.com',
  'mouseflow.com',
  'clarity.ms',
  'mc.yandex.ru',
  'histats.com',
  'amung.us',
  'whos.amung.us',
  'tsyndicate.com',
  'realsrv.com',
  'adtng.com',
  'pushame.com',
  'richpush.co',
  'notifpush.com',
  'monetag.com',
  'clickadu.com',
  'clickaine.com',
  'galaksion.com',
  'evadav.com',
  'bidvertiser.com',
  'revcontent.com',
  'teads.tv',
  'zedo.com',
  'serving-sys.com',
  'amazon-adsystem.com',
  'fwmrm.net',
  'innovid.com',
  'spotxchange.com',
  'springserve.com',
  'lkqd.net',
  'doubleverify.com',
  'moatads.com',
  'plugrush.com',
  'pushub.net',
  'alwingulla.com',
  'highperformanceformat.com',
  'effectivegatecpm.com',
  'profitabledisplaynetwork.com',
  'reklamstore.com',
  'adskeeper.com',
  'a-ads.com',
  'coinzilla.com',
  'bitmedia.io',
  'kadam.net',
  'ero-advertising.com',
  'bebi.com',
  'adroll.com',
  'chaturbate.com',
  'bongacams.com',
  'stripchat.com',
  'livejasmin.com',
];

const DEFAULT_BLOCKED_PATTERNS = [
  '*popunder*',
  '*popads*',
  '*/vast.xml*',
  '*/vpaid*',
  '*/ima3.js*',
  '*/pagead/*',
  '*/adsid/*',
  '*prebid*.js*',
  '*/adserver/*',
  '*/ad-banner*',
  '*/banners/*',
];

/**
 * Infrastructure, player-runtime, font, and mainstream video CDN domains
 * that should never be auto-blocked by third-party heuristics.
 */
const ESSENTIAL_CDN_DOMAINS = new Set([
  'akamaized.net',
  'akamaihd.net',
  'cloudfront.net',
  'fastly.net',
  'fastlylb.net',
  'b-cdn.net',
  'bunnycdn.com',
  'bunnyinfra.net',
  'cloudflare.com',
  'cdnjs.cloudflare.com',
  'cloudflarestream.com',
  'cdn.jsdelivr.net',
  'jsdelivr.net',
  'unpkg.com',
  'embedme.cfd',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'ajax.googleapis.com',
  'gstatic.com',
  'jwplayer.com',
  'jwpcdn.com',
  'jwpsrv.com',
  'jwplatform.com',
  'mux.com',
  'bitmovin.com',
  'theoplayer.com',
  'vimeo.com',
  'vimeocdn.com',
  'vidyard.com',
  'twitch.tv',
  'ttvnw.net',
  'youtube.com',
  'ytimg.com',
  'googlevideo.com',
  'hcaptcha.com',
  'recaptcha.net',
  'challenges.cloudflare.com',
]);

const MEDIA_URL_RE = /\.(m3u8|mpd|ts|m4s|m4a|m4v|mp4|webm|aac|vtt|key)(\?|$|#)/i;
const MEDIA_PATH_RE = /\/(hls|dash|manifest|playlist|chunklist|master\.json|seg[-_]?\d+)\b/i;

const SUSPECT_HOST_RE = /(^|[.-])(ads?|adserv(er|ice)?|adsystem|adtech|adx|trk|track(er|ing)?|pixel|beacon|telemetry|metrics|analytics?|stats?|collect|pop(up|under|s)?|click(s|er|track)?|redirect|promo|banner|aff(iliate)?|syndicat(e|ion)|retargeting|rtb|prebid|bidder|push(es|er)?|notif(y|ication)?|monetiz(e|ation)|sponsor|fingerprint|miner)([.-0-9]|$)/i;
const SUSPECT_PATH_RE = /\/(adunit|vast|vpaid|prebid|popunder|clickid|imp_id|trackevent|telemetry|analytics|beacon|pageview|impression|banner|sponsor|promo|affiliate|fingerprint|fpjs|devtools-detect)/i;
const SUSPECT_TLD_RE = /\.(xyz|top|click|bid|win|loan|pw|icu|cfd|cyou|monster|buzz|sbs|quest|cam|shop|website|site|online|club|work|life|vip|fun|space|store|live)$/i;

function isMediaRequest(rawUrl, resourceType = '') {
  if (resourceType === 'media') return true;
  if (!rawUrl) return false;
  return MEDIA_URL_RE.test(rawUrl) || MEDIA_PATH_RE.test(rawUrl);
}

function isSameSiteDomain(hostA, hostB) {
  if (!hostA || !hostB) return false;
  const a = hostA.toLowerCase();
  const b = hostB.toLowerCase();
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`) || (() => {
    const partsA = a.split('.');
    const partsB = b.split('.');
    if (partsA.length >= 2 && partsB.length >= 2) {
      const rootA = partsA.slice(-2).join('.');
      const rootB = partsB.slice(-2).join('.');
      return rootA === rootB;
    }
    return false;
  })();
}

/**
 * Classify a loaded third-party domain into a user-friendly category so the UI
 * can explain why a domain is safe, suspicious, or blocked.
 */
function classifyThirdPartyDomain(hostname, types = [], mediaHosts = null) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return { status: 'unknown', label: 'Unknown' };
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const suffix = parts.slice(i).join('.');
    if (ESSENTIAL_CDN_DOMAINS.has(suffix)) {
      return { status: 'safe', label: 'Player/CDN' };
    }
    if (mediaHosts && mediaHosts.has(suffix)) {
      return { status: 'safe', label: 'Media CDN' };
    }
  }
  const typeList = Array.isArray(types) ? types : [];
  if (typeList.includes('media')) {
    return { status: 'safe', label: 'Media CDN' };
  }
  if (SUSPECT_HOST_RE.test(host) || typeList.includes('ping') || typeList.includes('cspReport')) {
    return { status: 'suspect', label: 'Likely Ad/Tracker' };
  }
  if (SUSPECT_TLD_RE.test(host) && (typeList.includes('script') || typeList.includes('subFrame'))) {
    return { status: 'suspect', label: 'Untrusted Script' };
  }
  if (typeList.length > 0 && typeList.every((t) => t === 'font' || t === 'stylesheet')) {
    return { status: 'safe', label: 'Asset/Style' };
  }
  return { status: 'unknown', label: '3rd-Party' };
}

/**
 * Convert a wildcard pattern (with * and ?) into a case-insensitive RegExp.
 * @param {string} pattern
 * @returns {RegExp}
 */
function wildcardToRegex(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const regexStr = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(regexStr, 'i');
}

/**
 * Check if `hostname` equals `domain` or is a subdomain of `domain`.
 * @param {string} hostname
 * @param {string} domain
 * @returns {boolean}
 */
function matchesDomain(hostname, domain) {
  if (!hostname || !domain) return false;
  const h = hostname.toLowerCase();
  const d = domain.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}

/**
 * Parse one rule line into a structured matcher.
 * Supported syntax:
 *  - `# comment` or `! comment` -> ignored
 *  - `@@...` -> allow (exception) rule
 *  - `||example.com^` or `example.com` (bare domain without / or *) -> domain rule
 *  - `*pattern*` or `/regex/` -> URL pattern rule
 * @param {string} rawLine
 * @returns {object | null}
 */
function parseRuleLine(rawLine) {
  const line = (rawLine || '').trim();
  if (!line || line.startsWith('#') || line.startsWith('!')) {
    return null;
  }

  let isAllow = false;
  let body = line;
  if (body.startsWith('@@')) {
    isAllow = true;
    body = body.slice(2).trim();
  }
  if (!body) return null;

  // Adblock-style domain rule: ||domain.com^ (optionally strip trailing ^)
  if (body.startsWith('||')) {
    const cleaned = body.slice(2).replace(/\^.*$/, '').trim().toLowerCase();
    if (cleaned && !cleaned.includes('/') && !cleaned.includes('*')) {
      return { type: 'domain', value: cleaned, isAllow, raw: line };
    }
    body = body.slice(2).replace(/\^/g, '*');
  }

  // Regex literal /pattern/
  if (body.length > 2 && body.startsWith('/') && body.endsWith('/')) {
    try {
      const regex = new RegExp(body.slice(1, -1), 'i');
      return { type: 'regex', regex, isAllow, raw: line };
    } catch {
      return null;
    }
  }

  // Bare domain heuristic (no slashes, no wildcards, contains at least one dot)
  if (
    !body.includes('/') &&
    !body.includes('*') &&
    !body.includes('?') &&
    /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(body)
  ) {
    return { type: 'domain', value: body.toLowerCase(), isAllow, raw: line };
  }

  // Wildcard or substring URL pattern
  const pattern = body.includes('*') || body.includes('?') ? body : `*${body}*`;
  return {
    type: 'regex',
    regex: wildcardToRegex(pattern),
    isAllow,
    raw: line,
  };
}

/**
 * Parse a community filter list (Adblock Plus ||domain^, hosts 0.0.0.0 domain,
 * or plain domain list) into an array of unique lowercase hostnames.
 * @param {string} text
 * @returns {string[]}
 */
function parseFilterListText(text) {
  const domains = [];
  const seen = new Set();
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!') || line.startsWith('[') || line.startsWith('@@')) {
      continue;
    }

    // Strip inline hosts comments
    const hashIdx = line.indexOf('#');
    if (hashIdx >= 0) {
      line = line.slice(0, hashIdx).trim();
    }

    // Hosts format: "0.0.0.0 bad.com" or "127.0.0.1 bad.com"
    const hostsMatch = line.match(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+([a-z0-9.-]+\.[a-z]{2,})$/i);
    if (hostsMatch) {
      const host = hostsMatch[1].toLowerCase();
      if (host !== 'localhost' && !seen.has(host)) {
        seen.add(host);
        domains.push(host);
      }
      continue;
    }

    // Adblock domain syntax: ||bad.com^ (optionally with modifiers like $all)
    if (line.startsWith('||')) {
      const cleaned = line.slice(2).replace(/[\^$].*$/, '').trim().toLowerCase();
      if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleaned) && !seen.has(cleaned)) {
        seen.add(cleaned);
        domains.push(cleaned);
      }
      continue;
    }

    // Plain domain line
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(line)) {
      const host = line.toLowerCase();
      if (!seen.has(host)) {
        seen.add(host);
        domains.push(host);
      }
    }
  }
  return domains;
}

class AdBlocker {
  /**
   * @param {{ useBuiltin?: boolean, useCommunity?: boolean, communityDomains?: string[], customRulesText?: string }} [options]
   */
  constructor(options = {}) {
    this.useBuiltin = options.useBuiltin !== false;
    this.useCommunity = options.useCommunity !== false;
    this.autoBlockThirdParty = Boolean(options.autoBlockThirdParty);
    this.thirdPartyBlockMode = options.thirdPartyBlockMode === 'strict' ? 'strict' : 'balanced';
    this.customRulesText = options.customRulesText || '';
    this.builtinDomains = new Set(DEFAULT_BLOCKED_DOMAINS);
    this.communityDomains = new Set(Array.isArray(options.communityDomains) ? options.communityDomains : []);
    this.mediaHosts = new Set();
    this.builtinRegexes = DEFAULT_BLOCKED_PATTERNS.map((p) => ({
      raw: p,
      regex: wildcardToRegex(p),
    }));
    this.allowRules = [];
    this.blockRules = [];
    this.setCustomRules(this.customRulesText);
  }

  markMediaHost(hostname) {
    const clean = String(hostname || '').trim().toLowerCase();
    if (!clean) return;
    this.mediaHosts.add(clean);
    const parts = clean.split('.');
    if (parts.length >= 2) {
      this.mediaHosts.add(parts.slice(-2).join('.'));
    }
  }

  clearMediaHosts() {
    this.mediaHosts.clear();
  }

  _hasDomainMatch(domainSet, hostname) {
    if (!domainSet || domainSet.size === 0 || !hostname) return '';
    const parts = hostname.split('.');
    for (let i = 0; i < parts.length - 1; i++) {
      const suffix = parts.slice(i).join('.');
      if (domainSet.has(suffix)) return suffix;
    }
    return '';
  }

  /**
   * Update configuration and recompile custom rules.
   * @param {{ useBuiltin?: boolean, useCommunity?: boolean, autoBlockThirdParty?: boolean, thirdPartyBlockMode?: 'balanced' | 'strict', communityDomains?: string[], customRulesText?: string }} options
   */
  configure(options = {}) {
    if (typeof options.useBuiltin === 'boolean') {
      this.useBuiltin = options.useBuiltin;
    }
    if (typeof options.useCommunity === 'boolean') {
      this.useCommunity = options.useCommunity;
    }
    if (typeof options.autoBlockThirdParty === 'boolean') {
      this.autoBlockThirdParty = options.autoBlockThirdParty;
    }
    if (options.thirdPartyBlockMode === 'strict' || options.thirdPartyBlockMode === 'balanced') {
      this.thirdPartyBlockMode = options.thirdPartyBlockMode;
    }
    if (Array.isArray(options.communityDomains)) {
      this.communityDomains = new Set(options.communityDomains);
    }
    if (typeof options.customRulesText === 'string') {
      this.setCustomRules(options.customRulesText);
    }
  }

  /**
   * Parse and store custom user rules.
   * @param {string} rulesText
   */
  setCustomRules(rulesText) {
    this.customRulesText = rulesText || '';
    this.allowRules = [];
    this.blockRules = [];
    for (const line of this.customRulesText.split(/\r?\n/)) {
      const parsed = parseRuleLine(line);
      if (!parsed) continue;
      if (parsed.isAllow) {
        this.allowRules.push(parsed);
      } else {
        this.blockRules.push(parsed);
      }
    }
  }

  /**
   * Evaluate whether a parsed rule matches (url, hostname).
   * @param {object} rule
   * @param {string} url
   * @param {string} hostname
   * @returns {boolean}
   */
  _matchesRule(rule, url, hostname) {
    if (rule.type === 'domain') {
      return matchesDomain(hostname, rule.value);
    }
    if (rule.type === 'regex') {
      return rule.regex.test(url);
    }
    return false;
  }

  /**
   * Determine whether a URL should be blocked.
   * @param {string} rawUrl
   * @param {{ firstPartyHost?: string, resourceType?: string }} [context]
   * @returns {{ blocked: boolean, reason: string }}
   */
  evaluate(rawUrl, context = {}) {
    if (!rawUrl || rawUrl.startsWith('http://127.0.0.1:') || rawUrl.startsWith('devtools://')) {
      return { blocked: false, reason: '' };
    }

    let hostname = '';
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { blocked: false, reason: '' };
      }
      hostname = parsed.hostname.toLowerCase();
    } catch {
      return { blocked: false, reason: '' };
    }

    // 1. User allow/exception rules always take precedence
    for (const rule of this.allowRules) {
      if (this._matchesRule(rule, rawUrl, hostname)) {
        return { blocked: false, reason: `allowed:${rule.raw}` };
      }
    }

    // 2. User custom block rules
    for (const rule of this.blockRules) {
      if (this._matchesRule(rule, rawUrl, hostname)) {
        return { blocked: true, reason: `custom:${rule.raw}` };
      }
    }

    // 3. Built-in & community domain blocklists
    if (this.useBuiltin || (this.useCommunity && this.communityDomains.size > 0)) {
      const parts = hostname.split('.');
      for (let i = 0; i < parts.length - 1; i++) {
        const suffix = parts.slice(i).join('.');
        if (this.useBuiltin && this.builtinDomains.has(suffix)) {
          return { blocked: true, reason: `builtin-domain:${suffix}` };
        }
        if (this.useCommunity && this.communityDomains.has(suffix)) {
          return { blocked: true, reason: `community-domain:${suffix}` };
        }
      }
    }

    if (this.useBuiltin) {
      for (const entry of this.builtinRegexes) {
        if (entry.regex.test(rawUrl)) {
          return { blocked: true, reason: `builtin-pattern:${entry.raw}` };
        }
      }
    }

    // 4. Smart 3rd-party auto-blocking (never breaks first-party, essential CDNs, or media hosts)
    const resourceType = context?.resourceType || '';
    if (isMediaRequest(rawUrl, resourceType)) {
      this.markMediaHost(hostname);
      return { blocked: false, reason: '' };
    }

    if (this.autoBlockThirdParty && context?.firstPartyHost) {
      if (!isSameSiteDomain(hostname, context.firstPartyHost)) {
        if (this._hasDomainMatch(ESSENTIAL_CDN_DOMAINS, hostname) || this._hasDomainMatch(this.mediaHosts, hostname)) {
          return { blocked: false, reason: '' };
        }

        if (resourceType === 'ping' || resourceType === 'cspReport') {
          return { blocked: true, reason: `auto-third-party:telemetry-${resourceType}` };
        }
        if (SUSPECT_HOST_RE.test(hostname)) {
          return { blocked: true, reason: `auto-third-party:suspect-host:${hostname}` };
        }
        if (SUSPECT_PATH_RE.test(rawUrl)) {
          return { blocked: true, reason: `auto-third-party:suspect-path` };
        }
        if (
          SUSPECT_TLD_RE.test(hostname) &&
          (resourceType === 'script' || resourceType === 'subFrame' || resourceType === 'xhr' || resourceType === 'ping')
        ) {
          return { blocked: true, reason: `auto-third-party:untrusted-tld:${hostname}` };
        }
        if (
          this.thirdPartyBlockMode === 'strict' &&
          resourceType !== 'font' &&
          resourceType !== 'stylesheet'
        ) {
          return { blocked: true, reason: `auto-third-party:strict:${hostname}` };
        }
      }
    }

    return { blocked: false, reason: '' };
  }
}

module.exports = {
  DEFAULT_BLOCKED_DOMAINS,
  DEFAULT_BLOCKED_PATTERNS,
  ESSENTIAL_CDN_DOMAINS,
  MEDIA_URL_RE,
  AdBlocker,
  parseRuleLine,
  parseFilterListText,
  matchesDomain,
  wildcardToRegex,
  isMediaRequest,
  isSameSiteDomain,
  classifyThirdPartyDomain,
};
