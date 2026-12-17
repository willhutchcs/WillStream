'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseFilterListText } = require('./adblock');

const COMMUNITY_LIST_SOURCES = [
  {
    id: 'peter-lowe',
    name: "Peter Lowe's Ad & Tracking List",
    url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&mimetype=plaintext',
  },
  {
    id: 'hagezi-light',
    name: 'HaGeZi Multi LIGHT (Adblock)',
    url: 'https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/adblock/light.txt',
  },
];

class FilterListStore {
  /**
   * @param {string} storageDir
   */
  constructor(storageDir) {
    this.storageDir = storageDir;
    this.filePath = path.join(storageDir, 'willstream-filterlists.json');
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          updatedAt: parsed.updatedAt || null,
          lists: Array.isArray(parsed.lists) ? parsed.lists : [],
          domains: Array.isArray(parsed.domains) ? parsed.domains : [],
        };
      }
    } catch {
      // Ignore corrupted cache
    }
    return {
      updatedAt: null,
      lists: [],
      domains: [],
    };
  }

  _save() {
    fs.mkdirSync(this.storageDir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data), 'utf8');
  }

  getDomains() {
    return this.data.domains;
  }

  getStatus() {
    return {
      updatedAt: this.data.updatedAt,
      domainCount: this.data.domains.length,
      lists: this.data.lists,
    };
  }

  /**
   * Fetch and cache community adblock domain lists.
   * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
   */
  async sync(options = {}) {
    const fetchFn = options.fetchImpl || fetch;
    const timeoutMs = options.timeoutMs || 15000;
    const merged = new Set();
    const listSummaries = [];
    const errors = [];

    for (const source of COMMUNITY_LIST_SOURCES) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchFn(source.url, {
          method: 'GET',
          signal: controller.signal,
        });
        if (!res.ok) {
          errors.push(`${source.name}: HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        const domains = parseFilterListText(text);
        for (const d of domains) {
          merged.add(d);
        }
        listSummaries.push({
          id: source.id,
          name: source.name,
          count: domains.length,
        });
      } catch (err) {
        errors.push(`${source.name}: ${err.message || String(err)}`);
      } finally {
        clearTimeout(timer);
      }
    }

    if (listSummaries.length === 0) {
      return {
        ok: false,
        error: errors.join('; ') || 'Could not download community blocklists.',
        status: this.getStatus(),
      };
    }

    this.data = {
      updatedAt: new Date().toISOString(),
      lists: listSummaries,
      domains: Array.from(merged),
    };
    this._save();

    return {
      ok: true,
      errors,
      status: this.getStatus(),
    };
  }
}

module.exports = {
  COMMUNITY_LIST_SOURCES,
  FilterListStore,
};
