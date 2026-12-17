'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyOutgoingHeaders,
  stripFrameRestrictions,
  normalizeHeaderUrl,
  cleanUserAgent,
} = require('../src/core/networkPolicy');

test('sets Referer case-insensitively and auto-matches Origin when Origin exists', () => {
  const out = applyOutgoingHeaders(
    {
      referer: 'https://old.example/',
      origin: 'https://old.example',
      'User-Agent': 'Test',
    },
    'https://cdn.stream.example/master.m3u8',
    {
      referer: 'https://parent.example/watch/1',
      autoOriginFromReferer: true,
    }
  );

  assert.equal(out.Referer, 'https://parent.example/watch/1');
  assert.equal(out.referer, undefined);
  assert.equal(out.Origin, 'https://parent.example');
  assert.equal(out.origin, undefined);
  assert.equal(out['User-Agent'], 'Test');
});

test('does not inject Origin on plain GET without Origin unless explicitly provided', () => {
  const out = applyOutgoingHeaders(
    { Accept: 'text/html' },
    'https://embed.example/player',
    {
      referer: 'https://parent.example/',
      origin: '',
      autoOriginFromReferer: true,
    }
  );

  assert.equal(out.Referer, 'https://parent.example/');
  assert.equal(out.Origin, undefined);

  const explicit = applyOutgoingHeaders(
    { Accept: 'text/html' },
    'https://embed.example/player',
    {
      referer: 'https://parent.example/',
      origin: 'https://custom-origin.example',
    }
  );
  assert.equal(explicit.Origin, 'https://custom-origin.example');
});

test('skips header modification for localhost embed server', () => {
  const out = applyOutgoingHeaders(
    { Accept: 'text/html' },
    'http://127.0.0.1:12345/embed?token=xyz',
    { referer: 'https://parent.example/' }
  );
  assert.equal(out.Referer, undefined);
});

test('strips X-Frame-Options and CSP frame-ancestors while keeping other CSP directives', () => {
  const headers = stripFrameRestrictions({
    'X-Frame-Options': ['SAMEORIGIN'],
    'Content-Security-Policy': [
      "default-src 'self' https:; frame-ancestors 'self' https://allowed.com; script-src 'unsafe-inline'",
    ],
    'Content-Type': ['text/html'],
  });

  assert.equal(headers['X-Frame-Options'], undefined);
  assert.deepEqual(headers['Content-Security-Policy'], [
    "default-src 'self' https:; script-src 'unsafe-inline'",
  ]);
  assert.deepEqual(headers['Content-Type'], ['text/html']);
});

test('normalizes bare hostnames for Referer and Origin headers', () => {
  assert.equal(normalizeHeaderUrl('parent.example'), 'https://parent.example/');
  assert.equal(normalizeHeaderUrl('https://parent.example/path', { originOnly: true }), 'https://parent.example');
});

test('preserves iframe Origin and Referer on XHR/HLS sub-requests by default', () => {
  const xhrOut = applyOutgoingHeaders(
    {
      Referer: 'https://embed-player.example/live/1',
      Origin: 'https://embed-player.example',
    },
    'https://hls-cdn.example/stream.m3u8',
    {
      referer: 'https://blog-parent.example/match',
      autoOriginFromReferer: true,
      applyToSubresources: false,
      resourceType: 'xhr',
    }
  );

  assert.equal(xhrOut.Referer, 'https://embed-player.example/live/1');
  assert.equal(xhrOut.Origin, 'https://embed-player.example');

  const docOut = applyOutgoingHeaders(
    { Referer: 'https://old.example/' },
    'https://embed-player.example/live/1',
    {
      referer: 'https://blog-parent.example/match',
      resourceType: 'mainFrame',
    }
  );
  assert.equal(docOut.Referer, 'https://blog-parent.example/match');
});

test('overrides subresource headers when applyToSubresources is enabled', () => {
  const out = applyOutgoingHeaders(
    {
      Referer: 'https://embed-player.example/live/1',
      Origin: 'https://embed-player.example',
    },
    'https://hls-cdn.example/stream.m3u8',
    {
      referer: 'https://blog-parent.example/match',
      autoOriginFromReferer: true,
      applyToSubresources: true,
      resourceType: 'xhr',
    }
  );
  assert.equal(out.Referer, 'https://blog-parent.example/match');
  assert.equal(out.Origin, 'https://blog-parent.example');
});

test('strips willstream and Electron tokens from User-Agent', () => {
  const raw =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) willstream/1.0.0 Chrome/134.0.0.0 Electron/35.7.5 Safari/537.36';
  assert.equal(
    cleanUserAgent(raw),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
  );
});
