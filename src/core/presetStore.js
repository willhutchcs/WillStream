'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeTrainingHotkey } = require('./willblockClassifier');

const DEFAULT_CUSTOM_RULES = [
  '# Add custom ad/tracker block rules (one per line):',
  '#   bad-ads.example        (blocks domain + subdomains)',
  '#   ||tracker.example^     (Adblock domain syntax)',
  '#   *popunder*             (wildcard URL pattern)',
  '#   @@trusted-cdn.example  (exception / allow rule)',
].join('\n');

const DEFAULT_PROXY_SETTINGS = {
  enabled: false,
  url: 'socks5://127.0.0.1:1080',
  username: '',
  password: '',
  bypassLocal: true,
  blockWebRtcLeaks: true,
};

const DEFAULT_API_SETTINGS = {
  enabled: true,
  port: 17845,
  token: '',
};

const DEFAULT_SETTINGS = {
  alwaysOnTop: false,
  borderless: false,
  useBuiltinAdblock: true,
  useCommunityLists: true,
  autoBlockThirdParty: true,
  thirdPartyBlockMode: 'balanced',
  cosmeticShield: true,
  blockPopups: true,
  blockTopRedirects: true,
  autoPlayClick: true,
  autoExtractIframe: true,
  bufferingFallbackPrompt: true,
  willblockEnabled: true,
  willblockMode: 'overlay',
  willblockMusicEnabled: true,
  willblockConfidenceThreshold: 0.6,
  trainingEnabled: true,
  trainingMistakeHotkey: 'F6',
  menuMusicEnabled: true,
  chatOverlayEnabled: false,
  chatOverlayOpacity: 0.7,
  theme: 'default',
  finderKeywords: '',
  customRulesText: DEFAULT_CUSTOM_RULES,
  windowBounds: { width: 1120, height: 680 },
  proxy: { ...DEFAULT_PROXY_SETTINGS },
  api: { ...DEFAULT_API_SETTINGS },
};

function normalizeChatOverlayOpacity(value, fallback = 0.7) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const scaled = num > 1 && num <= 100 ? num / 100 : num;
  const clamped = Math.min(1, Math.max(0.1, scaled));
  return Math.round(clamped * 100) / 100;
}

class PresetStore {
  /**
   * @param {string} storageDir
   */
  constructor(storageDir) {
    this.storageDir = storageDir;
    this.filePath = path.join(storageDir, 'willstream-config.json');
    this.state = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const loadedSettings = parsed.settings || {};
        return {
          settings: {
            ...DEFAULT_SETTINGS,
            ...loadedSettings,
            trainingMistakeHotkey: normalizeTrainingHotkey(
              loadedSettings.trainingMistakeHotkey || loadedSettings.trainingGameHotkey,
              DEFAULT_SETTINGS.trainingMistakeHotkey
            ),
            chatOverlayOpacity: normalizeChatOverlayOpacity(
              loadedSettings.chatOverlayOpacity,
              DEFAULT_SETTINGS.chatOverlayOpacity
            ),
            proxy: { ...DEFAULT_PROXY_SETTINGS, ...(loadedSettings.proxy || {}) },
            api: { ...DEFAULT_API_SETTINGS, ...(loadedSettings.api || {}) },
          },
          presets: Array.isArray(parsed.presets) ? parsed.presets : [],
          sources: Array.isArray(parsed.sources) ? parsed.sources : [],
        };
      }
    } catch {
      // Fall back to defaults on corrupted file
    }
    return {
      settings: {
        ...DEFAULT_SETTINGS,
        proxy: { ...DEFAULT_PROXY_SETTINGS },
        api: { ...DEFAULT_API_SETTINGS },
      },
      presets: [],
      sources: [],
    };
  }

  _save() {
    fs.mkdirSync(this.storageDir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  getSettings() {
    return {
      ...this.state.settings,
      trainingMistakeHotkey: normalizeTrainingHotkey(
        this.state.settings.trainingMistakeHotkey,
        DEFAULT_SETTINGS.trainingMistakeHotkey
      ),
      chatOverlayOpacity: normalizeChatOverlayOpacity(
        this.state.settings.chatOverlayOpacity,
        DEFAULT_SETTINGS.chatOverlayOpacity
      ),
      proxy: { ...DEFAULT_PROXY_SETTINGS, ...(this.state.settings.proxy || {}) },
      api: { ...DEFAULT_API_SETTINGS, ...(this.state.settings.api || {}) },
    };
  }

  updateSettings(patch) {
    const safePatch = { ...(patch || {}) };
    if (Object.prototype.hasOwnProperty.call(safePatch, 'trainingMistakeHotkey')) {
      safePatch.trainingMistakeHotkey = normalizeTrainingHotkey(
        safePatch.trainingMistakeHotkey,
        this.state.settings.trainingMistakeHotkey || DEFAULT_SETTINGS.trainingMistakeHotkey
      );
    }
    if (Object.prototype.hasOwnProperty.call(safePatch, 'chatOverlayOpacity')) {
      safePatch.chatOverlayOpacity = normalizeChatOverlayOpacity(
        safePatch.chatOverlayOpacity,
        this.state.settings.chatOverlayOpacity ?? DEFAULT_SETTINGS.chatOverlayOpacity
      );
    }
    const nextProxy = safePatch.proxy
      ? { ...DEFAULT_PROXY_SETTINGS, ...(this.state.settings.proxy || {}), ...safePatch.proxy }
      : { ...DEFAULT_PROXY_SETTINGS, ...(this.state.settings.proxy || {}) };
    const nextApi = safePatch.api
      ? { ...DEFAULT_API_SETTINGS, ...(this.state.settings.api || {}), ...safePatch.api }
      : { ...DEFAULT_API_SETTINGS, ...(this.state.settings.api || {}) };

    this.state.settings = {
      ...this.state.settings,
      ...safePatch,
      proxy: nextProxy,
      api: nextApi,
    };
    this._save();
    return this.getSettings();
  }

  listPresets() {
    return this.state.presets.map((p) => ({ ...p }));
  }

  /**
   * Create or update a stream preset.
   * @param {{
   *   id?: string,
   *   name: string,
   *   input: string,
   *   referer?: string,
   *   origin?: string,
   *   autoOriginFromReferer?: boolean,
   *   wrapInIframe?: boolean,
   *   stripFrameRestrictions?: boolean,
   *   adblockEnabled?: boolean,
   * }} presetInput
   */
  savePreset(presetInput) {
    const now = new Date().toISOString();
    const id = presetInput.id || crypto.randomUUID();
    const record = {
      id,
      name: (presetInput.name || 'Untitled Stream').trim(),
      input: (presetInput.input || '').trim(),
      referer: (presetInput.referer || '').trim(),
      origin: (presetInput.origin || '').trim(),
      autoOriginFromReferer: presetInput.autoOriginFromReferer !== false,
      applyToSubresources: Boolean(presetInput.applyToSubresources),
      wrapInIframe: Boolean(presetInput.wrapInIframe),
      stripFrameRestrictions: Boolean(presetInput.stripFrameRestrictions),
      adblockEnabled: presetInput.adblockEnabled !== false,
      autoPlayClick: presetInput.autoPlayClick !== false,
      updatedAt: now,
    };

    const idx = this.state.presets.findIndex((p) => p.id === id);
    if (idx >= 0) {
      this.state.presets[idx] = { ...this.state.presets[idx], ...record };
    } else {
      this.state.presets.unshift(record);
    }
    this._save();
    return { ...record };
  }

  deletePreset(id) {
    const before = this.state.presets.length;
    this.state.presets = this.state.presets.filter((p) => p.id !== id);
    if (this.state.presets.length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  listSources() {
    return (this.state.sources || []).map((s) => ({ ...s }));
  }

  /**
   * Add or update a custom stream-hosting source site.
   * @param {{ id?: string, name?: string, url: string, enabled?: boolean }} sourceInput
   */
  saveSource(sourceInput) {
    const rawUrl = String(sourceInput.url || '').trim();
    if (!rawUrl) {
      throw new Error('Please enter a website URL.');
    }
    const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http:// and https:// URLs are supported.');
    }

    const id = sourceInput.id || crypto.randomUUID();
    const record = {
      id,
      name: (sourceInput.name || '').trim() || parsed.hostname,
      url: parsed.toString(),
      enabled: sourceInput.enabled !== false,
      updatedAt: new Date().toISOString(),
    };

    if (!Array.isArray(this.state.sources)) {
      this.state.sources = [];
    }
    const idx = this.state.sources.findIndex((s) => s.id === id);
    if (idx >= 0) {
      this.state.sources[idx] = { ...this.state.sources[idx], ...record };
    } else {
      this.state.sources.push(record);
    }
    this._save();
    return { ...record };
  }

  toggleSource(id, enabled) {
    const item = (this.state.sources || []).find((s) => s.id === id);
    if (!item) return null;
    item.enabled = Boolean(enabled);
    this._save();
    return { ...item };
  }

  deleteSource(id) {
    const before = (this.state.sources || []).length;
    this.state.sources = (this.state.sources || []).filter((s) => s.id !== id);
    if (this.state.sources.length !== before) {
      this._save();
      return true;
    }
    return false;
  }
}

module.exports = {
  DEFAULT_CUSTOM_RULES,
  DEFAULT_PROXY_SETTINGS,
  DEFAULT_API_SETTINGS,
  DEFAULT_SETTINGS,
  PresetStore,
};
