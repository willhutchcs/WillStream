'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getScoreboard } = require('../core/scoreboardClient');
const { isClutchGame, getClutchPhase, parseClockSeconds } = require('../core/clutchDetector');
const { HlsProxyManager, getLanUrls } = require('../core/hlsProxy');
const {
  isNbaBroadcast,
  getCorrectedTrainingLabel,
  resolveWillblockAssets,
  resolveWillblockTrainingDir,
  saveWillblockTrainingSample,
  getWillblockTrainingStats,
} = require('../core/willblockClassifier');
const { parseKeywords, fetchAndScrapeSite } = require('../core/siteScraper');
const { fetchAndExtractIframes } = require('../core/iframeExtractor');
const { measureManifestBitrate, formatBitrate, assignShortStreamNames } = require('../core/bitrateProbe');
const { AdBlocker } = require('../core/adblock');
const { SourceFileStore } = require('../core/sourceFileStore');
const { LocalApiServer } = require('./apiServer');
const { SportsCatalog, StreamHistory, discoveryConcurrency } = require('../core/discovery');
const { sanitizeDiagnostic, appendStreamDiagnostic } = require('../core/streamDiagnostics');

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
};

function sanitizeAssetFilename(rawName) {
  const base = path.basename(String(rawName || ''));
  if (!base || base === '.' || base === '..') return '';
  return base;
}

function sendFileWithRange(req, res, filePath, contentType, cacheControl = 'public, max-age=86400') {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Asset not found.' }));
    return;
  }

  const total = stat.size;
  const rangeHeader = String(req.headers.range || '').trim();
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
      if (start >= 0 && start <= end && start < total) {
        res.writeHead(206, {
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Cache-Control': cacheControl,
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': String(total),
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
}

/**
 * Scan static HTML for direct HLS (.m3u8) or DASH (.mpd) URLs (used in pure-Node fallback).
 */
function extractDirectManifestUrls(html) {
  const source = String(html || '');
  const found = new Set();
  const re = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mpd)(?:\?[^\s"'<>\\]*)?/gi;
  let m;
  while ((m = re.exec(source)) !== null) {
    found.add(m[0].replace(/&amp;/g, '&'));
  }
  return Array.from(found);
}

/**
 * Build reusable `/api/tv/*` handlers shared between Electron `--tv-server` mode
 * and standalone pure-Node headless mode.
 */
function createTvHandlers(deps) {
  const {
    appRoot,
    userDataDir = '',
    proxyManager,
    adBlocker = null,
    willblockClassifier = null,
    nativeImage = null,
    findAndProbe = null,
    streamHistory = null,
    listSources = () => [],
    saveSource = null,
    deleteSource = null,
    mode = 'electron',
    getWillblockThreshold = () => 0.6,
    getSettings = () => ({}),
    onClutchPoll = null,
  } = deps;

  const willblockAssets = resolveWillblockAssets(appRoot);
  const loadingIconsDir = path.join(appRoot, 'loading_icons');
  const loadingSpinnerPicturesEnabled = () => {
    try {
      return !Boolean(getSettings()?.disableLoadingSpinnerPictures);
    } catch {
      return true;
    }
  };
  const thumbCache = new Map();
  const MAX_THUMB_CACHE = 24;

  function cacheThumbnail(key, buf, contentType) {
    if (thumbCache.size >= MAX_THUMB_CACHE) {
      const oldest = thumbCache.keys().next().value;
      if (oldest) thumbCache.delete(oldest);
    }
    thumbCache.set(key, { buf, contentType });
  }

  function serveOptimizedImage(req, res, filePath, maxDim) {
    const ext = path.extname(filePath).toLowerCase();
    const fallbackMime = MIME_BY_EXT[ext] || 'application/octet-stream';

    if (!nativeImage || ext === '.svg' || ext === '.gif') {
      sendFileWithRange(req, res, filePath, fallbackMime);
      return;
    }

    const cacheKey = `${filePath}:${maxDim}`;
    const cached = thumbCache.get(cacheKey);
    if (cached) {
      res.writeHead(200, {
        'Content-Type': cached.contentType,
        'Content-Length': String(cached.buf.length),
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(cached.buf);
      return;
    }

    try {
      const img = nativeImage.createFromPath(filePath);
      if (!img || img.isEmpty()) {
        sendFileWithRange(req, res, filePath, fallbackMime);
        return;
      }
      const size = img.getSize();
      let resized = img;
      if (size.width > maxDim || size.height > maxDim) {
        if (size.width >= size.height) {
          resized = img.resize({ width: maxDim, quality: 'good' });
        } else {
          resized = img.resize({ height: maxDim, quality: 'good' });
        }
      }
      // Encode as JPEG for dramatic size reduction over 10-14 MB PNGs (unless PNG alpha desired)
      const buf = ext === '.png' ? resized.toPNG() : resized.toJPEG(82);
      const outMime = ext === '.png' ? 'image/png' : 'image/jpeg';
      // If resized PNG is still huge (> 400 KB), serve JPEG instead for fast TV loading
      if (ext === '.png' && buf.length > 400 * 1024) {
        const jpgBuf = resized.toJPEG(82);
        cacheThumbnail(cacheKey, jpgBuf, 'image/jpeg');
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': String(jpgBuf.length),
          'Cache-Control': 'public, max-age=86400',
        });
        res.end(jpgBuf);
        return;
      }
      cacheThumbnail(cacheKey, buf, outMime);
      res.writeHead(200, {
        'Content-Type': outMime,
        'Content-Length': String(buf.length),
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(buf);
    } catch {
      sendFileWithRange(req, res, filePath, fallbackMime);
    }
  }

  async function computeClutchGames() {
    const [nbaRes, nflRes] = await Promise.all([
      getScoreboard(undefined, 'nba').catch(() => ({ ok: false, games: [] })),
      getScoreboard(undefined, 'nfl').catch(() => ({ ok: false, games: [] })),
    ]);

    const alerts = [];
    for (const [league, res] of [['nba', nbaRes], ['nfl', nflRes]]) {
      const games = Array.isArray(res?.games) ? res.games : [];
      for (const game of games) {
        if (!isClutchGame(game, league)) continue;
        alerts.push({
          league,
          phase: getClutchPhase(game),
          diff: Math.abs(Number(game.awayTeam?.score ?? 0) - Number(game.homeTeam?.score ?? 0)),
          secondsRemaining: parseClockSeconds(game.clock, game.statusLabel) ?? 9999,
          game,
        });
      }
    }

    alerts.sort((a, b) => {
      if (a.phase !== b.phase) return a.phase === 'ot' ? -1 : 1;
      if (a.diff !== b.diff) return a.diff - b.diff;
      return a.secondsRemaining - b.secondsRemaining;
    });

    return alerts;
  }

  async function resolveWithStaticFallback(body) {
    const rawKeywords = String(body?.keywords || '').trim();
    const keywords = parseKeywords(rawKeywords);
    if (keywords.length === 0) {
      return { ok: false, error: 'Missing keywords to search for.' };
    }

    const sources = listSources().filter((s) => s && s.enabled !== false && s.url);
    if (sources.length === 0) {
      return { ok: false, error: 'No enabled source websites configured in sources.txt.' };
    }

    const matchedPages = [];
    const siteErrors = [];
    let nextSite = 0;
    const workers = Array.from({ length: Math.min(discoveryConcurrency(), sources.length) }, async () => {
    while (nextSite < sources.length) {
      const site = sources[nextSite++];
      try {
        const res = await fetchAndScrapeSite(site.url, keywords, { adBlocker, cacheListing: true, timeoutMs: 3500 });
        if (res.matches?.length) {
          for (const m of res.matches) matchedPages.push({ ...m, siteName: site.name || site.url });
        } else if (res.detectedGate || res.blockedRedirect) {
          siteErrors.push(`${site.name}: ${res.detectedGate || res.blockedRedirect}`);
        }
      } catch (err) {
        siteErrors.push(`${site.name}: ${err.message || String(err)}`);
      }
    }});
    await Promise.all(workers);

    matchedPages.sort((a, b) => b.score - a.score);
    const results = [];
    const seenManifests = new Set();

    for (const page of matchedPages.slice(0, 6)) {
      const extracted = await fetchAndExtractIframes(page.url, { adBlocker }).catch(() => null);
      const urlsToCheck = [];
      if (extracted?.candidates?.length) {
        for (const c of extracted.candidates.slice(0, 3)) {
          urlsToCheck.push({ url: c.url, referer: page.url, title: `${page.title} (${c.hostname})` });
        }
      } else {
        urlsToCheck.push({ url: page.url, referer: page.sourceUrl || '', title: page.title });
      }

      for (const item of urlsToCheck) {
        const pageRes = await fetch(item.url, {
          headers: item.referer ? { Referer: item.referer } : {},
          signal: AbortSignal.timeout(5000),
        }).catch(() => null);
        if (!pageRes || !pageRes.ok) continue;
        const html = await pageRes.text().catch(() => '');
        const manifests = extractDirectManifestUrls(html);
        for (const mUrl of manifests) {
          if (seenManifests.has(mUrl)) continue;
          seenManifests.add(mUrl);
          const measured = await measureManifestBitrate(mUrl, {
            referer: item.url,
            origin: new URL(item.url).origin,
            timeoutMs: 5000,
          });
          if (measured.ok) {
            results.push({
              rawInput: page.url,
              embedUrl: item.url,
              manifestUrl: measured.manifestUrl || mUrl,
              referer: item.url,
              origin: new URL(item.url).origin,
              title: item.title,
              siteName: page.siteName,
              bitrateBps: measured.bitrateBps || 0,
              bitrateLabel: formatBitrate(measured.bitrateBps),
              width: measured.width || 0,
              height: measured.height || 0,
              kind: measured.kind || 'hls',
              ok: true,
            });
          }
        }
      }
    }

    if (results.length === 0) {
      return {
        ok: false,
        siteErrors,
        error:
          'No direct HLS/DASH manifests found in static mode. Run the full WillStream TV Server (npm run start:tv) for JS-rendered iframe probing.',
      };
    }

    results.sort((a, b) => (b.bitrateBps || 0) - (a.bitrateBps || 0));
    const named = assignShortStreamNames(results);
    return { ok: true, best: named[0], results: named, siteErrors };
  }

  function wrapCandidateWithProxy(cand, ctx, meta = {}) {
    const manifestUrl = cand.manifestUrl || '';
    const canProxy = /^https?:\/\//i.test(manifestUrl);
    if (!canProxy) {
      return {
        ...cand,
        playable: false,
        proxySessionId: '',
        proxyUrl: '',
      };
    }
    const referer = cand.manifestHeaders?.referer || cand.referer || cand.embedUrl || '';
    const origin = cand.manifestHeaders?.origin || '';
    const session = proxyManager.createSession({
      manifestUrl,
      referer,
      origin,
      title: cand.shortTitle || cand.title || '',
      league: meta.league || '',
      gameId: meta.gameId || '',
    });
    const relPath = proxyManager.buildProxyPath(session.id, manifestUrl, ctx.proxyToken || ctx.authToken || '');
    return {
      index: cand.index ?? 0,
      title: cand.shortTitle || cand.title || 'Stream',
      websiteHost: cand.websiteHost || cand.siteName || '',
      siteName: cand.siteName || '',
      bitrateBps: cand.bitrateBps || 0,
      bitrateLabel: cand.bitrateLabel || formatBitrate(cand.bitrateBps),
      width: cand.width || 0,
      height: cand.height || 0,
      kind: cand.kind || 'hls',
      playable: true,
      isNba: isNbaBroadcast({
        league: meta.league,
        gameId: meta.gameId,
        keywords: meta.keywords,
        label: cand.shortTitle || cand.title,
      }),
      manifestUrl,
      sourceUrl: new URL(cand.embedUrl || manifestUrl).origin,
      listingSourceUrl: new URL(cand.rawInput || cand.embedUrl || manifestUrl).origin,
      stability: cand.stability ?? null,
      referer,
      origin: session.origin,
      proxySessionId: session.id,
      proxyUrl: `${ctx.baseUrl}${relPath}`,
      proxyPath: relPath,
    };
  }

  return {
    tvHealth: ({ baseUrl }) => {
      let port = 0;
      try {
        port = Number(new URL(baseUrl).port) || 0;
      } catch {
        port = 0;
      }
      return {
        mode,
        hasWillblock: Boolean(willblockClassifier && willblockAssets.modelPath),
        hasBrowserExtractor: typeof findAndProbe === 'function',
        hasThumbnailer: Boolean(nativeImage),
        activeProxySessions: proxyManager.getActiveCount(),
        sourcesCount: listSources().filter((s) => s && s.enabled !== false).length,
        loadingSpinnerPicturesEnabled: loadingSpinnerPicturesEnabled(),
        lanUrls: port ? getLanUrls(port) : [],
      };
    },

    tvScoreboard: async ({ league, date, forceRefresh }) => {
      const normalizedLeague = String(league || 'nba').toLowerCase();
      return getScoreboard(date || undefined, normalizedLeague, {
        forceRefresh: Boolean(forceRefresh),
      });
    },

    tvClutch: async () => {
      const alerts = await computeClutchGames();
      if (typeof onClutchPoll === 'function') {
        onClutchPoll(alerts);
      }
      return { alerts, updatedAt: new Date().toISOString() };
    },

    tvResolve: async (body, ctx) => {
      const maxResults = Math.min(8, Math.max(1, Number(body?.maxResults) || 5));
      const rawRes = typeof findAndProbe === 'function'
        ? await findAndProbe({ ...(body || {}), fastMode: true, requireManifest: true })
        : await resolveWithStaticFallback(body || {});

      if (!rawRes || !rawRes.ok) {
        const error = rawRes?.error || 'No playable stream candidates found.';
        return {
          ok: false,
          error,
          siteErrors: rawRes?.siteErrors || [],
          diagnostics: sanitizeDiagnostic(rawRes?.diagnostics || {
            schemaVersion: 1,
            runId: `tv-resolve-${Date.now()}`,
            stage: 'tv-resolve',
            outcome: 'finder-failed',
            keywords: String(body?.keywords || ''),
            error,
            siteErrors: rawRes?.siteErrors || [],
          }),
        };
      }

      const meta = {
        league: String(body?.league || ''),
        gameId: String(body?.gameId || ''),
        keywords: String(body?.keywords || ''),
      };

      const rawList = Array.isArray(rawRes.results) && rawRes.results.length > 0
        ? rawRes.results
        : rawRes.best ? [rawRes.best] : [];

      const candidates = rawList
        .filter((c) => c && c.ok && c.manifestUrl)
        .slice(0, maxResults)
        .map((c) => wrapCandidateWithProxy(c, ctx, meta));

      if (candidates.length === 0) {
        return {
          ok: false,
          error: 'Streams were found, but none exposed a direct HLS/DASH manifest for Android TV playback.',
          diagnostics: sanitizeDiagnostic({
            ...(rawRes.diagnostics || {}),
            stage: 'tv-candidate-filter',
            outcome: 'no-direct-hls-dash-manifest',
            candidateCount: rawList.length,
            candidates: rawList.slice(0, 20).map((candidate) => ({
              title: candidate.shortTitle || candidate.title || '',
              siteName: candidate.siteName || '',
              kind: candidate.kind || '',
              ok: Boolean(candidate.ok),
              error: candidate.error || '',
              diagnostics: candidate.diagnostics || null,
            })),
          }),
        };
      }

      return {
        ok: true,
        best: candidates[0],
        candidates,
        isNba: candidates[0].isNba,
        sitesSearched: rawRes.sitesSearched || 0,
        matchedPagesCount: rawRes.matchedPagesCount || 0,
        siteErrors: rawRes.siteErrors || [],
        diagnostics: rawRes.diagnostics || null,
      };
    },

    tvReportDiagnostic: async ({ report }) => {
      if (report?.stage === 'playback-sample') {
        streamHistory?.record(report.sourceUrl, { playedMs: report.playedMs, bufferedMs: report.bufferedMs, failure: report.failure });
        if (report.listingSourceUrl && report.sourceUrl !== report.listingSourceUrl) {
          streamHistory?.record(report.listingSourceUrl, { playedMs: report.playedMs, bufferedMs: report.bufferedMs, failure: report.failure });
        }
        return { ok: true };
      }
      const safeReport = sanitizeDiagnostic({
        ...(report && typeof report === 'object' ? report : { report: String(report || '') }),
        client: 'android-tv',
        receivedAt: new Date().toISOString(),
      });
      await appendStreamDiagnostic(userDataDir, safeReport);
      return { ok: true };
    },

    tvCreateSession: async (body, ctx) => {
      const manifestUrl = String(body?.manifestUrl || body?.url || '').trim();
      if (!manifestUrl) {
        return { ok: false, error: 'Missing "manifestUrl" or "url".' };
      }
      const session = proxyManager.createSession({
        manifestUrl,
        referer: String(body?.referer || ''),
        origin: String(body?.origin || ''),
        title: String(body?.title || ''),
        league: String(body?.league || ''),
        gameId: String(body?.gameId || ''),
      });
      const relPath = proxyManager.buildProxyPath(session.id, session.manifestUrl, ctx.proxyToken || ctx.authToken || '');
      return {
        ok: true,
        sessionId: session.id,
        proxyUrl: `${ctx.baseUrl}${relPath}`,
        proxyPath: relPath,
        manifestUrl: session.manifestUrl,
      };
    },

    tvDeleteSession: (sid) => proxyManager.deleteSession(sid),

    tvProxy: (req, res, params) => proxyManager.handleProxyRequest(req, res, params),

    tvWillblockClassify: async ({ imageBuffer, threshold }) => {
      if (!willblockClassifier || !willblockAssets.modelPath) {
        return { ok: false, error: 'Willblock ONNX model is not loaded on this server.' };
      }
      if (!imageBuffer || imageBuffer.length === 0) {
        return { ok: false, error: 'Empty image payload.' };
      }
      if (!nativeImage) {
        return {
          ok: false,
          error: 'Server is running in pure-Node mode without JPEG decoder. Run `npm run start:tv` for Willblock inference.',
        };
      }

      const img = nativeImage.createFromBuffer(imageBuffer);
      if (!img || img.isEmpty()) {
        return { ok: false, error: 'Could not decode image buffer.' };
      }

      const desiredThreshold = typeof threshold === 'number' ? threshold : getWillblockThreshold();
      willblockClassifier.setThreshold(desiredThreshold);
      const pred = await willblockClassifier.classifyNativeImage(img);
      if (!pred) {
        return { ok: false, error: 'Failed to classify frame.' };
      }
      return { ok: true, ...pred };
    },

    tvWillblockMistake: async ({ imageBuffer, predictedLabel, slotLabel }) => {
      if (!imageBuffer || imageBuffer.length === 0) {
        return { ok: false, error: 'Empty screenshot image.' };
      }
      const trainingRoot = resolveWillblockTrainingDir(appRoot, userDataDir);
      const correctedLabel = getCorrectedTrainingLabel(predictedLabel);
      const saved = saveWillblockTrainingSample(trainingRoot, correctedLabel, imageBuffer, slotLabel || 'android-tv');
      return {
        ...saved,
        correctedLabel,
        stats: getWillblockTrainingStats(trainingRoot),
      };
    },

    tvListLoadingIcons: ({ baseUrl, authToken }) => {
      if (!loadingSpinnerPicturesEnabled()) return [];
      try {
        const entries = fs.readdirSync(loadingIconsDir, { withFileTypes: true });
        const tokenQs = authToken ? `?token=${encodeURIComponent(authToken)}` : '';
        return entries
          .filter((e) => e.isFile() && /\.(png|jpe?g|webp|gif|svg)$/i.test(e.name))
          .map((e) => `${baseUrl}/api/tv/assets/loading-icon/${encodeURIComponent(e.name)}${tokenQs}`);
      } catch {
        return [];
      }
    },

    tvServeLoadingIcon: (req, res, rawName) => {
      const safeName = sanitizeAssetFilename(rawName);
      if (!safeName) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid icon name.' }));
        return;
      }
      const fullPath = path.resolve(loadingIconsDir, safeName);
      if (!fullPath.startsWith(path.resolve(loadingIconsDir) + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden.' }));
        return;
      }
      serveOptimizedImage(req, res, fullPath, 512);
    },

    tvServeOverlay: (req, res) => {
      if (!willblockAssets.overlayPath) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Overlay image not found.' }));
        return;
      }
      serveOptimizedImage(req, res, willblockAssets.overlayPath, 1280);
    },

    tvServeMusic: (req, res) => {
      if (!willblockAssets.musicPath) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Willblock audio not found.' }));
        return;
      }
      const ext = path.extname(willblockAssets.musicPath).toLowerCase();
      sendFileWithRange(req, res, willblockAssets.musicPath, MIME_BY_EXT[ext] || 'audio/mpeg');
    },

    listSources,
    saveSource,
    deleteSource,
    computeClutchGames,
  };
}

/**
 * Pure-Node standalone headless server entry point (`node src/main/tvServer.js`).
 */
async function startStandaloneTvServer(options = {}) {
  const appRoot = options.appRoot || path.resolve(__dirname, '../..');
  const host = options.host || process.env.WILLSTREAM_HOST || '0.0.0.0';
  const port = Number.isInteger(options.port)
    ? options.port
    : Number(process.env.WILLSTREAM_PORT || 17845);
  const token = String(options.token ?? process.env.WILLSTREAM_TOKEN ?? '').trim();

  const sourceStore = new SourceFileStore(path.join(appRoot, 'sources.txt'));
  const dataDir = path.join(appRoot, '.tv-server-data');
  const { PresetStore } = require('../core/presetStore');
  const presetStore = new PresetStore(dataDir);
  const catalog = new SportsCatalog(dataDir);
  const history = new StreamHistory(dataDir);
  const refreshCatalog = () => catalog.refresh().catch(() => {});
  refreshCatalog();
  const catalogTimer = setInterval(refreshCatalog, 30 * 60000);
  catalogTimer.unref();
  const adBlocker = new AdBlocker({ useBuiltin: true });
  const proxyManager = new HlsProxyManager({ adBlocker });

  const handlers = createTvHandlers({
    appRoot,
    userDataDir: dataDir,
    streamHistory: history,
    proxyManager,
    adBlocker,
    mode: 'node-headless',
    getSettings: () => presetStore.getSettings(),
    listSources: () => catalog.merge(sourceStore.listSources()),
    saveSource: (body) => {
      const saved = sourceStore.saveSource(body || {});
      return { ok: true, saved, sources: sourceStore.listSources() };
    },
    deleteSource: (id) => ({
      deleted: sourceStore.deleteSource(id),
      sources: sourceStore.listSources(),
    }),
  });

  const server = new LocalApiServer({ host, port, token, handlers });
  const boundPort = await server.start(port, host);

  // Periodically broadcast clutch alerts to connected Android TV clients
  const clutchTimer = setInterval(async () => {
    try {
      const alerts = await handlers.computeClutchGames();
      if (server.sseClients.size > 0) {
        server.broadcastEvent('clutch', { alerts, updatedAt: new Date().toISOString() });
      }
    } catch {
      // Ignore transient scoreboard network errors
    }
  }, 30_000);
  clutchTimer.unref?.();

  return {
    server,
    port: boundPort,
    host,
    lanUrls: getLanUrls(boundPort),
    stop: async () => {
      clearInterval(catalogTimer);
      history.flush();
      clearInterval(clutchTimer);
      await server.stop();
    },
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const port = Number(getArg('--port', process.env.WILLSTREAM_PORT || '17845'));
  const host = getArg('--host', process.env.WILLSTREAM_HOST || '0.0.0.0');
  const token = getArg('--token', process.env.WILLSTREAM_TOKEN || '');

  startStandaloneTvServer({ port, host, token })
    .then(({ port: boundPort, host: boundHost, lanUrls }) => {
      console.log(`WillStream TV Server (headless Node) listening on http://${boundHost}:${boundPort}`);
      if (lanUrls.length > 0) {
        console.log('Connect your Android TV app to one of:');
        for (const u of lanUrls) console.log(`  ${u}`);
      }
      if (!token) {
        console.log('Auth: open (set --token <secret> or WILLSTREAM_TOKEN to protect endpoints)');
      }
    })
    .catch((err) => {
      console.error('Failed to start WillStream TV Server:', err);
      process.exit(1);
    });
}

module.exports = {
  createTvHandlers,
  startStandaloneTvServer,
  extractDirectManifestUrls,
  sendFileWithRange,
};
