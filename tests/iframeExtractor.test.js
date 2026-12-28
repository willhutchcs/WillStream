'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AdBlocker } = require('../src/core/adblock');
const {
  extractIframesFromHtml,
  fetchAndExtractIframes,
  hasDirectPlayerMarkers,
} = require('../src/core/iframeExtractor');

test('extracts, filters ads/pixels, resolves relative URLs, and ranks player highest', () => {
  const adBlocker = new AdBlocker({ useBuiltin: true });
  const html = `
    <html>
      <body>
        <iframe src="https://ads.doubleclick.net/ad" width="300" height="250"></iframe>
        <iframe src="https://tracker.example/pixel" width="1" height="1"></iframe>
        <iframe src="https://chat.example/room/1" title="Live Chat" width="300" height="500"></iframe>
        <iframe src="/embed/live-stream?ch=5" title="Main Player" allow="autoplay; fullscreen" allowfullscreen width="800" height="450"></iframe>
      </body>
    </html>
  `;

  const res = extractIframesFromHtml(html, 'https://sports.example/watch/match-1', adBlocker);
  assert.equal(res.detectedGate, null);
  assert.equal(res.candidates.length, 2);
  assert.equal(res.candidates[0].url, 'https://sports.example/embed/live-stream?ch=5');
  assert.equal(res.candidates[0].title, 'Main Player');
});

test('reads inline player sources and ignores chat and ad iframes', () => {
  const html = `<iframe src="https://chat.streamfree.top/"></iframe>
    <iframe src="https://bantertalks.com/c/sports"></iframe>
    <iframe src="/ad.html"></iframe>
    <script>const INITIAL_SOURCES = [];
    const BACKUP_SOURCES = [{"name":"HD","url":"https://player.example/embed/game"}];
    const MATCH_TS = 1;</script>`;
  const result = extractIframesFromHtml(html, 'https://directory.example/player/game');
  assert.deepEqual(result.candidates.map((item) => item.url), ['https://player.example/embed/game']);
});

test('detects CAPTCHA or anti-bot gate without returning false stream', () => {
  const html = `<html><body><div class="cf-turnstile"></div></body></html>`;
  const res = extractIframesFromHtml(html, 'https://gated.example/live');
  assert.ok(res.detectedGate);
  assert.equal(res.candidates.length, 0);
});

test('extracts labeled outbound player links from an event page', () => {
  const html = '<a class="stream-link" href="https://player.example/watch/123">Stream 1</a>'
    + '<a class="nav-link" href="https://ads.example/offer">Advertise</a>';
  const result = extractIframesFromHtml(html, 'https://schedule.example/game');
  assert.equal(result.candidates.length, 0);
  assert.equal(result.playerLinks.length, 1);
  assert.equal(result.playerLinks[0].url, 'https://player.example/watch/123');
});

test('blocks ad redirects and off-site redirects during HTML inspect', async () => {
  const adBlocker = new AdBlocker({ useBuiltin: true });

  const offSiteRes = await fetchAndExtractIframes('https://stream-page.example/match', {
    adBlocker,
    fetchImpl: async () => ({
      status: 302,
      headers: new Map([['location', 'https://spam-redirect.example/landing']]),
      text: async () => '',
    }),
  });
  assert.match(offSiteRes.blockedRedirect, /Blocked off-site redirect/);
  assert.equal(offSiteRes.candidates.length, 0);

  const adRedirectRes = await fetchAndExtractIframes('https://stream-page.example/match', {
    adBlocker,
    fetchImpl: async () => ({
      status: 302,
      headers: new Map([['location', 'https://popads.net/go']]),
      text: async () => '',
    }),
  });
  assert.match(adRedirectRes.blockedRedirect, /Blocked ad redirect/);
});

test('allows same-site www redirect and extracts iframe', async () => {
  const adBlocker = new AdBlocker({ useBuiltin: true });
  let calls = 0;

  const res = await fetchAndExtractIframes('https://stream-page.example/match', {
    adBlocker,
    fetchImpl: async (url) => {
      calls += 1;
      if (url === 'https://stream-page.example/match') {
        return {
          status: 301,
          headers: new Map([['location', 'https://www.stream-page.example/match']]),
          text: async () => '',
        };
      }
      return {
        status: 200,
        ok: true,
        url: 'https://www.stream-page.example/match',
        headers: new Map(),
        text: async () => '<iframe src="https://cdn-player.example/embed/99" allowfullscreen></iframe>',
      };
    },
  });

  assert.equal(calls, 2);
  assert.equal(res.blockedRedirect, undefined);
  assert.equal(res.sourceUrl, 'https://www.stream-page.example/match');
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].url, 'https://cdn-player.example/embed/99');
});

test('recognizes direct player markers and data-embed iframe attributes', () => {
  assert.equal(hasDirectPlayerMarkers('<html><body><video controls></video></body></html>'), true);
  assert.equal(hasDirectPlayerMarkers('<script src="https://cdn.example/hls.min.js"></script>'), true);
  assert.equal(hasDirectPlayerMarkers('<html><body><iframe src="https://p.example/1"></iframe></body></html>'), false);

  const res = extractIframesFromHtml(
    '<iframe data-embed="https://player.example/e/77" allowfullscreen></iframe>',
    'https://host.example/watch'
  );
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].url, 'https://player.example/e/77');
});
