'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AdBlocker, parseFilterListText, classifyThirdPartyDomain } = require('../src/core/adblock');
const { FilterListStore } = require('../src/core/filterListStore');

test('blocks built-in ad domains and subdomains when enabled', () => {
  const blocker = new AdBlocker({ useBuiltin: true });
  assert.equal(blocker.evaluate('https://securepubads.g.doubleclick.net/tag/js/gpt.js').blocked, true);
  assert.equal(blocker.evaluate('https://popads.net/pop.js').blocked, true);
  assert.equal(blocker.evaluate('https://cdn.example-stream.com/chunk.ts').blocked, false);
});

test('blocks observed sports-page ad scripts without blocking the player host', () => {
  const blocker = new AdBlocker({ useBuiltin: true });
  for (const url of [
    'https://czernik.org/22/banner',
    'https://c.adsco.re/',
    'https://tallytrivial.com/4d/22/ad.js',
    'https://xadsmart.com/tag.js',
    'https://ns.livenswhacked.com/push.js',
  ]) assert.equal(blocker.evaluate(url).blocked, true, url);
  assert.equal(blocker.evaluate('https://dembed.st/premiumtv/daddy.php?id=385').blocked, false);
});

test('blocks popunder/download-bait scripts while allowing the third-party player frame', () => {
  const blocker = new AdBlocker({
    useBuiltin: true,
    autoBlockThirdParty: true,
    thirdPartyBlockMode: 'balanced',
  });
  for (const url of [
    'https://kisra.scatteramarth.com/rIP2nI83pA8OO8b/gEVge',
    'https://raccroc.mohabatsquints.com/soTAGAYrinym/166134',
    'https://www.visariomedia.com/umessenger.min.css',
    'https://d13k7prax1yi04.cloudfront.net/U/zboostrap-multiselect.min.js',
    'https://www.zjdzkzkt.com/tmessenger.min.css',
    'https://www.nqvitcrts.com/SLOqWl/zboostrap-multiselect.min.js',
    'https://yamaexchange.com/script/suurl5.php?r=1',
  ]) assert.equal(blocker.evaluate(url).blocked, true, url);
  assert.equal(
    blocker.evaluate('https://clappr.embedme.cfd/clappr/espn-401874409?source=0', {
      firstPartyHost: 'play.aurasportsplayer.cfd',
      resourceType: 'subFrame',
    }).blocked,
    false,
  );
  assert.equal(
    blocker.evaluate('https://play.aurasportsplayer.cfd/sports/espn-401874409?source=0').blocked,
    false,
  );
});

test('respects disabling built-in blocklist while keeping custom rules', () => {
  const blocker = new AdBlocker({
    useBuiltin: false,
    customRulesText: 'custom-ad.example\n*badscript*',
  });
  assert.equal(blocker.evaluate('https://popads.net/pop.js').blocked, false);
  assert.equal(blocker.evaluate('https://sub.custom-ad.example/a.js').blocked, true);
  assert.equal(blocker.evaluate('https://cdn.site.com/js/badscript-v2.js').blocked, true);
});

test('supports @@ exception rules over built-in and custom block rules', () => {
  const blocker = new AdBlocker({
    useBuiltin: true,
    customRulesText: [
      '# Comment line',
      '||evil-tracker.example^',
      '@@doubleclick.net',
      '@@sub.evil-tracker.example',
    ].join('\n'),
  });

  assert.equal(blocker.evaluate('https://ads.doubleclick.net/video.js').blocked, false);
  assert.equal(blocker.evaluate('https://evil-tracker.example/p.js').blocked, true);
  assert.equal(blocker.evaluate('https://sub.evil-tracker.example/ok.js').blocked, false);
});

test('never blocks localhost embed wrapper URLs', () => {
  const blocker = new AdBlocker({ useBuiltin: true, customRulesText: '*embed*' });
  assert.equal(blocker.evaluate('http://127.0.0.1:54321/embed?token=abc').blocked, false);
});

test('parses Adblock Plus, hosts, and plain domain filter lists', () => {
  const raw = [
    '! Title: Test List',
    '[Adblock Plus 2.0]',
    '# comment',
    '@@allowed.example',
    '||adserver.example^',
    '||tracker.example^$third-party',
    '0.0.0.0 localhost',
    '0.0.0.0 sneaky-ad.example # inline comment',
    '127.0.0.1 pop-network.example',
    'banner-cdn.example',
  ].join('\n');

  const parsed = parseFilterListText(raw);
  assert.deepEqual(parsed, [
    'adserver.example',
    'tracker.example',
    'sneaky-ad.example',
    'pop-network.example',
    'banner-cdn.example',
  ]);

  const blocker = new AdBlocker({
    useBuiltin: false,
    useCommunity: true,
    communityDomains: parsed,
    customRulesText: '@@sub.tracker.example',
  });
  assert.equal(blocker.evaluate('https://sub.adserver.example/js').blocked, true);
  assert.equal(blocker.evaluate('https://sub.tracker.example/ok').blocked, false);
});

test('FilterListStore syncs and caches community domains to disk', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-lists-'));
  try {
    const store = new FilterListStore(tmpDir);
    const res = await store.sync({
      fetchImpl: async (url) => ({
        ok: true,
        text: async () =>
          url.includes('pgl.yoyo.org')
            ? '||yoyo-ad.example^\n||shared-ad.example^'
            : '||hagezi-ad.example^\n||shared-ad.example^',
      }),
    });

    assert.equal(res.ok, true);
    assert.equal(res.status.domainCount, 3);

    const reloaded = new FilterListStore(tmpDir);
    assert.deepEqual(reloaded.getDomains().sort(), [
      'hagezi-ad.example',
      'shared-ad.example',
      'yoyo-ad.example',
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('autoBlockThirdParty blocks trackers/beacons while protecting video CDNs and media streams', () => {
  const blocker = new AdBlocker({
    useBuiltin: true,
    autoBlockThirdParty: true,
    thirdPartyBlockMode: 'balanced',
  });
  const ctx = (resourceType) => ({ firstPartyHost: 'player.example.com', resourceType });

  // First-party and essential player CDN allowed
  assert.equal(blocker.evaluate('https://cdn.example.com/player.js', ctx('script')).blocked, false);
  assert.equal(blocker.evaluate('https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5/hls.min.js', ctx('script')).blocked, false);

  // Suspect 3rd-party trackers, beacons, and rotating untrusted TLD scripts blocked
  assert.equal(blocker.evaluate('https://metrics.sketchy.io/collect', ctx('xhr')).blocked, true);
  assert.equal(blocker.evaluate('https://some-random.org/beacon', ctx('ping')).blocked, true);
  assert.equal(blocker.evaluate('https://pushpromo.xyz/pop.js', ctx('script')).blocked, true);

  // Unknown 3rd-party host serving HLS video is allowed AND learned as a Media CDN
  assert.equal(blocker.evaluate('https://edge99.randomcdn.xyz/live/index.m3u8', ctx('xhr')).blocked, false);
  assert.equal(blocker.evaluate('https://edge99.randomcdn.xyz/init.js', ctx('script')).blocked, false);

  // Strict mode blocks other unknown 3rd-party scripts while keeping learned media CDNs and fonts
  blocker.configure({ thirdPartyBlockMode: 'strict' });
  assert.equal(blocker.evaluate('https://unknown-widget.org/app.js', ctx('script')).blocked, true);
  assert.equal(blocker.evaluate('https://fonts.gstatic.com/s/font.woff2', ctx('font')).blocked, false);
  assert.equal(blocker.evaluate('https://edge99.randomcdn.xyz/seg01.ts', ctx('xhr')).blocked, false);

  // @@ allow rule overrides auto third-party blocking
  blocker.configure({ customRulesText: '@@unknown-widget.org' });
  assert.equal(blocker.evaluate('https://unknown-widget.org/app.js', ctx('script')).blocked, false);
});

test('classifyThirdPartyDomain labels safe media/CDN hosts vs suspect domains', () => {
  const learned = new Set(['srv1.videocdn.xyz']);
  assert.equal(classifyThirdPartyDomain('srv1.videocdn.xyz', ['xhr'], learned).status, 'safe');
  assert.equal(classifyThirdPartyDomain('fonts.googleapis.com', ['stylesheet'], learned).status, 'safe');
  assert.equal(classifyThirdPartyDomain('metrics.badtrack.org', ['xhr'], learned).status, 'suspect');
  assert.equal(classifyThirdPartyDomain('promo.xyz', ['script'], learned).status, 'suspect');
});
