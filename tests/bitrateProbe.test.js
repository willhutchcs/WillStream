'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseHlsManifest,
  parseDashManifest,
  formatBitrate,
  measureManifestBitrate,
  pickBestBitrateResult,
  extractWebsiteHost,
  assignShortStreamNames,
} = require('../src/core/bitrateProbe');

test('parseHlsManifest picks highest BANDWIDTH and resolution from master playlist', () => {
  const m3u8 = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=854x480',
    '480p/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=6500000,AVERAGE-BANDWIDTH=5800000,RESOLUTION=1920x1080',
    '1080p/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720',
    '720p/index.m3u8',
  ].join('\n');

  const parsed = parseHlsManifest(m3u8, 'https://cdn.example/live/master.m3u8');
  assert.equal(parsed.type, 'hls-master');
  assert.equal(parsed.maxBandwidth, 6500000);
  assert.equal(parsed.width, 1920);
  assert.equal(parsed.height, 1080);
  assert.equal(parsed.variants[0].url, 'https://cdn.example/live/1080p/index.m3u8');
});

test('parseDashManifest picks highest video Representation and ignores audio', () => {
  const mpd = `
    <MPD>
      <Period>
        <AdaptationSet mimeType="audio/mp4">
          <Representation id="a1" bandwidth="128000" mimeType="audio/mp4" />
        </AdaptationSet>
        <AdaptationSet mimeType="video/mp4">
          <Representation id="v1" bandwidth="2500000" width="1280" height="720" />
          <Representation id="v2" bandwidth="8200000" width="1920" height="1080" />
        </AdaptationSet>
      </Period>
    </MPD>
  `;

  const parsed = parseDashManifest(mpd);
  assert.equal(parsed.type, 'dash');
  assert.equal(parsed.maxBandwidth, 8200000);
  assert.equal(parsed.width, 1920);
  assert.equal(parsed.height, 1080);
});

test('measureManifestBitrate estimates bitrate from single-variant HLS media playlist segment size', async () => {
  const mediaPlaylist = [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:4',
    '#EXTINF:4.000,',
    'seg_001.ts',
  ].join('\n');

  const res = await measureManifestBitrate('https://cdn.example/live/index.m3u8', {
    fetchImpl: async (url, init) => {
      if (init.method === 'HEAD') {
        assert.equal(url, 'https://cdn.example/live/seg_001.ts');
        return {
          ok: true,
          headers: new Map([['content-length', '2500000']]), // 2.5 MB over 4s = 5,000,000 bps
        };
      }
      return {
        ok: true,
        url,
        text: async () => mediaPlaylist,
      };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.kind, 'hls-media');
  assert.equal(res.estimated, true);
  assert.equal(res.bitrateBps, 5000000);
  assert.equal(formatBitrate(res.bitrateBps), '5.00 Mbps');
});

test('measureManifestBitrate falls back to Range Content-Range when HEAD fails', async () => {
  const mediaPlaylist = ['#EXTM3U', '#EXTINF:2.0,', 'chunk.ts'].join('\n');

  const res = await measureManifestBitrate('https://cdn.example/live/index.m3u8', {
    fetchImpl: async (url, init) => {
      if (init.method === 'HEAD') {
        return { ok: false, status: 405, headers: new Map() };
      }
      if (init.headers && init.headers.Range === 'bytes=0-0') {
        return {
          ok: true,
          status: 206,
          headers: new Map([['content-range', 'bytes 0-0/1500000']]), // 1.5 MB / 2s = 6.00 Mbps
        };
      }
      return { ok: true, url, text: async () => mediaPlaylist };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.bitrateBps, 6000000);
  assert.equal(formatBitrate(res.bitrateBps), '6.00 Mbps');
});

test('measureManifestBitrate retries segment sizing with manifest Referer when page headers are rejected', async () => {
  const mediaPlaylist = ['#EXTM3U', '#EXTINF:4.0,', 'chunk.ts'].join('\n');
  const manifestUrl = 'https://cdn.example/live/index.m3u8?tk=1';
  const segmentRequests = [];

  const res = await measureManifestBitrate(manifestUrl, {
    referer: 'https://page.example/watch',
    origin: 'https://page.example',
    fetchImpl: async (url, init) => {
      if (url === manifestUrl) {
        return { ok: true, url, headers: new Map([['content-type', 'application/vnd.apple.mpegurl']]), text: async () => mediaPlaylist };
      }
      segmentRequests.push({ method: init.method, headers: init.headers });
      if (init.headers.Origin) {
        return { ok: false, status: 403, headers: new Map() };
      }
      if (init.method === 'HEAD') {
        return { ok: true, status: 200, headers: new Map([['content-length', '2000000']]) };
      }
      return { ok: false, status: 403, headers: new Map() };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.kind, 'hls-media');
  assert.equal(res.bitrateBps, 4000000);
  assert.equal(res.estimated, true);
  const altHead = segmentRequests.find((entry) => entry.method === 'HEAD' && !entry.headers.Origin);
  assert.ok(altHead);
  assert.equal(altHead.headers.Referer, manifestUrl);
});

test('measureManifestBitrate detects image-wrapped HLS media segments vs raw TS', async () => {
  const mediaPlaylist = ['#EXTM3U', '#EXTINF:4.0,', 'chunk.bin'].join('\n');
  const manifestUrl = 'https://cdn.example/live/index.m3u8';
  const leadBytes = (bytes) => {
    const arr = new Uint8Array(bytes);
    return { ok: true, status: 206, headers: new Map([['content-type', 'image/gif']]), arrayBuffer: async () => arr.buffer };
  };
  const makeFetch = (lead) => async (url, init) => {
    if (url === manifestUrl) {
      return { ok: true, url, headers: new Map([['content-type', 'application/vnd.apple.mpegurl']]), text: async () => mediaPlaylist };
    }
    if (init.method === 'HEAD') {
      return { ok: true, status: 200, headers: new Map([['content-type', 'image/gif'], ['content-length', '2000000']]) };
    }
    if (init.headers.Range === 'bytes=0-0') {
      return { ok: false, status: 206, headers: new Map() };
    }
    if (init.headers.Range === 'bytes=0-15') {
      return lead;
    }
    return { ok: false, status: 404, headers: new Map() };
  };

  const gif = await measureManifestBitrate(manifestUrl, {
    fetchImpl: makeFetch(leadBytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
  });
  assert.equal(gif.ok, true);
  assert.equal(gif.segmentWrapper, 'image-gif');

  const ts = await measureManifestBitrate(manifestUrl, {
    fetchImpl: makeFetch(leadBytes([0x47, 0x40, 0x11, 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
  });
  assert.equal(ts.ok, true);
  assert.equal(ts.segmentWrapper, 'mpegts');
});

test('measureManifestBitrate explains when a successful HTTP response is not a valid manifest', async () => {
  const res = await measureManifestBitrate('https://cdn.example/live/master.m3u8?token=secret', {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: 'https://cdn.example/live/master.m3u8?token=secret',
      headers: { get: (name) => name === 'content-type' ? 'text/html' : null },
      text: async () => '<html>sign in</html>',
    }),
  });

  assert.equal(res.ok, false);
  assert.equal(res.kind, 'unknown');
  assert.equal(res.responseStatus, 200);
  assert.equal(res.contentType, 'text/html');
  assert.match(res.error, /not recognized as a valid HLS or DASH/);
});

test('pickBestBitrateResult prioritizes working streams, highest bitrate, resolution, and latency', () => {
  const best = pickBestBitrateResult([
    { index: 0, ok: false, bitrateBps: 9000000 },
    { index: 1, ok: true, bitrateBps: 3200000, width: 1280, height: 720, elapsedMs: 500 },
    { index: 2, ok: true, bitrateBps: 6500000, width: 1920, height: 1080, elapsedMs: 900 },
    { index: 3, ok: true, bitrateBps: 6500000, width: 1920, height: 1080, elapsedMs: 400 },
  ]);

  assert.equal(best.index, 3);
});

test('assignShortStreamNames formats multi-iframe streams as "[website].com 1, 2, 3"', () => {
  assert.equal(extractWebsiteHost('https://www.streameast.app/nba/bos-cha'), 'streameast.app');

  const named = assignShortStreamNames([
    { rawInput: 'https://www.streameast.app/nba/1', embedUrl: 'https://cdn1.example/a', title: 'Very Long Annoying Title Celtics Hornets HD' },
    { rawInput: 'https://www.streameast.app/nba/2', embedUrl: 'https://cdn2.example/b', title: 'Another Very Long Annoying Title' },
    { rawInput: 'https://nbabite.com/game/3', embedUrl: 'https://cdn3.example/c', title: 'Single From Another Site' },
  ]);

  assert.deepEqual(
    named.map((x) => x.shortTitle),
    ['streameast.app 1', 'streameast.app 2', 'nbabite.com']
  );

  // Fallback when defaultSourceUrl is passed (extractIframes candidates without rawInput)
  const extracted = assignShortStreamNames(
    [
      { url: 'https://embed1.io/e/1', hostname: 'embed1.io' },
      { url: 'https://embed2.io/e/2', hostname: 'embed2.io' },
    ],
    'https://www.topstreams.info/watch'
  );
  assert.deepEqual(
    extracted.map((x) => x.shortTitle),
    ['topstreams.info 1', 'topstreams.info 2']
  );
});
