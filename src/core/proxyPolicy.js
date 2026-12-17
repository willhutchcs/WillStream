'use strict';

const SUPPORTED_SCHEMES = new Set(['socks5', 'socks5h', 'socks4', 'http', 'https']);

/**
 * Parse and validate a user-entered proxy URL for Electron session.setProxy().
 * Supports socks5://, socks5h://, socks4://, http://, https://, with optional user:pass@.
 * Bare "host:port" values default to socks5://.
 *
 * @param {string} rawUrl
 * @returns {{
 *   scheme: string,
 *   electronScheme: string,
 *   host: string,
 *   port: number,
 *   proxyRules: string,
 *   username: string,
 *   password: string,
 * }}
 */
function parseProxyUrl(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a proxy URL (for example, socks5://127.0.0.1:1080).');
  }

  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `socks5://${trimmed}`;

  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Invalid proxy URL format. Expected scheme://host:port (e.g. socks5://127.0.0.1:1080).');
  }

  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (!SUPPORTED_SCHEMES.has(scheme)) {
    throw new Error(`Unsupported proxy scheme "${scheme}". Use socks5, socks4, http, or https.`);
  }

  if (!parsed.hostname) {
    throw new Error('Proxy URL is missing a hostname or IP address.');
  }

  const defaultPort = scheme === 'https' ? 443 : scheme === 'http' ? 8080 : 1080;
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Proxy port must be between 1 and 65535.');
  }

  // Electron expects socks5:// (Chromium routes DNS over SOCKS5 automatically)
  const electronScheme = scheme === 'socks5h' ? 'socks5' : scheme;
  const hostPart = parsed.hostname.includes(':') ? `[${parsed.hostname}]` : parsed.hostname;

  return {
    scheme,
    electronScheme,
    host: parsed.hostname,
    port,
    proxyRules: `${electronScheme}://${hostPart}:${port}`,
    username: parsed.username ? decodeURIComponent(parsed.username) : '',
    password: parsed.password ? decodeURIComponent(parsed.password) : '',
  };
}

/**
 * Build Electron's session.setProxy() configuration and auth credentials from proxy settings.
 *
 * @param {{
 *   enabled?: boolean,
 *   url?: string,
 *   username?: string,
 *   password?: string,
 *   bypassLocal?: boolean,
 * }} proxySettings
 * @returns {{
 *   config: { mode: 'direct' | 'fixed_servers', proxyRules?: string, proxyBypassRules?: string },
 *   auth: { username: string, password: string } | null,
 * }}
 */
function buildElectronProxyConfig(proxySettings = {}) {
  if (!proxySettings.enabled) {
    return {
      config: { mode: 'direct' },
      auth: null,
    };
  }

  const parsed = parseProxyUrl(proxySettings.url || '');
  const username = (proxySettings.username || parsed.username || '').trim();
  const password = proxySettings.password || parsed.password || '';

  return {
    config: {
      mode: 'fixed_servers',
      proxyRules: parsed.proxyRules,
      proxyBypassRules: proxySettings.bypassLocal !== false ? '<local>' : '',
    },
    auth: username || password ? { username, password } : null,
  };
}

module.exports = {
  SUPPORTED_SCHEMES,
  parseProxyUrl,
  buildElectronProxyConfig,
};
