'use strict';

/**
 * Parse an HLS master or media playlist (.m3u8) to extract bitrate and resolution.
 *
 * @param {string} text
 * @param {string} baseUrl
 * @returns {{
 *   type: 'hls-master' | 'hls-media' | 'unknown',
 *   maxBandwidth: number,
 *   avgBandwidth: number,
 *   width: number,
 *   height: number,
 *   variants: Array<{ bandwidth: number, avgBandwidth: number, width: number, height: number, url: string }>,
 *   sampleSegmentDuration: number,
 *   sampleSegmentUrl: string,
 * }}
 */
function parseHlsManifest(text, baseUrl) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const variants = [];
  let pendingStreamInf = null;
  let pendingExtinfDuration = 0;
  let sampleSegmentDuration = 0;
  let sampleSegmentUrl = '';

  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = line.slice('#EXT-X-STREAM-INF:'.length);
      const bwMatch = attrs.match(/(?:^|,)BANDWIDTH=(\d+)/i);
      const avgMatch = attrs.match(/(?:^|,)AVERAGE-BANDWIDTH=(\d+)/i);
      const resMatch = attrs.match(/(?:^|,)RESOLUTION=(\d+)x(\d+)/i);
      pendingStreamInf = {
        bandwidth: bwMatch ? Number.parseInt(bwMatch[1], 10) : 0,
        avgBandwidth: avgMatch ? Number.parseInt(avgMatch[1], 10) : 0,
        width: resMatch ? Number.parseInt(resMatch[1], 10) : 0,
        height: resMatch ? Number.parseInt(resMatch[2], 10) : 0,
      };
      continue;
    }

    if (pendingStreamInf && !line.startsWith('#')) {
      let resolved = line;
      try {
        resolved = new URL(line, baseUrl).toString();
      } catch {
        // Keep raw line
      }
      variants.push({
        ...pendingStreamInf,
        url: resolved,
      });
      pendingStreamInf = null;
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const durMatch = line.match(/#EXTINF:\s*([0-9.]+)/i);
      pendingExtinfDuration = durMatch ? Number.parseFloat(durMatch[1]) : 0;
      continue;
    }

    if (pendingExtinfDuration > 0 && !line.startsWith('#')) {
      if (!sampleSegmentUrl) {
        sampleSegmentDuration = pendingExtinfDuration;
        try {
          sampleSegmentUrl = new URL(line, baseUrl).toString();
        } catch {
          sampleSegmentUrl = line;
        }
      }
      pendingExtinfDuration = 0;
    }
  }

  if (variants.length > 0) {
    variants.sort((a, b) => b.bandwidth - a.bandwidth || b.width * b.height - a.width * a.height);
    const top = variants[0];
    return {
      type: 'hls-master',
      maxBandwidth: top.bandwidth,
      avgBandwidth: top.avgBandwidth || top.bandwidth,
      width: top.width,
      height: top.height,
      variants,
      sampleSegmentDuration: 0,
      sampleSegmentUrl: '',
    };
  }

  if (sampleSegmentUrl) {
    return {
      type: 'hls-media',
      maxBandwidth: 0,
      avgBandwidth: 0,
      width: 0,
      height: 0,
      variants: [],
      sampleSegmentDuration,
      sampleSegmentUrl,
    };
  }

  return {
    type: 'unknown',
    maxBandwidth: 0,
    avgBandwidth: 0,
    width: 0,
    height: 0,
    variants: [],
    sampleSegmentDuration: 0,
    sampleSegmentUrl: '',
  };
}

/**
 * Parse a DASH (.mpd) manifest to extract max video Representation bandwidth & resolution.
 * @param {string} xmlText
 * @returns {{ type: 'dash' | 'unknown', maxBandwidth: number, width: number, height: number }}
 */
function parseDashManifest(xmlText) {
  const xml = String(xmlText || '');
  const repRegex = /<Representation\b([^>]*?)>/gi;
  let match;
  let maxBandwidth = 0;
  let bestWidth = 0;
  let bestHeight = 0;

  while ((match = repRegex.exec(xml)) !== null) {
    const attrs = match[1] || '';
    // Skip obvious audio-only representations if codecs or mimeType indicates audio
    if (/mimeType=["']audio\//i.test(attrs)) continue;

    const bwMatch = attrs.match(/\bbandwidth=["'](\d+)["']/i);
    if (!bwMatch) continue;
    const bw = Number.parseInt(bwMatch[1], 10);
    const wMatch = attrs.match(/\bwidth=["'](\d+)["']/i);
    const hMatch = attrs.match(/\bheight=["'](\d+)["']/i);
    const w = wMatch ? Number.parseInt(wMatch[1], 10) : 0;
    const h = hMatch ? Number.parseInt(hMatch[1], 10) : 0;

    if (bw > maxBandwidth || (bw === maxBandwidth && w * h > bestWidth * bestHeight)) {
      maxBandwidth = bw;
      bestWidth = w;
      bestHeight = h;
    }
  }

  if (maxBandwidth > 0) {
    return { type: 'dash', maxBandwidth, width: bestWidth, height: bestHeight };
  }
  return { type: 'unknown', maxBandwidth: 0, width: 0, height: 0 };
}

/**
 * Format bits-per-second into a readable label (e.g. "6.42 Mbps" or "850 kbps").
 * @param {number} bps
 * @returns {string}
 */
function formatBitrate(bps) {
  if (!Number.isFinite(bps) || bps <= 0) return 'Unknown';
  if (bps >= 1_000_000) {
    return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}

/**
 * Fetch and measure bitrate from an HLS (.m3u8) or DASH (.mpd) manifest URL.
 * For single-variant HLS media playlists, probes the top variant or first segment
 * Content-Length / duration to estimate bitrate.
 *
 * @param {string} manifestUrl
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   referer?: string,
 *   origin?: string,
 *   timeoutMs?: number,
 * }} [options]
 */
async function measureManifestBitrate(manifestUrl, options = {}) {
  const fetchFn = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs || 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;

  const headers = {
    Accept: '*/*',
  };
  if (options.referer) headers.Referer = options.referer;
  if (options.origin) headers.Origin = options.origin;

  try {
    const res = await fetchFn(manifestUrl, {
      method: 'GET',
      headers,
      signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        bitrateBps: 0,
        width: 0,
        height: 0,
        kind: 'error',
        error: `HTTP ${res.status}`,
        responseStatus: res.status,
        finalUrl: res.url || manifestUrl,
        contentType: res.headers?.get?.('content-type') || '',
      };
    }

    const finalUrl = res.url || manifestUrl;
    const contentType = res.headers?.get?.('content-type') || '';
    const text = await res.text();

    if (text.includes('#EXTM3U')) {
      const hls = parseHlsManifest(text, finalUrl);
      if (hls.type === 'hls-master') {
        return {
          ok: true,
          bitrateBps: hls.maxBandwidth,
          width: hls.width,
          height: hls.height,
          kind: 'hls-master',
          estimated: false,
          manifestUrl: finalUrl,
          responseStatus: res.status,
          contentType,
        };
      }

      if (hls.type === 'hls-media' && hls.sampleSegmentUrl && hls.sampleSegmentDuration > 0) {
        let estimatedBps = 0;
        let segmentBytes = 0;
        let segmentContentType = '';
        let workingHeaders = null;
        const probeSegmentSize = async (segmentHeaders) => {
          let bytes = 0;
          let rejected = false;
          let segContentType = '';
          try {
            const headRes = await fetchFn(hls.sampleSegmentUrl, {
              method: 'HEAD',
              headers: segmentHeaders,
              signal,
            });
            if (headRes && headRes.ok) {
              bytes = Number.parseInt(headRes.headers?.get?.('content-length') || '0', 10) || 0;
              segContentType = headRes.headers?.get?.('content-type') || '';
            } else if (headRes && (headRes.status === 401 || headRes.status === 403)) {
              rejected = true;
            }
          } catch {
            // Fall through to Range/GET fallback
          }

          if (!bytes) {
            try {
              const rangeRes = await fetchFn(hls.sampleSegmentUrl, {
                method: 'GET',
                headers: { ...segmentHeaders, Range: 'bytes=0-0' },
                signal,
              });
              if (rangeRes && (rangeRes.status === 401 || rangeRes.status === 403)) {
                rejected = true;
              }
              if (rangeRes && (rangeRes.ok || rangeRes.status === 206)) {
                segContentType = segContentType || rangeRes.headers?.get?.('content-type') || '';
                const contentRange = rangeRes.headers?.get?.('content-range') || '';
                const totalMatch = contentRange.match(/\/(\d+)\s*$/);
                if (totalMatch) {
                  bytes = Number.parseInt(totalMatch[1], 10) || 0;
                } else {
                  bytes = Number.parseInt(rangeRes.headers?.get?.('content-length') || '0', 10) || 0;
                  if (!bytes && typeof rangeRes.arrayBuffer === 'function') {
                    const buf = await rangeRes.arrayBuffer();
                    bytes = buf ? buf.byteLength : 0;
                  }
                }
              }
            } catch {
              // Ignore segment fetch errors; stream still exists
            }
          }
          return { bytes, rejected, contentType: segContentType };
        };

        const segmentHeaderCandidates = [
          headers,
          { Accept: '*/*', Referer: finalUrl },
          { Accept: '*/*' },
        ];
        for (const candidateHeaders of segmentHeaderCandidates) {
          const attempt = await probeSegmentSize(candidateHeaders);
          if (attempt.contentType) segmentContentType = attempt.contentType;
          if (attempt.bytes > 0) {
            segmentBytes = attempt.bytes;
            workingHeaders = candidateHeaders;
            break;
          }
        }

        let segmentWrapper = '';
        if (segmentBytes > 0 && workingHeaders && /^image\//i.test(segmentContentType)) {
          try {
            const probeRes = await fetchFn(hls.sampleSegmentUrl, {
              method: 'GET',
              headers: { ...workingHeaders, Range: 'bytes=0-15' },
              signal,
            });
            if (probeRes && (probeRes.ok || probeRes.status === 206)) {
              let lead = null;
              if (probeRes.body && typeof probeRes.body.getReader === 'function') {
                const reader = probeRes.body.getReader();
                const { value } = await reader.read();
                if (value) lead = value.slice(0, 16);
                try {
                  await reader.cancel();
                } catch {
                  // Ignore body cancel errors
                }
              } else if (typeof probeRes.arrayBuffer === 'function') {
                const buf = await probeRes.arrayBuffer();
                lead = new Uint8Array(buf).slice(0, 16);
              }
              if (lead && lead.length >= 4) {
                const ascii = String.fromCharCode(...lead);
                if (ascii.startsWith('GIF8')) segmentWrapper = 'image-gif';
                else if (lead[0] === 0x89 && lead[1] === 0x50 && lead[2] === 0x4e && lead[3] === 0x47) segmentWrapper = 'image-png';
                else if (ascii.slice(0, 4) === 'RIFF' && ascii.slice(8, 12) === 'WEBP') segmentWrapper = 'image-webp';
                else if (lead[0] === 0xff && lead[1] === 0xd8) segmentWrapper = 'image-jpeg';
                else if (lead[0] === 0x47) segmentWrapper = 'mpegts';
                else if (ascii.slice(4, 8) === 'ftyp') segmentWrapper = 'fmp4';
              }
            }
          } catch {
            // Wrapper detection is best-effort
          }
        }

        if (segmentBytes > 0) {
          estimatedBps = Math.round((segmentBytes * 8) / hls.sampleSegmentDuration);
        }

        return {
          ok: true,
          bitrateBps: estimatedBps,
          width: 0,
          height: 0,
          kind: 'hls-media',
          estimated: estimatedBps > 0,
          segmentWrapper,
          manifestUrl: finalUrl,
          responseStatus: res.status,
          contentType,
        };
      }
    }

    if (text.includes('<MPD') || /\.mpd(\?|$)/i.test(finalUrl)) {
      const dash = parseDashManifest(text);
      if (dash.type === 'dash') {
        return {
          ok: true,
          bitrateBps: dash.maxBandwidth,
          width: dash.width,
          height: dash.height,
          kind: 'dash',
          estimated: false,
          manifestUrl: finalUrl,
          responseStatus: res.status,
          contentType,
        };
      }
    }

    return {
      ok: false,
      bitrateBps: 0,
      width: 0,
      height: 0,
      kind: 'unknown',
      error: 'Response was not recognized as a valid HLS or DASH manifest.',
      responseStatus: res.status,
      finalUrl,
      contentType,
    };
  } catch (err) {
    return {
      ok: false,
      bitrateBps: 0,
      width: 0,
      height: 0,
      kind: 'error',
      error: controller.signal.aborted ? `Timed out after ${timeoutMs}ms` : (err.message || String(err)),
      failureType: controller.signal.aborted ? 'timeout' : 'network-error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pick the best probed stream candidate:
 * 1. Healthy/playable over failed
 * 2. Highest bitrateBps
 * 3. Highest pixel area (width * height)
 * 4. Fastest probe latency
 *
 * @param {Array<{
 *   index: number,
 *   ok: boolean,
 *   bitrateBps?: number,
 *   width?: number,
 *   height?: number,
 *   elapsedMs?: number,
 * }>} results
 */
function pickBestBitrateResult(results) {
  if (!Array.isArray(results) || results.length === 0) return null;

  const sorted = [...results].sort((a, b) => {
    if (Boolean(a.ok) !== Boolean(b.ok)) {
      return a.ok ? -1 : 1;
    }
    const bwDiff = (b.bitrateBps || 0) - (a.bitrateBps || 0);
    if (bwDiff !== 0) return bwDiff;

    const areaA = (a.width || 0) * (a.height || 0);
    const areaB = (b.width || 0) * (b.height || 0);
    if (areaB !== areaA) return areaB - areaA;

    return (a.elapsedMs || Infinity) - (b.elapsedMs || Infinity);
  });

  return sorted[0];
}

/**
 * Extract a clean website hostname (without leading "www.") from an HTTP(S) URL.
 */
function extractWebsiteHost(rawUrl, fallback = 'stream') {
  const input = String(rawUrl || '').trim();
  if (input) {
    try {
      const host = new URL(input).hostname.replace(/^www\./i, '').toLowerCase();
      if (host && host !== 'localhost' && host !== '127.0.0.1') {
        return host;
      }
    } catch {
      // Fall through if rawUrl is not a full URL
    }
    const bareMatch = input.match(/^(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i);
    if (bareMatch) {
      return bareMatch[1].toLowerCase();
    }
  }
  return fallback;
}

/**
 * Assign concise names ("[website].com 1, 2, 3, ...") to a list of stream/iframe
 * candidates, numbering sequentially per website host whenever multiple items share a host.
 */
function assignShortStreamNames(items, defaultSourceUrl = '') {
  if (!Array.isArray(items) || items.length === 0) return [];

  const resolvedHosts = items.map((item) => {
    const sourceCandidate = item?.rawInput || item?.sourceUrl || defaultSourceUrl || '';
    const embedCandidate = item?.embedUrl || item?.url || '';
    const fallback = (item?.hostname || item?.siteName || 'stream').replace(/^www\./i, '').toLowerCase();
    const primary = extractWebsiteHost(sourceCandidate, '');
    if (primary) return primary;
    const secondary = extractWebsiteHost(embedCandidate, '');
    return secondary || fallback || 'stream';
  });

  const totals = new Map();
  for (const host of resolvedHosts) {
    totals.set(host, (totals.get(host) || 0) + 1);
  }

  const seen = new Map();
  return items.map((item, idx) => {
    const host = resolvedHosts[idx];
    const countForHost = totals.get(host) || 1;
    const nextIndex = (seen.get(host) || 0) + 1;
    seen.set(host, nextIndex);
    const shortTitle = countForHost > 1 ? `${host} ${nextIndex}` : host;
    return {
      ...item,
      websiteHost: host,
      shortTitle,
    };
  });
}

module.exports = {
  parseHlsManifest,
  parseDashManifest,
  formatBitrate,
  measureManifestBitrate,
  pickBestBitrateResult,
  extractWebsiteHost,
  assignShortStreamNames,
};
