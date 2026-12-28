'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createSignedTokenSigner } = require('../core/signedTokens');
const { RateLimiter } = require('../core/rateLimiter');

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB (allows JPEG frames for Willblock classify)
const SSE_HEARTBEAT_MS = 20_000;
const DEFAULT_CORS_ORIGINS = ['http://localhost:*', 'http://127.0.0.1:*', 'http://[::1]:*'];
const MEDIA_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
const EVENTS_TOKEN_TTL_MS = 60 * 60 * 1000;

const STATIC_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

function safeTokenEquals(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function wildcardPatternToRegExp(pattern) {
  const escaped = String(pattern)
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function normalizeCorsOrigins(value) {
  if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(/[\r\n,]+/).map((v) => v.trim()).filter(Boolean);
  return null;
}

function isOriginAllowed(req, origin, allowedOrigins) {
  if (!origin) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const hostHeader = String(req.headers.host || '').trim().toLowerCase();
  if (hostHeader && parsed.host.toLowerCase() === hostHeader) return true;
  const patterns = normalizeCorsOrigins(allowedOrigins) || DEFAULT_CORS_ORIGINS;
  for (const pattern of patterns) {
    if (pattern === '*') return true;
    if (pattern === origin) return true;
    if (pattern.includes('*') && wildcardPatternToRegExp(pattern).test(origin)) return true;
  }
  return false;
}

/**
 * Apply CORS and Chromium Private Network Access headers. Only allowed origins
 * (same-origin, localhost defaults, or explicit allowlist) receive CORS headers.
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {{corsOrigins?: string[]|string}} [options]
 */
function setCorsHeaders(req, res, options = {}) {
  const origin = req.headers.origin;
  if (!origin || !isOriginAllowed(req, origin, options.corsOrigins)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  return true;
}

function sendJson(res, statusCode, data) {
  if (res.headersSent) return;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readRawBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Request body too large.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      resolve(chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks));
    });

    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readRawBody(req);
  if (buf.length === 0) return {};
  try {
    const text = buf.toString('utf8').trim();
    return text ? JSON.parse(text) : {};
  } catch {
    const err = new Error('Invalid JSON request body.');
    err.statusCode = 400;
    throw err;
  }
}

class LocalApiServer {
  /**
   * @param {{
   *   host?: string,
   *   port?: number,
   *   token?: string,
   *   handlers: Record<string, Function>,
   *   webAppDir?: string,
   *   staticFiles?: Record<string, string>,
   *   corsOrigins?: string[]|string,
   *   rateLimit?: {windowMs?: number, max?: number},
   *   authRateLimit?: {windowMs?: number, max?: number},
   *   pairRateLimit?: {windowMs?: number, max?: number},
   *   verifyAuthToken?: (token: string, ctx: {req: http.IncomingMessage, url: URL, pathname: string}) => any,
   *   pairingRequired?: boolean | (() => boolean),
   *   signingSecret?: string|Buffer,
   *   appName?: string,
   * }} options
   */
  constructor(options) {
    this.host = String(options.host || '127.0.0.1').trim() || '127.0.0.1';
    this.requestedPort = Number.isInteger(options.port) ? options.port : 17845;
    this.token = (options.token || '').trim();
    this.handlers = options.handlers || {};
    this.staticDir = options.webAppDir ? path.resolve(options.webAppDir) : '';
    this.staticFiles = new Map();
    for (const [route, filePath] of Object.entries(options.staticFiles || {})) {
      if (!route.startsWith('/') || !filePath) continue;
      this.staticFiles.set(route, path.resolve(filePath));
    }
    this.corsOrigins = options.corsOrigins ?? null;
    this.verifyAuthToken = typeof options.verifyAuthToken === 'function' ? options.verifyAuthToken : null;
    this.isPairingRequired = typeof options.pairingRequired === 'function'
      ? options.pairingRequired
      : () => Boolean(options.pairingRequired);
    this.appName = String(options.appName || 'willstream');
    this.signer = createSignedTokenSigner(options.signingSecret);
    this.rateLimiter = new RateLimiter({ windowMs: 60_000, max: 600, ...(options.rateLimit || {}) });
    this.authRateLimiter = new RateLimiter({ windowMs: 60_000, max: 30, ...(options.authRateLimit || {}) });
    this.pairRateLimiter = new RateLimiter({ windowMs: 5 * 60_000, max: 12, ...(options.pairRateLimit || {}) });
    this.server = null;
    this.port = 0;
    this.sseClients = new Set();
    this._heartbeatTimer = null;
  }

  setToken(token) {
    this.token = (token || '').trim();
  }

  mintScopedToken(scope, ttlMs = MEDIA_TOKEN_TTL_MS, now = Date.now()) {
    return this.signer.sign(scope, ttlMs, now);
  }

  getStreamTickets() {
    const now = Date.now();
    return {
      mediaToken: this.signer.sign('media', MEDIA_TOKEN_TTL_MS, now),
      eventsToken: this.signer.sign('events', EVENTS_TOKEN_TTL_MS, now),
      mediaExpiresAt: now + MEDIA_TOKEN_TTL_MS,
      eventsExpiresAt: now + EVENTS_TOKEN_TTL_MS,
    };
  }

  _mediaAuthToken() {
    const authRequired = Boolean(this.token) || Boolean(this.verifyAuthToken && this.isPairingRequired());
    return authRequired ? this.mintScopedToken('media', MEDIA_TOKEN_TTL_MS) : '';
  }

  _needsAuth() {
    return Boolean(this.token) || Boolean(this.verifyAuthToken && this.isPairingRequired());
  }

  _extractAuthToken(req, url) {
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ')) {
      return auth.slice('Bearer '.length).trim();
    }
    return String(url?.searchParams?.get('token') || '').trim();
  }

  _isSignedTokenAllowed(token, pathname) {
    if (!token) return null;
    if (pathname === '/api/tv/proxy' || pathname.startsWith('/api/tv/assets/')) {
      return this.signer.verify(token, 'media');
    }
    if (pathname === '/api/tv/events') {
      return this.signer.verify(token, 'events');
    }
    return null;
  }

  _isAuthorized(req, url, pathname) {
    const token = this._extractAuthToken(req, url);
    if (token) {
      if (this.token && safeTokenEquals(token, this.token)) {
        req.willstreamAuth = { kind: 'master' };
        return true;
      }
      if (this.verifyAuthToken) {
        try {
          const device = this.verifyAuthToken(token, { req, url, pathname });
          if (device) {
            req.willstreamAuth = { kind: 'device', device };
            return true;
          }
        } catch {
          // Treat verifier failures as unauthenticated.
        }
      }
      const signed = this._isSignedTokenAllowed(token, pathname);
      if (signed) {
        req.willstreamAuth = { kind: 'signed', scope: signed.scope };
        return true;
      }
    }
    return !this._needsAuth();
  }

  _clientKey(req) {
    return String(req.socket?.remoteAddress || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  }

  _serveStaticFile(req, res, filePath, cacheControl = 'no-cache') {
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return false;
    }
    if (!stat.isFile()) return false;
    const ext = path.extname(filePath).toLowerCase();
    const contentType = STATIC_MIME_TYPES[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': contentType,
      'Content-Length': String(stat.size),
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    try {
      const body = fs.readFileSync(filePath);
      res.end(body);
    } catch {
      res.end();
    }
    return true;
  }

  _tryServeStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (this.staticFiles.has(pathname)) {
      return this._serveStaticFile(req, res, this.staticFiles.get(pathname), 'public, max-age=86400');
    }
    if (!this.staticDir) return false;
    let relative = '';
    if (pathname === '/' || pathname === '/index.html') {
      relative = 'index.html';
    } else if (pathname.startsWith('/web/')) {
      try {
        relative = decodeURIComponent(pathname.slice('/web/'.length));
      } catch {
        return false;
      }
    } else {
      return false;
    }
    if (!relative || relative.includes('\0')) return false;
    const base = path.resolve(this.staticDir);
    const fullPath = path.resolve(base, relative);
    if (fullPath === base || !fullPath.startsWith(base + path.sep)) return false;
    return this._serveStaticFile(req, res, fullPath, 'no-cache');
  }

  /**
   * Broadcast a Server-Sent Event to all connected TV/Web clients.
   * @param {string} eventName
   * @param {any} payload
   */
  broadcastEvent(eventName, payload) {
    if (this.sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.sseClients) {
      try {
        if (!res.destroyed && !res.writableEnded) {
          res.write(frame);
        } else {
          this.sseClients.delete(res);
        }
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  _handleSseConnect(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    this.sseClients.add(res);

    const cleanup = () => {
      this.sseClients.delete(res);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  _buildBaseUrl(req) {
    const hostHeader = String(req.headers.host || '').trim();
    if (hostHeader) {
      return `http://${hostHeader}`;
    }
    const displayHost = this.host === '0.0.0.0' ? '127.0.0.1' : this.host;
    return `http://${displayHost}:${this.port || this.requestedPort}`;
  }

  async _handleRequest(req, res) {
    setCorsHeaders(req, res, { corsOrigins: this.corsOrigins });

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${this.port || this.requestedPort}`);
    const pathname = url.pathname;

    if (this._tryServeStatic(req, res, pathname)) {
      return;
    }

    const clientKey = this._clientKey(req);

    try {
      // Public auth metadata / pairing endpoints (never expose secrets here).
      if (req.method === 'GET' && pathname === '/api/auth/options') {
        const rate = this.rateLimiter.check(clientKey);
        if (!rate.allowed) {
          res.setHeader('Retry-After', String(rate.retryAfterSec));
          sendJson(res, 429, { ok: false, error: 'Too many requests.' });
          return;
        }
        const extra = this.handlers.authOptions ? await this.handlers.authOptions() : {};
        sendJson(res, 200, {
          ok: true,
          app: this.appName,
          pairingRequired: Boolean(this.verifyAuthToken && this.isPairingRequired()),
          tokenRequired: Boolean(this.token),
          ...extra,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/pair') {
        const rate = this.pairRateLimiter.check(clientKey);
        if (!rate.allowed) {
          res.setHeader('Retry-After', String(rate.retryAfterSec));
          sendJson(res, 429, { ok: false, error: 'Too many pairing attempts. Try again later.' });
          return;
        }
        if (typeof this.handlers.pairDevice !== 'function') {
          sendJson(res, 404, { ok: false, error: 'Device pairing is not enabled.' });
          return;
        }
        const body = await readJsonBody(req);
        const result = await this.handlers.pairDevice({
          code: body.code,
          deviceName: body.deviceName,
          userAgent: req.headers['user-agent'] || '',
          ip: clientKey,
        });
        sendJson(res, result && result.ok === false ? 400 : 200, result);
        return;
      }

      const apiRate = this.rateLimiter.check(clientKey);
      if (!apiRate.allowed) {
        res.setHeader('Retry-After', String(apiRate.retryAfterSec));
        sendJson(res, 429, { ok: false, error: 'Too many requests.' });
        return;
      }

      if (!this._isAuthorized(req, url, pathname)) {
        const authRate = this.authRateLimiter.check(`auth:${clientKey}`);
        if (!authRate.allowed) {
          res.setHeader('Retry-After', String(authRate.retryAfterSec));
          sendJson(res, 429, { ok: false, error: 'Too many authentication failures.' });
          return;
        }
        sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Bearer token.' });
        return;
      }

      // --- Existing Desktop Local API Routes ---
      if (req.method === 'GET' && pathname === '/api/health') {
        const status = this.handlers.getStatus ? await this.handlers.getStatus() : {};
        sendJson(res, 200, {
          ok: true,
          app: 'willstream',
          port: this.port,
          host: this.host,
          ...status,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/status') {
        const status = await this.handlers.getStatus();
        sendJson(res, 200, { ok: true, ...status });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/find') {
        const body = await readJsonBody(req);
        const result = await this.handlers.findByKeywords(body);
        sendJson(res, result && result.ok === false ? 400 : 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/watch') {
        const body = await readJsonBody(req);
        const result = await this.handlers.watchStream(body);
        sendJson(res, result && result.ok === false ? 400 : 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/stop') {
        const stream = await this.handlers.stopStream();
        sendJson(res, 200, { ok: true, stream });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/window') {
        const body = await readJsonBody(req);
        const windowState = await this.handlers.updateWindow(body);
        sendJson(res, 200, { ok: true, windowState });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/sources') {
        const sources = await this.handlers.listSources();
        sendJson(res, 200, { ok: true, sources });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/sources') {
        const body = await readJsonBody(req);
        const result = await this.handlers.saveSource(body);
        sendJson(res, result && result.ok === false ? 400 : 200, result);
        return;
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/sources/')) {
        const id = decodeURIComponent(pathname.slice('/api/sources/'.length));
        const result = await this.handlers.deleteSource(id);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      // --- Android TV / Web App Client-Server Routes (/api/tv/*) ---
      if (req.method === 'GET' && pathname === '/api/tv/health') {
        const info = this.handlers.tvHealth
          ? await this.handlers.tvHealth({ baseUrl: this._buildBaseUrl(req) })
          : {};
        sendJson(res, 200, {
          ok: true,
          app: 'willstream-tv-server',
          host: this.host,
          port: this.port,
          authRequired: this._needsAuth(),
          sseClients: this.sseClients.size,
          ...info,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/events') {
        this._handleSseConnect(req, res);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/stream-tickets') {
        sendJson(res, 200, { ok: true, ...this.getStreamTickets() });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/scoreboard' && this.handlers.tvScoreboard) {
        const league = url.searchParams.get('league') || 'nba';
        const date = url.searchParams.get('date') || '';
        const forceRefresh = url.searchParams.get('refresh') === '1';
        const data = await this.handlers.tvScoreboard({ league, date, forceRefresh });
        sendJson(res, data && data.ok === false ? 502 : 200, data);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/clutch' && this.handlers.tvClutch) {
        const data = await this.handlers.tvClutch();
        sendJson(res, 200, { ok: true, ...data });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tv/resolve' && this.handlers.tvResolve) {
        const body = await readJsonBody(req);
        const result = await this.handlers.tvResolve(body, {
          baseUrl: this._buildBaseUrl(req),
          authToken: this.token,
          proxyToken: this._mediaAuthToken(),
        });
        sendJson(res, result && result.ok === false ? 404 : 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tv/diagnostics' && this.handlers.tvReportDiagnostic) {
        const body = await readJsonBody(req);
        const result = await this.handlers.tvReportDiagnostic({ report: body.report || body });
        sendJson(res, result && result.ok === false ? 400 : 200, result || { ok: true });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tv/sessions' && this.handlers.tvCreateSession) {
        const body = await readJsonBody(req);
        const result = await this.handlers.tvCreateSession(body, {
          baseUrl: this._buildBaseUrl(req),
          authToken: this.token,
          proxyToken: this._mediaAuthToken(),
        });
        sendJson(res, result && result.ok === false ? 400 : 200, result);
        return;
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/tv/sessions/') && this.handlers.tvDeleteSession) {
        const sid = decodeURIComponent(pathname.slice('/api/tv/sessions/'.length));
        const deleted = await this.handlers.tvDeleteSession(sid);
        sendJson(res, 200, { ok: true, deleted: Boolean(deleted) });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/proxy' && this.handlers.tvProxy) {
        const requestToken = this._extractAuthToken(req, url);
        const signed = requestToken ? this.signer.verify(requestToken, 'media') : null;
        await this.handlers.tvProxy(req, res, {
          sid: url.searchParams.get('sid') || '',
          url: url.searchParams.get('url') || '',
          authToken: signed ? requestToken : (this._mediaAuthToken() || this.token),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tv/willblock/classify' && this.handlers.tvWillblockClassify) {
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        let imageBuffer = Buffer.alloc(0);
        let format = 'image/jpeg';
        if (contentType.includes('application/json')) {
          const body = await readJsonBody(req);
          const b64 = String(body.imageBase64 || '').replace(/^data:[^;]+;base64,/, '');
          imageBuffer = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
          format = String(body.format || 'image/jpeg');
        } else {
          imageBuffer = await readRawBody(req);
          format = contentType || 'image/jpeg';
        }
        const thresholdRaw = url.searchParams.get('threshold');
        const threshold = thresholdRaw ? Number.parseFloat(thresholdRaw) : undefined;
        const result = await this.handlers.tvWillblockClassify({
          imageBuffer,
          format,
          threshold: Number.isFinite(threshold) ? threshold : undefined,
        });
        sendJson(res, result && result.ok === false ? 400 : 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tv/willblock/mistake' && this.handlers.tvWillblockMistake) {
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        let payload = {};
        if (contentType.includes('application/json')) {
          const body = await readJsonBody(req);
          const b64 = String(body.imageBase64 || '').replace(/^data:[^;]+;base64,/, '');
          payload = {
            imageBuffer: b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0),
            predictedLabel: String(body.predictedLabel || 'game'),
            slotLabel: String(body.slotLabel || 'android-tv'),
          };
        } else {
          payload = {
            imageBuffer: await readRawBody(req),
            predictedLabel: url.searchParams.get('predictedLabel') || 'game',
            slotLabel: url.searchParams.get('slotLabel') || 'android-tv',
          };
        }
        const result = await this.handlers.tvWillblockMistake(payload);
        sendJson(res, result && result.ok === false ? 400 : 200, result);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/assets/loading-icons' && this.handlers.tvListLoadingIcons) {
        const icons = await this.handlers.tvListLoadingIcons({
          baseUrl: this._buildBaseUrl(req),
          authToken: this._mediaAuthToken() || this.token,
        });
        sendJson(res, 200, { ok: true, icons });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/tv/assets/loading-icon/') && this.handlers.tvServeLoadingIcon) {
        const name = decodeURIComponent(pathname.slice('/api/tv/assets/loading-icon/'.length));
        await this.handlers.tvServeLoadingIcon(req, res, name);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/assets/overlay' && this.handlers.tvServeOverlay) {
        await this.handlers.tvServeOverlay(req, res);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/assets/music' && this.handlers.tvServeMusic) {
        await this.handlers.tvServeMusic(req, res);
        return;
      }

      sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${req.method} ${pathname}` });
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(res, code, { ok: false, error: err.message || String(err) });
    }
  }

  start(port = this.requestedPort, host = this.host) {
    if (this.server) {
      return Promise.resolve(this.port);
    }

    this.host = String(host || this.host || '127.0.0.1').trim() || '127.0.0.1';

    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this._handleRequest(req, res);
      });
      server.once('error', reject);
      server.listen(port, this.host, () => {
        server.removeListener('error', reject);
        const addr = server.address();
        this.server = server;
        this.port = typeof addr === 'object' && addr ? addr.port : port;
        this.requestedPort = this.port;
        this._heartbeatTimer = setInterval(() => {
          this.broadcastEvent('heartbeat', { ts: Date.now() });
        }, SSE_HEARTBEAT_MS);
        this._heartbeatTimer.unref?.();
        resolve(this.port);
      });
    });
  }

  stop() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    for (const res of this.sseClients) {
      try {
        res.end();
      } catch {
        // Ignore close errors
      }
    }
    this.sseClients.clear();

    if (!this.server) return Promise.resolve();
    const srv = this.server;
    this.server = null;
    this.port = 0;
    return new Promise((resolve) => {
      srv.close(() => resolve());
    });
  }
}

module.exports = {
  LocalApiServer,
  setCorsHeaders,
  isOriginAllowed,
  STATIC_MIME_TYPES,
  DEFAULT_CORS_ORIGINS,
};
