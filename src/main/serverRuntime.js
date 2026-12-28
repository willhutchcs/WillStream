'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { LocalApiServer } = require('./apiServer');
const { HlsProxyManager, getLanUrls } = require('../core/hlsProxy');
const { getAccessUrls } = require('../core/networkUrls');
const { createTvHandlers } = require('./tvServer');

function resolveHlsJsPath(appRoot) {
  const candidates = [path.join(appRoot, 'node_modules', 'hls.js', 'dist', 'hls.min.js')];
  try {
    candidates.push(path.join(path.dirname(require.resolve('hls.js')), 'hls.min.js'));
  } catch {
    // Ignore module resolution errors and rely on the app root path.
  }
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch {
      return false;
    }
  }) || '';
}

function resolveDashJsPath(appRoot) {
  const candidates = [
    path.join(appRoot, 'node_modules', 'dashjs', 'dist', 'modern', 'umd', 'dash.all.min.js'),
    path.join(appRoot, 'node_modules', 'dashjs', 'dist', 'legacy', 'umd', 'dash.all.min.js'),
  ];
  try {
    const pkg = require.resolve('dashjs/package.json');
    const base = path.dirname(pkg);
    candidates.unshift(
      path.join(base, 'dist', 'modern', 'umd', 'dash.all.min.js'),
      path.join(base, 'dist', 'legacy', 'umd', 'dash.all.min.js')
    );
  } catch {
    // Ignore module resolution errors and rely on the app root path.
  }
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch {
      return false;
    }
  }) || '';
}

function normalizeServerHost(rawHost) {
  return String(rawHost || '0.0.0.0').trim() === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0';
}

function isWebAppPairingRequired(webAppSettings) {
  if (!webAppSettings) return true;
  if (webAppSettings.requirePairing === false) return false;
  return normalizeServerHost(webAppSettings.host) !== '127.0.0.1';
}

function normalizeAllowedOrigins(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
  return String(value || '').split(/[\r\n,]+/).map((item) => item.trim()).filter(Boolean);
}

/**
 * Owns the desktop server lifecycle (External API, TV Server, Web App) and the
 * shared HLS proxy manager. Kept independent from Electron window/view code so
 * both the desktop app and tests can exercise it.
 */
function createServerRuntime(options) {
  const {
    appRoot,
    userDataDir = '',
    isTvServer = false,
    isSmokeTest = false,
    getSettings,
    getAdBlocker,
    getWillblockClassifier,
    nativeImage,
    findAndProbe,
    streamHistory,
    listSources,
    saveSource,
    deleteSource,
    createApiHandlers,
    pairingStore = null,
    logger = null,
  } = options;

  let hlsProxyManager = null;
  let apiServer = null;
  let tvServerInstance = null;
  let webAppInstance = null;
  let tvRuntimeStatus = { running: false, host: '0.0.0.0', port: 17846, authRequired: false, error: '' };
  let webAppRuntimeStatus = { running: false, host: '0.0.0.0', port: 17847, authRequired: false, pairingRequired: true, error: '' };
  let apiRuntimeStatus = { running: false, port: 0, error: '' };

  function getProxyManager() {
    if (!hlsProxyManager) {
      hlsProxyManager = new HlsProxyManager({
        adBlocker: getAdBlocker(),
        fetchImpl: (url, init) => options.streamFetch(url, init),
      });
    } else {
      hlsProxyManager.setAdBlocker(getAdBlocker());
    }
    return hlsProxyManager;
  }

  function buildTvServerHandlers(getAllowWillblock = () => true, modeOverride = '') {
    const baseHandlers = createTvHandlers({
      appRoot,
      userDataDir,
      proxyManager: getProxyManager(),
      adBlocker: getAdBlocker(),
      willblockClassifier: getWillblockClassifier(),
      nativeImage,
      findAndProbe,
      streamHistory,
      mode: modeOverride || (isTvServer ? 'electron-tv-server' : 'electron-desktop-server'),
      getSettings,
      getWillblockThreshold: () => {
        const settings = getSettings();
        return typeof settings?.willblockConfidenceThreshold === 'number'
          ? settings.willblockConfidenceThreshold
          : 0.6;
      },
      listSources,
      saveSource,
      deleteSource,
    });
    return {
      ...baseHandlers,
      tvWillblockClassify: async (payload) => {
        if (!getAllowWillblock()) {
          return { ok: false, error: 'Remote Willblock classification is disabled in TV Server settings.' };
        }
        return baseHandlers.tvWillblockClassify(payload);
      },
    };
  }

  function getTvServerStatusSnapshot() {
    const running = Boolean(tvServerInstance && tvServerInstance.server);
    const host = running ? tvServerInstance.host : (tvRuntimeStatus.host || '0.0.0.0');
    const port = running ? tvServerInstance.port : (tvRuntimeStatus.port || 0);
    const lanUrls = running
      ? (host === '0.0.0.0' ? getLanUrls(port) : [`http://127.0.0.1:${port}`])
      : [];
    return {
      running,
      host,
      port,
      lanUrls,
      authRequired: running ? Boolean(tvServerInstance.token) : Boolean(tvRuntimeStatus.authRequired),
      activeProxySessions: hlsProxyManager ? hlsProxyManager.getActiveCount() : 0,
      sseClients: running ? tvServerInstance.sseClients.size : 0,
      hasWillblock: Boolean(options.getWillblockModelPath?.()),
      hasBrowserExtractor: true,
      hasThumbnailer: true,
      error: tvRuntimeStatus.error || '',
    };
  }

  function getWebAppStatusSnapshot() {
    const running = Boolean(webAppInstance && webAppInstance.server);
    const host = running ? webAppInstance.host : (webAppRuntimeStatus.host || '0.0.0.0');
    const port = running ? webAppInstance.port : (webAppRuntimeStatus.port || 0);
    const access = port ? getAccessUrls(port) : null;
    const loopbackOnly = host === '127.0.0.1';
    const localEntry = access?.urls?.find((entry) => entry.kind === 'local') || null;
    const urls = port
      ? (loopbackOnly
        ? (localEntry ? [localEntry] : [{ url: `http://127.0.0.1:${port}`, kind: 'local', label: 'This device' }])
        : access.urls)
      : [];
    const pairingRequired = running
      ? Boolean(webAppRuntimeStatus.pairingRequired)
      : Boolean(webAppRuntimeStatus.pairingRequired);
    const tokenSet = running ? Boolean(webAppInstance.token) : Boolean(webAppRuntimeStatus.tokenSet);
    return {
      running,
      host,
      port,
      localUrl: port ? `http://127.0.0.1:${port}` : '',
      lanUrls: running && !loopbackOnly ? access.lanUrls : [],
      tailscaleUrls: running && !loopbackOnly ? access.tailscaleUrls : [],
      urls: running ? urls : [],
      loopbackOnly,
      authRequired: Boolean(tokenSet || pairingRequired),
      tokenRequired: tokenSet,
      requirePairing: Boolean(webAppRuntimeStatus.requirePairing),
      pairingRequired,
      pairedDeviceCount: pairingStore ? pairingStore.listDevices().length : 0,
      activeProxySessions: hlsProxyManager ? hlsProxyManager.getActiveCount() : 0,
      sseClients: running ? webAppInstance.sseClients.size : 0,
      error: webAppRuntimeStatus.error || '',
    };
  }

  async function syncTvServer(tvSettings) {
    if (tvServerInstance) {
      await tvServerInstance.stop();
      tvServerInstance = null;
    }
    const shouldRun = Boolean(isTvServer || (tvSettings && tvSettings.enabled));
    if (!shouldRun) {
      tvRuntimeStatus = {
        running: false,
        host: tvSettings?.host === '127.0.0.1' ? '127.0.0.1' : (tvSettings?.host || '0.0.0.0'),
        port: Number(tvSettings?.port) || 17846,
        authRequired: Boolean(tvSettings?.token),
        error: '',
      };
      return getTvServerStatusSnapshot();
    }
    const targetHost = isTvServer
      ? (process.env.WILLSTREAM_HOST || '0.0.0.0')
      : normalizeServerHost(tvSettings?.host);
    const targetPort = isSmokeTest
      ? 0
      : Number(isTvServer ? (process.env.WILLSTREAM_PORT || tvSettings?.port || 17846) : (tvSettings?.port || 17846));
    const targetToken = String(isTvServer ? (process.env.WILLSTREAM_TOKEN ?? tvSettings?.token ?? '') : (tvSettings?.token ?? '')).trim();
    const handlers = buildTvServerHandlers(() => {
      const settings = getSettings();
      return settings?.tvServer?.allowWillblockClassify !== false;
    });
    tvServerInstance = new LocalApiServer({
      host: targetHost,
      port: targetPort,
      token: targetToken,
      handlers,
    });
    try {
      const boundPort = await tvServerInstance.start(targetPort, targetHost);
      tvRuntimeStatus = {
        running: true,
        host: targetHost,
        port: boundPort,
        authRequired: Boolean(targetToken),
        error: '',
      };
      logger?.info('server.tv_started', { host: targetHost, port: boundPort, auth: Boolean(targetToken) });
    } catch (err) {
      tvServerInstance = null;
      tvRuntimeStatus = {
        running: false,
        host: targetHost,
        port: targetPort,
        authRequired: Boolean(targetToken),
        error: err.code === 'EADDRINUSE'
          ? `Port ${targetPort} is already in use.`
          : (err.message || String(err)),
      };
      logger?.error('server.tv_start_failed', { host: targetHost, port: targetPort, error: tvRuntimeStatus.error });
    }
    return getTvServerStatusSnapshot();
  }

  async function syncWebAppServer(webAppSettings) {
    if (webAppInstance) {
      await webAppInstance.stop();
      webAppInstance = null;
    }
    const requirePairing = webAppSettings?.requirePairing !== false;
    const shouldRun = Boolean(!isTvServer && webAppSettings && webAppSettings.enabled);
    if (!shouldRun) {
      webAppRuntimeStatus = {
        running: false,
        host: normalizeServerHost(webAppSettings?.host),
        port: Number(webAppSettings?.port) || 17847,
        authRequired: Boolean(webAppSettings?.token),
        tokenSet: Boolean(webAppSettings?.token),
        requirePairing,
        pairingRequired: isWebAppPairingRequired(webAppSettings),
        error: '',
      };
      return getWebAppStatusSnapshot();
    }
    const targetHost = normalizeServerHost(webAppSettings?.host);
    const requestedPort = isSmokeTest ? 0 : (Number(webAppSettings?.port) || 17847);
    const targetToken = String(webAppSettings?.token || '').trim();
    const pairingRequired = isWebAppPairingRequired(webAppSettings);
    const baseTvHandlers = buildTvServerHandlers(() => false, 'electron-web-app');
    const handlers = {
      ...baseTvHandlers,
      pairDevice: pairingStore
        ? (payload) => pairingStore.pairDevice(payload)
        : undefined,
      authOptions: () => ({
        pairingRequired,
        tokenRequired: Boolean(targetToken),
        pairedDevices: pairingStore ? pairingStore.listDevices().length : 0,
      }),
    };
    const staticFiles = {};
    const hlsJsPath = resolveHlsJsPath(appRoot);
    if (hlsJsPath) staticFiles['/web/hls.min.js'] = hlsJsPath;
    const dashJsPath = resolveDashJsPath(appRoot);
    if (dashJsPath) staticFiles['/web/dash.all.min.js'] = dashJsPath;
    webAppInstance = new LocalApiServer({
      host: targetHost,
      port: requestedPort,
      token: targetToken,
      handlers,
      webAppDir: path.join(appRoot, 'src', 'webapp'),
      staticFiles,
      appName: 'willstream-web-app',
      pairingRequired: () => pairingRequired,
      verifyAuthToken: pairingStore
        ? (token) => pairingStore.verifyToken(token)
        : null,
    });
    try {
      const boundPort = await webAppInstance.start(requestedPort, targetHost);
      webAppRuntimeStatus = {
        running: true,
        host: targetHost,
        port: boundPort,
        authRequired: Boolean(targetToken || pairingRequired),
        tokenSet: Boolean(targetToken),
        requirePairing,
        pairingRequired,
        error: '',
      };
      logger?.info('server.webapp_started', {
        host: targetHost,
        port: boundPort,
        pairingRequired,
        tokenAuth: Boolean(targetToken),
      });
    } catch (err) {
      webAppInstance = null;
      webAppRuntimeStatus = {
        running: false,
        host: targetHost,
        port: requestedPort,
        authRequired: Boolean(targetToken || pairingRequired),
        tokenSet: Boolean(targetToken),
        requirePairing,
        pairingRequired,
        error: err.code === 'EADDRINUSE'
          ? `Port ${requestedPort} is already in use.`
          : (err.message || String(err)),
      };
      logger?.error('server.webapp_start_failed', {
        host: targetHost,
        port: requestedPort,
        error: webAppRuntimeStatus.error,
      });
    }
    return getWebAppStatusSnapshot();
  }

  async function syncApiServer(apiSettings) {
    if (apiServer) {
      await apiServer.stop();
      apiServer = null;
    }
    if (!isTvServer && (!apiSettings || apiSettings.enabled === false)) {
      apiRuntimeStatus = { running: false, port: 0, host: '127.0.0.1', error: '' };
      return apiRuntimeStatus;
    }
    const targetHost = isTvServer
      ? (process.env.WILLSTREAM_HOST || '0.0.0.0')
      : (String(apiSettings?.host || '127.0.0.1').trim() || '127.0.0.1');
    const targetPort = isSmokeTest
      ? 0
      : Number(process.env.WILLSTREAM_PORT || apiSettings?.port) || 17845;
    const targetToken = String(process.env.WILLSTREAM_TOKEN ?? apiSettings?.token ?? '').trim();
    const tvHandlers = buildTvServerHandlers(() => true, isTvServer ? 'electron-tv-server' : 'electron-desktop');
    const handlers = createApiHandlers
      ? createApiHandlers({ runtime: api, tvHandlers, mode: isTvServer ? 'electron-tv-server' : 'electron-desktop' })
      : tvHandlers;
    apiServer = new LocalApiServer({
      host: targetHost,
      port: targetPort,
      token: targetToken,
      handlers,
      corsOrigins: normalizeAllowedOrigins(apiSettings?.allowedOrigins),
    });
    try {
      const boundPort = await apiServer.start(targetPort, targetHost);
      apiRuntimeStatus = { running: true, port: boundPort, host: targetHost, error: '' };
      logger?.info('server.api_started', { host: targetHost, port: boundPort });
    } catch (err) {
      apiServer = null;
      apiRuntimeStatus = { running: false, port: 0, host: targetHost, error: err.message || String(err) };
      logger?.error('server.api_start_failed', { host: targetHost, port: targetPort, error: apiRuntimeStatus.error });
    }
    return apiRuntimeStatus;
  }

  function broadcastClutch(payload) {
    if (apiServer) apiServer.broadcastEvent('clutch', payload);
    const settings = getSettings();
    const tvCfg = settings?.tvServer || null;
    if (tvServerInstance && (!tvCfg || tvCfg.autoBroadcastClutch !== false)) {
      tvServerInstance.broadcastEvent('clutch', payload);
    }
    if (webAppInstance) webAppInstance.broadcastEvent('clutch', payload);
  }

  async function stopAll() {
    if (apiServer) {
      await apiServer.stop().catch(() => {});
      apiServer = null;
    }
    if (tvServerInstance) {
      await tvServerInstance.stop().catch(() => {});
      tvServerInstance = null;
    }
    if (webAppInstance) {
      await webAppInstance.stop().catch(() => {});
      webAppInstance = null;
    }
  }

  const api = {
    getProxyManager,
    getApiServer: () => apiServer,
    getTvServerInstance: () => tvServerInstance,
    getWebAppInstance: () => webAppInstance,
    getApiRuntimeStatus: () => apiRuntimeStatus,
    getTvServerStatusSnapshot,
    getWebAppStatusSnapshot,
    syncTvServer,
    syncWebAppServer,
    syncApiServer,
    broadcastClutch,
    stopAll,
    buildTvServerHandlers,
  };
  return api;
}

module.exports = {
  createServerRuntime,
  resolveHlsJsPath,
  resolveDashJsPath,
  normalizeServerHost,
  isWebAppPairingRequired,
  normalizeAllowedOrigins,
};
