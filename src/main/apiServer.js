'use strict';

const http = require('node:http');

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB (allows JPEG frames for Willblock classify)
const SSE_HEARTBEAT_MS = 20_000;

/**
 * Apply CORS and Chromium Private Network Access headers so browser/frontend
 * JS UIs on localhost or LAN can call WillStream's API directly via fetch().
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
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
   * }} options
   */
  constructor(options) {
    this.host = String(options.host || '127.0.0.1').trim() || '127.0.0.1';
    this.requestedPort = Number.isInteger(options.port) ? options.port : 17845;
    this.token = (options.token || '').trim();
    this.handlers = options.handlers || {};
    this.server = null;
    this.port = 0;
    this.sseClients = new Set();
    this._heartbeatTimer = null;
  }

  setToken(token) {
    this.token = (token || '').trim();
  }

  _extractAuthToken(req, url) {
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ')) {
      return auth.slice('Bearer '.length).trim();
    }
    return String(url?.searchParams?.get('token') || '').trim();
  }

  _isAuthorized(req, url) {
    if (!this.token) return true;
    return this._extractAuthToken(req, url) === this.token;
  }

  /**
   * Broadcast a Server-Sent Event to all connected Android TV clients.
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
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${this.port || this.requestedPort}`);
    const pathname = url.pathname;

    if (!this._isAuthorized(req, url)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Bearer token.' });
      return;
    }

    try {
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

      // --- Android TV Client-Server Routes (/api/tv/*) ---
      if (req.method === 'GET' && pathname === '/api/tv/health') {
        const info = this.handlers.tvHealth
          ? await this.handlers.tvHealth({ baseUrl: this._buildBaseUrl(req) })
          : {};
        sendJson(res, 200, {
          ok: true,
          app: 'willstream-tv-server',
          host: this.host,
          port: this.port,
          authRequired: Boolean(this.token),
          sseClients: this.sseClients.size,
          ...info,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tv/events') {
        this._handleSseConnect(req, res);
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
        });
        sendJson(res, result && result.ok === false ? 404 : 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tv/sessions' && this.handlers.tvCreateSession) {
        const body = await readJsonBody(req);
        const result = await this.handlers.tvCreateSession(body, {
          baseUrl: this._buildBaseUrl(req),
          authToken: this.token,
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
        await this.handlers.tvProxy(req, res, {
          sid: url.searchParams.get('sid') || '',
          url: url.searchParams.get('url') || '',
          authToken: this.token,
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
          authToken: this.token,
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
};
