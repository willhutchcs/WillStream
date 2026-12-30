'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { makeSourceId } = require('./sourceFileStore');
const { decodeHtmlEntities } = require('./inputParser');

const CATALOG_URL = 'https://fmhy.net/video#live-sports';

function hostKey(value) {
  try { return new URL(value).hostname.replace(/^www\./i, '').toLowerCase(); }
  catch { return ''; }
}

function parseSportsCatalog(html) {
  const heading = /<h([2-6])\b[^>]*\bid=["']live-sports["'][^>]*>[\s\S]*?<\/h\1>/i.exec(html);
  if (!heading) throw new Error('Live Sports section was not found.');
  const rest = html.slice(heading.index + heading[0].length);
  const section = rest.split(/<h[1-3]\b/i)[0];
  const seen = new Set();
  const sources = [];
  for (const row of section.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const first = /<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(row[1]);
    if (!first) continue;
    const url = new URL(decodeHtmlEntities(first[1]));
    const name = decodeHtmlEntities(first[2].replace(/<[^>]+>/g, '')).trim();
    const host = hostKey(url.href);
    if (!name || !host || seen.has(host) || /reddit\.com$|redd\.it$|youtube\.com$|fmhy\.net$/i.test(host)) continue;
    seen.add(host);
    sources.push({ id: makeSourceId(url.href), name, url: url.href, enabled: true, automatic: true });
  }
  if (!sources.length) throw new Error('Live Sports section contained no source links.');
  return sources;
}

class SportsCatalog {
  constructor(dir) {
    this.file = path.join(dir, 'sports-catalog.json');
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch { this.data = { enabled: false, updatedAt: 0, sources: [] }; }
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data));
  }
  setEnabled(enabled) { this.data.enabled = Boolean(enabled); this.save(); }
  async refresh(force = false) {
    if (!this.data.enabled || (!force && Date.now() - this.data.updatedAt < 6 * 3600000)) return;
    if (this.pending) return this.pending;
    this.pending = (async () => {
      const response = await fetch(CATALOG_URL, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('FMHY returned HTTP ' + response.status);
      this.data.sources = parseSportsCatalog(await response.text());
      this.data.updatedAt = Date.now();
      this.save();
    })();
    try { await this.pending; } finally { this.pending = null; }
  }
  merge(manual) {
    if (!this.data.enabled) return manual;
    const manualHosts = new Set(manual.map(s => hostKey(s.url)));
    return [...manual, ...this.data.sources.filter(s => !manualHosts.has(hostKey(s.url)))];
  }
}

class StreamHistory {
  constructor(dir) {
    this.file = path.join(dir, 'stream-history.json');
    try { this.rows = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch { this.rows = {}; }
    this.lastSave = 0;
    this.failureRevision = 0;
  }
  record(url, sample) {
    const key = hostKey(url);
    if (!key) return;
    const old = this.rows[key] || {};
    const decay = Math.pow(0.5, Math.max(0, Date.now() - (old.at || Date.now())) / (7 * 86400000));
    const row = { at: Date.now() };
    for (const field of ['success', 'failure', 'playedMs', 'bufferedMs']) {
      row[field] = (Number(old[field]) || 0) * decay + Math.max(0, Math.min(60000, Number(sample[field]) || 0));
    }
    const latency = Number(sample.latencyMs);
    row.latencyMs = Number(old.latencyMs) || 0;
    if (Number.isFinite(latency) && latency > 0) {
      row.latencyMs = row.latencyMs ? row.latencyMs * 0.8 + Math.min(latency, 60000) * 0.2 : Math.min(latency, 60000);
    }
    this.rows[key] = row;
    if (sample.failure) this.failureRevision++;
    if (Date.now() - this.lastSave > 15000 || sample.failure) this.flush();
  }
  flush() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.rows));
      this.lastSave = Date.now();
    } catch { /* A disk error must not interrupt playback. */ }
  }
  stability(url) {
    const row = this.rows[hostKey(url)] || {};
    const decay = Math.pow(0.5, Math.max(0, Date.now() - (row.at || Date.now())) / (7 * 86400000));
    const success = (row.success || 0) * decay;
    const failure = (row.failure || 0) * decay;
    const played = (row.playedMs || 0) * decay;
    const buffered = (row.bufferedMs || 0) * decay;
    return ((3 + success) / (4 + success + failure)) * ((30000 + played) / (30000 + played + buffered));
  }
  sourceScore(url) {
    const latency = this.rows[hostKey(url)]?.latencyMs || 3000;
    return this.stability(url) * 0.9 + (1 / (1 + latency / 3000)) * 0.1;
  }
  candidateScore(candidate) {
    if (!candidate.ok) return -1;
    const quality = Math.min(1, Math.log2(1 + Math.max(0, candidate.bitrateBps || 0) / 1000000) / 3);
    return this.stability(candidate.embedUrl || candidate.manifestUrl) * 0.75 + quality * 0.25;
  }
}

function discoveryConcurrency(mode = 'background') {
  const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
  const memorySlots = Math.floor(os.freemem() / (512 * 1024 * 1024));
  // Source discovery is mostly I/O-bound HTTP work, so allow a wider initial wave
  // instead of checking 4 sites at a time.
  const capacity = Math.max(1, Math.min(12, Math.max(cores * 2, 8), Math.max(memorySlots, 4)));
  return mode === 'initial' ? Math.min(12, capacity) : capacity;
}

let activeDiscovery = 0;
const discoveryWaiters = [];
async function withDiscoverySlot(work) {
  if (activeDiscovery >= discoveryConcurrency() || discoveryWaiters.length) {
    await new Promise(resolve => discoveryWaiters.push(resolve));
  } else {
    activeDiscovery++;
  }
  try { return await work(); }
  finally {
    const next = discoveryWaiters.shift();
    if (next) next();
    else activeDiscovery--;
  }
}

module.exports = { SportsCatalog, StreamHistory, parseSportsCatalog, discoveryConcurrency, withDiscoverySlot, hostKey };
