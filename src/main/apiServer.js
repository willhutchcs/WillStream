'use strict';

const http = require('node:http');

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Apply CORS and Chromium Private Network Access headers so browser/frontend
 * JS UIs on localhost can call WillStream's local API directly via fetch().
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error('Request body too large.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error('Invalid JSON request body.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

class LocalApiServer {
  /**
   * @param {{
   *   port?: number,
   *   token?: string,
   *   handlers: Record<string, Function>,
   * }} options
   */
  constructor(options) {
    this.requestedPort = Number.isInteger(options.port) ? options.port : 17845;
    this.token = (options.token || '').trim();
    this.handlers = options.handlers || {};
    this.server = null;
    this.port = 0;
  }

  setToken(token) {
    this.token = (token || '').trim();
  }

  _isAuthorized(req) {
    if (!this.token) return true;
    const auth = req.headers.authorization || '';
    return auth === `Bearer ${this.token}`;
  }

  async _handleRequest(req, res) {
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (!this._isAuthorized(req)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Bearer token.' });
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${this.port || this.requestedPort}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        const status = this.handlers.getStatus ? await this.handlers.getStatus() : {};
        sendJson(res, 200, {
          ok: true,
          app: 'willstream',
          port: this.port,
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

      sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${req.method} ${pathname}` });
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(res, code, { ok: false, error: err.message || String(err) });
    }
  }

  start(port = this.requestedPort) {
    if (this.server) {
      return Promise.resolve(this.port);
    }

    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this._handleRequest(req, res);
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        const addr = server.address();
        this.server = server;
        this.port = typeof addr === 'object' && addr ? addr.port : port;
        this.requestedPort = this.port;
        resolve(this.port);
      });
    });
  }

  stop() {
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
