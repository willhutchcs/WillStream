'use strict';

const crypto = require('node:crypto');

/**
 * HMAC-signed short-lived scoped tokens. Token format:
 *   base64url("<scope>.<unixSeconds>").base64url(hmacSha256)
 */
function createSignedTokenSigner(secret) {
  const key = Buffer.isBuffer(secret)
    ? secret
    : Buffer.from(String(secret || crypto.randomBytes(32).toString('hex')), 'utf8');

  function sign(scope, ttlMs = 60 * 60 * 1000, now = Date.now()) {
    const cleanScope = String(scope || '').trim();
    if (!cleanScope) throw new Error('Token scope is required.');
    const exp = Math.floor((Number(now) + Math.max(0, Number(ttlMs) || 0)) / 1000);
    const payload = Buffer.from(`${cleanScope}.${exp}`, 'utf8').toString('base64url');
    const signature = crypto.createHmac('sha256', key).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  }

  function verify(token, expectedScope = '', now = Date.now()) {
    const raw = String(token || '').trim();
    const parts = raw.split('.');
    if (parts.length !== 2) return null;
    const [payload, signature] = parts;
    if (!payload || !signature) return null;
    const expected = crypto.createHmac('sha256', key).update(payload).digest('base64url');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    let decoded = '';
    try {
      decoded = Buffer.from(payload, 'base64url').toString('utf8');
    } catch {
      return null;
    }
    const splitAt = decoded.lastIndexOf('.');
    if (splitAt <= 0) return null;
    const scope = decoded.slice(0, splitAt);
    const exp = Number(decoded.slice(splitAt + 1));
    if (!Number.isFinite(exp) || exp * 1000 <= Number(now)) return null;
    if (expectedScope && scope !== expectedScope) return null;
    return { scope, exp, expiresAt: exp * 1000 };
  }

  return { sign, verify };
}

module.exports = {
  createSignedTokenSigner,
};
