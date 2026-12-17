'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeUrl } = require('./inputParser');

const DEFAULT_HEADER_COMMENTS = [
  '# WillStream Site Finder - Source Websites',
  '# Add one website URL per line (comments starting with # are ignored).',
  '# Optional label format:   Site Name | https://example.com/live',
  '# Optional disable prefix: [disabled] https://example.com/live',
];

function makeSourceId(normalizedUrl) {
  return crypto.createHash('sha1').update(normalizedUrl).digest('hex').slice(0, 12);
}

/**
 * Parse the contents of sources.txt into structured source records.
 * @param {string} text
 * @returns {Array<{ id: string, name: string, url: string, enabled: boolean }>}
 */
function parseSourcesText(text) {
  const results = [];
  const seen = new Set();

  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    let enabled = true;
    const disabledMatch = line.match(/^\[disabled\]\s*(.+)$/i);
    if (disabledMatch) {
      enabled = false;
      line = disabledMatch[1].trim();
    }
    if (!line) continue;

    let name = '';
    let rawUrl = line;
    const pipeIdx = line.indexOf('|');
    if (pipeIdx > 0) {
      name = line.slice(0, pipeIdx).trim();
      rawUrl = line.slice(pipeIdx + 1).trim();
    }

    let normalizedUrl;
    let hostname;
    try {
      normalizedUrl = normalizeUrl(rawUrl);
      hostname = new URL(normalizedUrl).hostname;
    } catch {
      continue;
    }

    const id = makeSourceId(normalizedUrl);
    if (seen.has(id)) continue;
    seen.add(id);

    results.push({
      id,
      name: name || hostname,
      url: normalizedUrl,
      enabled,
    });
  }

  return results;
}

/**
 * Extract leading/header comment lines from an existing sources.txt file
 * so user comments are preserved when saving from the UI.
 * @param {string} text
 * @returns {string[]}
 */
function extractCommentLines(text) {
  const comments = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('#')) {
      comments.push(rawLine);
    }
  }
  return comments;
}

/**
 * Format sources array back into clean editable text lines.
 * @param {Array<{ name: string, url: string, enabled: boolean }>} sources
 * @param {string[]} [commentLines]
 * @returns {string}
 */
function formatSourcesText(sources, commentLines = DEFAULT_HEADER_COMMENTS) {
  const header = commentLines && commentLines.length > 0 ? commentLines : DEFAULT_HEADER_COMMENTS;
  const lines = [...header, ''];

  for (const src of sources) {
    let hostname = '';
    try {
      hostname = new URL(src.url).hostname;
    } catch {
      hostname = '';
    }
    const prefix = src.enabled === false ? '[disabled] ' : '';
    const labelPart = src.name && src.name !== hostname ? `${src.name} | ` : '';
    lines.push(`${prefix}${labelPart}${src.url}`);
  }

  return `${lines.join('\n')}\n`;
}

class SourceFileStore {
  /**
   * @param {string} filePath
   */
  constructor(filePath) {
    this.filePath = filePath;
  }

  /**
   * Create sources.txt if it does not exist yet (optionally seeding from legacy JSON config).
   * @param {Array<{ name?: string, url: string, enabled?: boolean }>} [seedSources]
   */
  ensureExists(seedSources = []) {
    if (fs.existsSync(this.filePath)) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const normalizedSeeds = [];
    for (const src of seedSources) {
      try {
        const url = normalizeUrl(src.url);
        const hostname = new URL(url).hostname;
        normalizedSeeds.push({
          id: makeSourceId(url),
          name: (src.name || '').trim() || hostname,
          url,
          enabled: src.enabled !== false,
        });
      } catch {
        // Ignore invalid legacy entries
      }
    }
    fs.writeFileSync(this.filePath, formatSourcesText(normalizedSeeds, DEFAULT_HEADER_COMMENTS), 'utf8');
  }

  _readRaw() {
    this.ensureExists();
    try {
      return fs.readFileSync(this.filePath, 'utf8');
    } catch {
      return '';
    }
  }

  _writeSources(sources, commentLines) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, formatSourcesText(sources, commentLines), 'utf8');
  }

  listSources() {
    return parseSourcesText(this._readRaw());
  }

  /**
   * Add or update a source site in sources.txt.
   * @param {{ id?: string, name?: string, url: string, enabled?: boolean }} sourceInput
   */
  saveSource(sourceInput) {
    const url = normalizeUrl(sourceInput.url);
    const hostname = new URL(url).hostname;
    const id = makeSourceId(url);
    const rawText = this._readRaw();
    const comments = extractCommentLines(rawText);
    const sources = parseSourcesText(rawText);

    const record = {
      id,
      name: (sourceInput.name || '').trim() || hostname,
      url,
      enabled: sourceInput.enabled !== false,
    };

    const existingIdx = sources.findIndex((s) => s.id === id || (sourceInput.id && s.id === sourceInput.id));
    if (existingIdx >= 0) {
      sources[existingIdx] = record;
    } else {
      sources.push(record);
    }

    this._writeSources(sources, comments);
    return { ...record };
  }

  toggleSource(id, enabled) {
    const rawText = this._readRaw();
    const comments = extractCommentLines(rawText);
    const sources = parseSourcesText(rawText);
    const target = sources.find((s) => s.id === id);
    if (!target) return null;
    target.enabled = Boolean(enabled);
    this._writeSources(sources, comments);
    return { ...target };
  }

  deleteSource(id) {
    const rawText = this._readRaw();
    const comments = extractCommentLines(rawText);
    const sources = parseSourcesText(rawText);
    const filtered = sources.filter((s) => s.id !== id);
    if (filtered.length === sources.length) return false;
    this._writeSources(filtered, comments);
    return true;
  }
}

module.exports = {
  DEFAULT_HEADER_COMMENTS,
  makeSourceId,
  parseSourcesText,
  formatSourcesText,
  SourceFileStore,
};
