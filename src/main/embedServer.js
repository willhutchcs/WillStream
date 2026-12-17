'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

/**
 * Escape HTML attribute special characters to prevent markup injection
 * inside the local iframe wrapper document.
 * @param {string} str
 * @returns {string}
 */
function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

class LocalEmbedServer {
  constructor() {
    this.server = null;
    this.port = 0;
    this.token = crypto.randomBytes(16).toString('hex');
    this.currentTarget = null;
    this.targets = new Map();
  }

  /**
   * Start listening on 127.0.0.1 with an ephemeral port.
   * @returns {Promise<number>}
   */
  start() {
    if (this.server) {
      return Promise.resolve(this.port);
    }

    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
        if (reqUrl.pathname !== '/embed' || reqUrl.searchParams.get('token') !== this.token) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }

        const slotKey = reqUrl.searchParams.get('slot') || 'default';
        const target = this.targets.get(slotKey) || this.currentTarget;

        if (!target) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><html><body style="margin:0;background:#000;"></body></html>');
          return;
        }

        const safeSrc = escapeHtmlAttr(target.url);
        const safeAllow = escapeHtmlAttr(
          target.allow || 'autoplay; fullscreen; encrypted-media; picture-in-picture'
        );
        const safeTitle = escapeHtmlAttr(target.title || 'Stream');

        const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="referrer" content="unsafe-url" />
  <title>${safeTitle}</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #000;
    }
    iframe {
      border: 0;
      width: 100%;
      height: 100%;
      display: block;
    }
  </style>
</head>
<body>
  <iframe
    src="${safeSrc}"
    allow="${safeAllow}"
    allowfullscreen
    referrerpolicy="unsafe-url"
    title="${safeTitle}"
  ></iframe>
</body>
</html>`;

        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
      });

      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve(this.port);
      });
    });
  }

  /**
   * Update the embedded target and return the local URL to load in WebContentsView.
   * @param {{ url: string, allow?: string, title?: string }} target
   * @returns {string}
   */
  setTarget(target, slotKey = 'default') {
    const entry = {
      url: target.url,
      allow: target.allow || 'autoplay; fullscreen; encrypted-media; picture-in-picture',
      title: target.title || 'Stream',
    };
    this.currentTarget = entry;
    this.targets.set(String(slotKey), entry);
    return `http://127.0.0.1:${this.port}/embed?token=${this.token}&slot=${encodeURIComponent(String(slotKey))}&t=${Date.now()}`;
  }

  stop() {
    if (this.server) {
      this.server.close();
      this.server = null;
      this.port = 0;
    }
  }
}

module.exports = {
  LocalEmbedServer,
  escapeHtmlAttr,
};
