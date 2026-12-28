'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AdBlocker } = require('../src/core/adblock');
const {
  parseKeywords,
  extractMatchingLinksFromHtml,
  fetchAndScrapeSite,
  searchJsonStreamCatalog,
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

test('marks JavaScript app shells for rendered discovery', async () => {
  const response = await fetchAndScrapeSite('https://directory.example/', ['kentucky'], {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: 'https://directory.example/',
      text: async () => '<html><div id="app"></div><script type="module" src="/assets/app.js"></script></html>',
    }),
  });
  assert.equal(response.matches.length, 0);
  assert.equal(response.dynamicShell, true);
});

test('discovers game URLs from a site JSON stream catalog', async () => {
  const response = await fetchAndScrapeSite('https://directory.example/', ['kentucky'], {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: 'https://directory.example/',
      text: async () => `<script>window.sfFetch('/streams')</script>`,
    }),
  });
  assert.equal(response.jsonStreamCatalog, 'https://directory.example/streams');
  assert.equal(response.matches.length, 0);
  const matches = await searchJsonStreamCatalog('https://directory.example/', ['kentucky'], async (url) => {
    assert.equal(url, 'https://directory.example/streams');
    return {
      ok: true,
      json: async () => ({ streams: {
        basketball: [
          { name: 'Sacred Heart Pioneers vs Kentucky Wildcats', stream_key: 'sacred-heart-pioneers-vs-kentucky-wildcats' },
          { name: 'Other Game', stream_key: 'other-game' },
        ],
      } }),
    };
  });
  assert.deepEqual(matches.map((item) => item.url), ['https://directory.example/player/basketball/sacred-heart-pioneers-vs-kentucky-wildcats']);
});

test('discovers nested event and player URLs from an API-backed catalog', async () => {
  const response = await fetchAndScrapeSite('https://ppv.example/', ['kentucky'], {
    fetchImpl: async () => ({
      ok: true, status: 200, url: 'https://ppv.example/',
      text: async () => '<script>window.config={apiBase:"https://api.ppv.example/api"}</script>',
    }),
  });
  assert.equal(response.jsonStreamCatalog, 'https://api.ppv.example/api/streams');
  let calls = 0;
  const matches = await searchJsonStreamCatalog('https://ppv.example/', ['kentucky'], async (url) => {
    calls += 1;
    assert.equal(url, response.jsonStreamCatalog);
    if (calls === 1) return { ok: true, status: 204 };
    return { ok: true, status: 200, json: async () => ({ streams: [{ streams: [{
      name: 'Sacred Heart Pioneers at Kentucky Wildcats', uri_name: 'cbb/2026-12-22/shu-uk',
      iframe: 'https://player.example/embed/shu-uk',
      substreams: [{ uri_name: 'cbb/2026-12-22/shu-uk_540p', iframe: 'https://player.example/embed/shu-uk_540p' }],
    }] }] }) };
  }, response.jsonStreamCatalog);
  assert.equal(calls, 2);
  assert.deepEqual(matches.map(item => item.embedUrl), ['https://player.example/embed/shu-uk', 'https://player.example/embed/shu-uk_540p']);
});
