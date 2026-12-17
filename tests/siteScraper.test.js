'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AdBlocker } = require('../src/core/adblock');
const {
  parseKeywords,
  extractMatchingLinksFromHtml,
  fetchAndScrapeSite,
} = require('../src/core/siteScraper');

test('parseKeywords splits comma and newline separated keywords cleanly', () => {
  assert.deepEqual(parseKeywords('Arsenal, Lakers Celtics\nFormula 1; '), [
    'arsenal',
    'lakers celtics',
    'formula 1',
  ]);
});

test('extractMatchingLinksFromHtml finds div href, div wrapping anchor, and filters ads/utility links', () => {
  const adBlocker = new AdBlocker({ useBuiltin: true });
  const html = `
    <html>
      <body>
        <div class="nav"><a href="/login">Arsenal Login</a></div>
        <div class="ad"><a href="https://popads.net/arsenal-bet">Arsenal Bonus</a></div>
        <div class="match-card" data-href="/live/arsenal-vs-chelsea">Arsenal vs Chelsea HD</div>
        <div class="match-row">
          <span class="teams">Real Madrid vs Arsenal</span>
          <a href="/watch/stream-42">Watch</a>
        </div>
        <div class="other"><a href="/watch/tennis">Tennis Open</a></div>
      </body>
    </html>
  `;

  const res = extractMatchingLinksFromHtml(html, 'https://directory.example/schedule', ['arsenal'], adBlocker);
  assert.equal(res.detectedGate, null);
  assert.equal(res.matches.length, 2);
  const urls = res.matches.map((m) => m.url);
  assert.ok(urls.includes('https://directory.example/live/arsenal-vs-chelsea'));
  assert.ok(urls.includes('https://directory.example/watch/stream-42'));
});

test('fetchAndScrapeSite blocks ad and off-site redirects while allowing same-site redirects', async () => {
  const adBlocker = new AdBlocker({ useBuiltin: true });

  const offSite = await fetchAndScrapeSite('https://site.example/sports', ['lakers'], {
    adBlocker,
    fetchImpl: async () => ({
      status: 302,
      headers: new Map([['location', 'https://spam-redirect.example/promo']]),
      text: async () => '',
    }),
  });
  assert.match(offSite.blockedRedirect, /Blocked off-site redirect/);

  const okSite = await fetchAndScrapeSite('https://site.example/sports', ['lakers'], {
    adBlocker,
    fetchImpl: async (url) => {
      if (url === 'https://site.example/sports') {
        return {
          status: 301,
          headers: new Map([['location', 'https://www.site.example/sports']]),
          text: async () => '',
        };
      }
      return {
        status: 200,
        ok: true,
        url: 'https://www.site.example/sports',
        headers: new Map(),
        text: async () => '<div><a href="/match/lakers-vs-heat">Lakers vs Heat</a></div>',
      };
    },
  });
  assert.equal(okSite.matches.length, 1);
  assert.equal(okSite.matches[0].url, 'https://www.site.example/match/lakers-vs-heat');
});
