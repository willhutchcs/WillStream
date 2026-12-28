'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const { Readable } = require('node:stream');

const DEFAULT_SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_SESSIONS = 32;
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

/**
 * Resolve LAN IPv4 addresses for displaying/advertising the home server URL.
 * @param {number} port
 * @returns {string[]}
 */
function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!Array.isArray(entries)) continue;
    for (const info of entries) {
      if (!info || info.family !== 'IPv4' || info.internal) continue;
      if (info.address) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

/**
 * Resolve a possibly-relative URI against `baseUrl` and return null on invalid/non-HTTP(S).
 * @param {string} rawUri
 * @param {string} baseUrl
 * @returns {string | null}
 */
function resolveProxyTarget(rawUri, baseUrl) {
  const trimmed = String(rawUri || '').trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Rewrite an HLS (.m3u8) playlist so that every variant playlist, segment,
 * encryption key (#EXT-X-KEY), init map (#EXT-X-MAP), and alternate media URI
 * routes through the WillStream LAN proxy endpoint.
 *
 * @param {string} playlistText
 * @param {string} playlistUrl
 * @param {(absoluteTargetUrl: string) => string} buildProxyUrl
 * @returns {string}
 */
function rewriteHlsPlaylist(playlistText, playlistUrl, buildProxyUrl) {
  const lines = String(playlistText || '').split(/\r?\n/);
  const out = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      // Rewrite URI="..." attributes inside tags like #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-I-FRAME-STREAM-INF
      const rewrittenTag = line.replace(/URI="([^"]+)"/gi, (match, rawUri) => {
        const resolved = resolveProxyTarget(rawUri, playlistUrl);
        if (!resolved) return match;
        return `URI="${buildProxyUrl(resolved)}"`;
      });
      out.push(rewrittenTag);
      continue;
    }

    // Non-comment line is a media segment or nested variant playlist URI
    const resolved = resolveProxyTarget(trimmed, playlistUrl);
    if (!resolved) {
      out.push(line);
      continue;
    }
    out.push(buildProxyUrl(resolved));
  }

  return out.join('\n');
}

/**
 * Basic DASH (.mpd) rewriting for BaseURL elements so relative segment templates
 * resolve cleanly through the proxy.
 *
 * @param {string} mpdText
 * @param {string} mpdUrl
 * @param {(absoluteTargetUrl: string) => string} buildProxyUrl
 * @returns {string}
 */
function rewriteDashManifest(mpdText, mpdUrl, buildProxyUrl) {
  return String(mpdText || '').replace(
    /<BaseURL>([^<]+)<\/BaseURL>/gi,
    (match, rawUri) => {
      const resolved = resolveProxyTarget(rawUri, mpdUrl);
      if (!resolved) return match;
      return `<BaseURL>${buildProxyUrl(resolved).replace(/&/g, '&amp;')}</BaseURL>`;
    }
  );
}

function isHlsPlaylist(targetUrl, contentType = '', firstChunk = '') {
  const ct = String(contentType || '').toLowerCase();
  if (
    ct.includes('application/vnd.apple.mpegurl') ||
    ct.includes('application/x-mpegurl') ||
    ct.includes('audio/mpegurl')
  ) {
    return true;
  }
  if (/\.m3u8(\?|$|#)/i.test(String(targetUrl || ''))) {
    return true;
  }
  if (firstChunk && firstChunk.trimStart().startsWith('#EXTM3U')) {
    return true;
  }
  return false;
}

function isDashManifest(targetUrl, contentType = '') {
  const ct = String(contentType || '').toLowerCase();
  return ct.includes('application/dash+xml') || /\.mpd(\?|$|#)/i.test(String(targetUrl || ''));
}

function safeOrigin(rawUrl) {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return '';
  }
}

class HlsProxyManager {
  /**
   * @param {{
   *   adBlocker?: { evaluate: (url: string, ctx?: object) => { blocked: boolean } } | null,
   *   fetchImpl?: typeof fetch | null,
   *   ttlMs?: number,
   *   maxSessions?: number,
   * }} [options]
   */
  constructor(options = {}) {
    this.adBlocker = options.adBlocker || null;
    this.fetchImpl = options.fetchImpl || null;
    this.ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : DEFAULT_SESSION_TTL_MS;
    this.maxSessions = Number(options.maxSessions) > 0 ? Number(options.maxSessions) : MAX_SESSIONS;
    this.sessions = new Map();
  }

  setFetchImpl(fetchImpl) {
    this.fetchImpl = fetchImpl || null;
  }

  setAdBlocker(adBlocker) {
    this.adBlocker = adBlocker || null;
  }

  _pruneExpired(now = Date.now()) {
    for (const [id, entry] of this.sessions.entries()) {
      if (now - entry.lastUsedAt > this.ttlMs) {
        this.sessions.delete(id);
      }
    }
    while (this.sessions.size >= this.maxSessions) {
      let oldestId = '';
      let oldestTs = Infinity;
      for (const [id, entry] of this.sessions.entries()) {
        if (entry.lastUsedAt < oldestTs) {
          oldestTs = entry.lastUsedAt;
          oldestId = id;
        }
      }
      if (!oldestId) break;
      this.sessions.delete(oldestId);
    }
  }

  /**
   * Register a stream session so the Android TV client can fetch the manifest
   * and its segments through `/api/tv/proxy?sid=...&url=...` with spoofed headers.
   *
   * @param {{
   *   manifestUrl: string,
   *   referer?: string,
   *   origin?: string,
   *   userAgent?: string,
   *   title?: string,
   *   league?: string,
   *   gameId?: string,
   * }} config
   */
  createSession(config) {
    const manifestUrl = resolveProxyTarget(config?.manifestUrl || '', 'https://localhost/');
    if (!manifestUrl) {
      throw new Error('Invalid stream manifest URL.');
    }

    this._pruneExpired();

    const id = crypto.randomBytes(12).toString('hex');
    const referer = String(config?.referer || '').trim();
    const origin = String(config?.origin || '').trim() || safeOrigin(referer);
    const entry = {
      id,
      manifestUrl,
      referer,
      origin,
      userAgent: String(config?.userAgent || '').trim() || DEFAULT_USER_AGENT,
      title: String(config?.title || '').trim(),
      league: String(config?.league || '').trim(),
      gameId: String(config?.gameId || '').trim(),
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
      allowedHosts: new Set(),
      manifestRefererHosts: new Set(),
      hostHeaderModes: new Map(),
      bytesProxied: 0,
      requestCount: 0,
      lastRequests: [],
    };

    try {
      entry.allowedHosts.add(new URL(manifestUrl).hostname.toLowerCase());
    } catch {
      // Ignore invalid host
    }

    this.sessions.set(id, entry);
    return entry;
  }

  getSession(id) {
    const entry = this.sessions.get(String(id || ''));
    if (!entry) return null;
    if (Date.now() - entry.lastUsedAt > this.ttlMs) {
      this.sessions.delete(entry.id);
      return null;
    }
    entry.lastUsedAt = Date.now();
    return entry;
  }

  deleteSession(id) {
    return this.sessions.delete(String(id || ''));
  }

  getActiveCount() {
    this._pruneExpired();
    return this.sessions.size;
  }

  /**
   * Build a relative proxy URL pointing back to `/api/tv/proxy`.
   * @param {string} sid
   * @param {string} targetUrl
   * @param {string} [authToken]
   * @returns {string}
   */
  buildProxyPath(sid, targetUrl, authToken = '') {
    const params = new URLSearchParams({
      sid,
      url: targetUrl,
    });
    if (authToken) {
      params.set('token', authToken);
    }
    return `/api/tv/proxy?${params.toString()}`;
  }

  /**
   * Handle an incoming HTTP request to `/api/tv/proxy`.
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   * @param {{ sid: string, url: string, authToken?: string }} params
   */
  async handleProxyRequest(req, res, params) {
    const session = this.getSession(params.sid);
    if (!session) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Stream proxy session expired or not found.' }));
      return;
    }

    const rawTarget = params.url || session.manifestUrl;
    const targetUrl = resolveProxyTarget(rawTarget, session.manifestUrl);
    if (!targetUrl) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid proxy target URL.' }));
      return;
    }

    let firstPartyHost = '';
    try {
      firstPartyHost = new URL(session.referer || session.manifestUrl).hostname.toLowerCase();
    } catch {
      firstPartyHost = '';
    }

    if (
      this.adBlocker &&
      targetUrl !== session.manifestUrl &&
      this.adBlocker.evaluate(targetUrl, { firstPartyHost, resourceType: 'media' }).blocked
    ) {
      session.lastRequests.push({ kind: 'blocked', status: 403 });
      session.lastRequests = session.lastRequests.slice(-20);
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Blocked ad/tracker URL.' }));
      return;
    }

    const outHeaders = {
      'User-Agent': session.userAgent || DEFAULT_USER_AGENT,
      Accept: '*/*',
    };
    if (session.referer) {
      outHeaders.Referer = session.referer;
    }
    if (session.origin) {
      outHeaders.Origin = session.origin;
    }
    if (req.headers.range) {
      outHeaders.Range = String(req.headers.range);
    }

    session.requestCount += 1;

    const controller = new AbortController();
    const abortOnClose = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };
    // IncomingMessage 'close' fires once the request body is consumed, even
    // while the response is still streaming. Watch the response instead.
    res.on('close', abortOnClose);

    try {
      const fetchFn = this.fetchImpl || globalThis.fetch;
      if (typeof fetchFn === 'function') {
        await this._proxyWithFetch(fetchFn, targetUrl, outHeaders, req, res, session, params.authToken || '', controller.signal);
      } else {
        await this._proxyWithNodeHttp(targetUrl, outHeaders, req, res, session, params.authToken || '');
      }
    } catch (err) {
      session.lastRequests.push({
        kind: 'error',
        status: 0,
        error: String(err?.message || err).slice(0, 160),
        aborted: controller.signal.aborted,
      });
      session.lastRequests = session.lastRequests.slice(-20);
      if (controller.signal.aborted || res.destroyed) return;
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: `Upstream proxy error: ${err.message || String(err)}` }));
      } else {
        res.destroy();
      }
    } finally {
      res.removeListener('close', abortOnClose);
    }
  }

  _buildFetchHeaders(req, session, candidate) {
    const outHeaders = {
      'User-Agent': session.userAgent || DEFAULT_USER_AGENT,
      Accept: '*/*',
    };
    if (candidate.referer) {
      outHeaders.Referer = candidate.referer;
    }
    if (candidate.origin) {
      outHeaders.Origin = candidate.origin;
    }
    if (req?.headers?.range) {
      outHeaders.Range = String(req.headers.range);
    }
    return outHeaders;
  }

  _fetchHeaderCandidates(session, targetUrl) {
    const host = new URL(targetUrl).hostname.toLowerCase();
    const pageOrigin = safeOrigin(session.referer);
    const manifestOrigin = safeOrigin(session.manifestUrl);
    const targetOrigin = safeOrigin(targetUrl);
    const list = [
      { key: 'page', referer: session.referer || '', origin: session.origin || '' },
      { key: 'manifest', referer: session.manifestUrl, origin: '' },
      { key: 'page-origin', referer: pageOrigin, origin: '' },
      { key: 'manifest-origin', referer: manifestOrigin, origin: '' },
      { key: 'target-origin', referer: targetOrigin, origin: '' },
      { key: 'none', referer: '', origin: '' },
    ];
    const cachedKey = session.hostHeaderModes.get(host);
    const ordered = cachedKey
      ? [...list.filter((c) => c.key === cachedKey), ...list.filter((c) => c.key !== cachedKey)]
      : list;
    const seen = new Set();
    const candidates = [];
    for (const candidate of ordered) {
      const signature = `${candidate.referer}|${candidate.origin}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      candidates.push(candidate);
    }
    return { host, candidates };
  }

  async _fetchUpstreamWithRefererFallback(fetchFn, targetUrl, req, session, signal) {
    const { host, candidates } = this._fetchHeaderCandidates(session, targetUrl);
    const request = (candidate) => fetchFn(targetUrl, {
      method: 'GET',
      headers: this._buildFetchHeaders(req, session, candidate),
      redirect: 'follow',
      signal,
    });
    let lastResponse = null;
    let lastError = null;
    for (const candidate of candidates) {
      let upstream;
      try {
        upstream = await request(candidate);
      } catch (err) {
        lastError = err;
        // Chromium's fetch rejects programmatic Referer headers that contain a
        // path with ERR_BLOCKED_BY_CLIENT. Try the next referer variant.
        if (/ERR_BLOCKED_BY_CLIENT/i.test(String(err?.message || err))) continue;
        throw err;
      }
      if (upstream.ok || upstream.status === 206 || (upstream.status !== 401 && upstream.status !== 403)) {
        session.hostHeaderModes.set(host, candidate.key);
        return upstream;
      }
      if (lastResponse) {
        try {
          await lastResponse.body?.cancel?.();
        } catch {
          // Ignore discarded response cleanup errors
        }
      }
      lastResponse = upstream;
    }
    if (lastResponse) return lastResponse;
    throw lastError || new Error('Upstream request failed.');
  }

  async _proxyWithFetch(fetchFn, targetUrl, outHeaders, req, res, session, authToken, signal) {
    const upstream = await this._fetchUpstreamWithRefererFallback(fetchFn, targetUrl, req, session, signal);

    const finalUrl = upstream.url || targetUrl;
    const contentType = upstream.headers.get('content-type') || '';
    const status = upstream.status || 502;
    session.lastRequests.push({
      kind: isHlsPlaylist(finalUrl, contentType) ? 'playlist' : 'segment',
      status,
      contentType: contentType.slice(0, 60),
      host: new URL(finalUrl).hostname,
      path: new URL(finalUrl).pathname.slice(-120),
      hasQuery: Boolean(new URL(finalUrl).search),
      queryKeys: [...new URL(finalUrl).searchParams.keys()].slice(0, 12),
      nested: (() => { try {
        const u = new URL(new URL(finalUrl).searchParams.get('url'));
        return { host: u.hostname, path: u.pathname.slice(-100), keys: [...u.searchParams.keys()] };
      } catch { return null; } })(),
    });
    session.lastRequests = session.lastRequests.slice(-20);

    if (!upstream.ok && status !== 206) {
      const errBody = await upstream.text().catch(() => '');
      res.writeHead(status, {
        'Content-Type': contentType || 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(errBody.slice(0, 1024));
      return;
    }

    const buildUrl = (abs) => this.buildProxyPath(session.id, abs, authToken);

    if (isHlsPlaylist(finalUrl, contentType)) {
      const text = await upstream.text();
      if (isHlsPlaylist(finalUrl, contentType, text)) {
        const rewritten = rewriteHlsPlaylist(text, finalUrl, buildUrl);
        const buf = Buffer.from(rewritten, 'utf8');
        session.bytesProxied += buf.length;
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
        });
        res.end(buf);
        return;
      }
      const rawBuf = Buffer.from(text, 'utf8');
      session.bytesProxied += rawBuf.length;
      res.writeHead(status, {
        'Content-Type': contentType || 'text/plain; charset=utf-8',
        'Content-Length': String(rawBuf.length),
        'Cache-Control': 'no-store',
      });
      res.end(rawBuf);
      return;
    }

    if (isDashManifest(finalUrl, contentType)) {
      const text = await upstream.text();
      const rewritten = rewriteDashManifest(text, finalUrl, buildUrl);
      const buf = Buffer.from(rewritten, 'utf8');
      session.bytesProxied += buf.length;
      res.writeHead(200, {
        'Content-Type': 'application/dash+xml; charset=utf-8',
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-store',
      });
      res.end(buf);
      return;
    }

    // Stream binary media segments directly
    const respHeaders = {
      'Content-Type': contentType || 'video/MP2T',
      'Cache-Control': 'public, max-age=10',
    };
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) respHeaders[h] = v;
    }

    res.writeHead(status, respHeaders);
    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = typeof upstream.body.pipe === 'function'
      ? upstream.body
      : Readable.fromWeb(upstream.body);

    nodeStream.on('data', (chunk) => {
      session.bytesProxied += chunk.length;
    });
    nodeStream.on('error', () => {
      if (!res.destroyed) res.destroy();
    });
    nodeStream.pipe(res);
  }

  _proxyWithNodeHttp(targetUrl, outHeaders, _req, res, session, authToken) {
    return new Promise((resolve, reject) => {
      const parsed = new URL(targetUrl);
      const client = parsed.protocol === 'https:' ? https : http;
      const proxyReq = client.request(
        parsed,
        { method: 'GET', headers: outHeaders },
        (upstream) => {
          const contentType = upstream.headers['content-type'] || '';
          const status = upstream.statusCode || 502;

          if (isHlsPlaylist(targetUrl, contentType) || isDashManifest(targetUrl, contentType)) {
            const chunks = [];
            upstream.on('data', (c) => chunks.push(c));
            upstream.on('end', () => {
              const text = Buffer.concat(chunks).toString('utf8');
              const buildUrl = (abs) => this.buildProxyPath(session.id, abs, authToken);
              const body = isDashManifest(targetUrl, contentType)
                ? rewriteDashManifest(text, targetUrl, buildUrl)
                : rewriteHlsPlaylist(text, targetUrl, buildUrl);
              const buf = Buffer.from(body, 'utf8');
              session.bytesProxied += buf.length;
              res.writeHead(status === 200 ? 200 : status, {
                'Content-Type': isDashManifest(targetUrl, contentType)
                  ? 'application/dash+xml; charset=utf-8'
                  : 'application/vnd.apple.mpegurl; charset=utf-8',
                'Content-Length': String(buf.length),
                'Cache-Control': 'no-store',
              });
              res.end(buf);
              resolve();
            });
            upstream.on('error', reject);
            return;
          }

          const respHeaders = {
            'Content-Type': contentType || 'video/MP2T',
            'Cache-Control': 'public, max-age=10',
          };
          for (const h of ['content-length', 'content-range', 'accept-ranges']) {
            if (upstream.headers[h]) respHeaders[h] = upstream.headers[h];
          }
          res.writeHead(status, respHeaders);
          upstream.on('data', (c) => {
            session.bytesProxied += c.length;
          });
          upstream.pipe(res);
          upstream.on('end', resolve);
          upstream.on('error', reject);
        }
      );
      proxyReq.on('error', reject);
      proxyReq.end();
    });
  }
}

module.exports = {
  HlsProxyManager,
  getLanUrls,
  resolveProxyTarget,
  rewriteHlsPlaylist,
  rewriteDashManifest,
  isHlsPlaylist,
  isDashManifest,
};
