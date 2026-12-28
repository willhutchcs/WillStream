'use strict';

const fs = require('node:fs');
const path = require('node:path');

class ProviderHealth {
  constructor({ filePath = '', failureThreshold = 3, cooldownMs = 5 * 60 * 1000, now = () => Date.now() } = {}) {
    this.filePath = filePath;
    this.failureThreshold = Math.max(1, Number(failureThreshold) || 3);
    this.cooldownMs = Math.max(1000, Number(cooldownMs) || 5 * 60 * 1000);
    this.now = now;
    this.rows = {};
    this._load();
  }

  _load() {
    if (!this.filePath) return;
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (parsed && typeof parsed === 'object') this.rows = parsed;
      }
    } catch {
      this.rows = {};
    }
  }

  flush() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.rows), 'utf8');
    } catch {
      // Health persistence must not interrupt discovery.
    }
  }

  _row(key) {
    if (!this.rows[key]) {
      this.rows[key] = {
        success: 0,
        failure: 0,
        consecutiveFailures: 0,
        openUntil: 0,
        lastLatencyMs: 0,
        lastError: '',
        updatedAt: 0,
      };
    }
    return this.rows[key];
  }

  recordSuccess(key, { latencyMs = 0 } = {}) {
    const row = this._row(String(key));
    row.success += 1;
    row.consecutiveFailures = 0;
    row.openUntil = 0;
    row.lastError = '';
    if (Number.isFinite(Number(latencyMs)) && Number(latencyMs) > 0) {
      row.lastLatencyMs = row.lastLatencyMs
        ? Math.round(row.lastLatencyMs * 0.7 + Number(latencyMs) * 0.3)
        : Math.round(Number(latencyMs));
    }
    row.updatedAt = this.now();
    this.flush();
    return this.getState(key);
  }

  recordFailure(key, { error = '' } = {}) {
    const row = this._row(String(key));
    row.failure += 1;
    row.consecutiveFailures += 1;
    row.lastError = String(error || '').slice(0, 200);
    if (row.consecutiveFailures >= this.failureThreshold) {
      row.openUntil = this.now() + this.cooldownMs;
    }
    row.updatedAt = this.now();
    this.flush();
    return this.getState(key);
  }

  isCircuitOpen(key, now = this.now()) {
    const row = this.rows[String(key)];
    return Boolean(row && row.openUntil && row.openUntil > now);
  }

  getState(key) {
    const row = this.rows[String(key)] || {};
    const success = Number(row.success) || 0;
    const failure = Number(row.failure) || 0;
    const total = success + failure;
    const baseRate = total > 0 ? success / total : 0.5;
    const latencyAllowance = row.lastLatencyMs > 0 ? 1 / (1 + row.lastLatencyMs / 8000) : 1;
    return {
      success,
      failure,
      consecutiveFailures: Number(row.consecutiveFailures) || 0,
      openUntil: Number(row.openUntil) || 0,
      lastLatencyMs: Number(row.lastLatencyMs) || 0,
      lastError: row.lastError || '',
      score: Math.round((baseRate * 0.85 + latencyAllowance * 0.15) * 1000) / 1000,
    };
  }

  score(key) {
    return this.getState(key).score;
  }
}

class ProviderRegistry {
  constructor({ health = new ProviderHealth() } = {}) {
    this.health = health;
    this.providers = [];
  }

  register(provider) {
    if (!provider || !provider.id || typeof provider.search !== 'function') {
      throw new Error('Provider requires an id and search() function.');
    }
    this.providers.push(provider);
    return this;
  }

  providerFor(site) {
    return this.providers.find((provider) => {
      try {
        return typeof provider.matches === 'function' ? provider.matches(site) : true;
      } catch {
        return false;
      }
    }) || null;
  }

  async searchSite(site, keywords, context = {}) {
    const provider = this.providerFor(site);
    const key = site.id || site.url || site.name;
    if (!provider) {
      return { provider: '', matches: [], siteErrors: [`${site.name || site.url}: no provider adapter available.`] };
    }
    const now = context.now ? context.now() : Date.now();
    if (this.health.isCircuitOpen(key, now)) {
      return {
        provider: provider.id,
        skipped: true,
        circuitOpen: true,
        matches: [],
        outcomes: [{
          stage: 'site-search',
          site: site.name,
          outcome: 'circuit-open',
          retryAfterMs: Math.max(0, this.health.getState(key).openUntil - now),
        }],
        siteErrors: [],
      };
    }
    const start = Date.now();
    try {
      const result = await provider.search({ site, keywords, ...context });
      const failure = result?.requestFailed || result?.detectedGate || result?.blockedRedirect;
      if (failure) {
        this.health.recordFailure(key, { error: result.detectedGate || result.blockedRedirect || result.error || 'provider-error' });
      } else {
        this.health.recordSuccess(key, { latencyMs: Date.now() - start });
      }
      return {
        provider: provider.id,
        matches: Array.isArray(result?.matches) ? result.matches : [],
        siteErrors: Array.isArray(result?.siteErrors) ? result.siteErrors : [],
        detectedGate: result?.detectedGate || '',
        blockedRedirect: result?.blockedRedirect || '',
        outcome: result?.outcome || '',
        outcomes: Array.isArray(result?.outcomes) ? result.outcomes : [],
        httpStatus: result?.httpStatus || null,
        requestFailed: Boolean(result?.requestFailed),
      };
    } catch (err) {
      const message = err?.message || String(err);
      this.health.recordFailure(key, { error: message });
      return {
        provider: provider.id,
        matches: [],
        outcomes: [{ stage: 'site-search', site: site.name, outcome: 'request-failed', error: message }],
        siteErrors: [`${site.name || site.url}: ${message}`],
        requestFailed: true,
        error: message,
      };
    }
  }
}

function createDefaultProviders(deps) {
  const {
    isSports4u,
    searchSports4uEvents,
    fetchAndScrapeSite,
    searchJsonStreamCatalog,
    scrapeSiteWithBrowser,
    withDiscoverySlot,
    adBlocker,
  } = deps;
  const sessionFetch = (streamSession) => (url, init) => streamSession.fetch(url, init);

  return [
    {
      id: 'sports4u-api',
      matches: (site) => Boolean(isSports4u(site?.url)),
      async search({ site, keywords, streamSession }) {
        const matches = await withDiscoverySlot(() => (
          searchSports4uEvents(site.url, keywords, sessionFetch(streamSession))
        ));
        return {
          matches: Array.isArray(matches) ? matches : [],
          outcomes: [{
            stage: 'site-search',
            site: site.name,
            outcome: matches.length ? 'matches-found' : 'no-matches',
            matchCount: matches.length,
            method: 'sports4u-api',
          }],
        };
      },
    },
    {
      id: 'site-scraper',
      matches: () => true,
      async search({ site, keywords, fastMode = false, batch = false, streamSession }) {
        const outcomes = [];
        const fetchImpl = sessionFetch(streamSession);
        const staticRes = await withDiscoverySlot(() => fetchAndScrapeSite(site.url, keywords, {
          adBlocker,
          timeoutMs: fastMode ? 3500 : undefined,
          cacheListing: true,
          fetchImpl,
        }));
        if (staticRes.blockedRedirect || staticRes.detectedGate) {
          outcomes.push({
            stage: 'site-search',
            site: site.name,
            outcome: staticRes.blockedRedirect ? 'redirect-blocked' : 'anti-bot-gate',
            error: staticRes.blockedRedirect || staticRes.detectedGate,
          });
          return {
            matches: [],
            outcomes,
            blockedRedirect: staticRes.blockedRedirect || '',
            detectedGate: staticRes.detectedGate || '',
          };
        }
        if (staticRes.matches?.length) {
          outcomes.push({
            stage: 'site-search',
            site: site.name,
            outcome: 'matches-found',
            matchCount: staticRes.matches.length,
            httpStatus: staticRes.status || null,
          });
          return { matches: staticRes.matches, outcomes, httpStatus: staticRes.status || null };
        }
        if (staticRes.jsonStreamCatalog) {
          const catalogMatches = await withDiscoverySlot(() => (
            searchJsonStreamCatalog(site.url, keywords, fetchImpl, staticRes.jsonStreamCatalog)
          ));
          outcomes.push({
            stage: 'site-search',
            site: site.name,
            outcome: catalogMatches.length ? 'matches-found' : 'no-matches',
            matchCount: catalogMatches.length,
            method: 'json-stream-catalog',
          });
          return { matches: catalogMatches, outcomes };
        }
        if (!fastMode || !batch || staticRes.dynamicShell) {
          const browserRes = await withDiscoverySlot(() => scrapeSiteWithBrowser(site.url, keywords, { fastMode }));
          if (browserRes.detectedGate) {
            outcomes.push({
              stage: 'site-search',
              site: site.name,
              outcome: 'anti-bot-gate',
              error: browserRes.detectedGate,
            });
            return { matches: [], outcomes, detectedGate: browserRes.detectedGate };
          }
          const browserMatches = Array.isArray(browserRes.matches) ? browserRes.matches : [];
          outcomes.push({
            stage: 'site-search',
            site: site.name,
            outcome: browserMatches.length ? 'matches-found' : 'no-matches',
            matchCount: browserMatches.length,
          });
          return { matches: browserMatches, outcomes };
        }
        return { matches: [], outcomes };
      },
    },
  ];
}

module.exports = {
  ProviderHealth,
  ProviderRegistry,
  createDefaultProviders,
};
