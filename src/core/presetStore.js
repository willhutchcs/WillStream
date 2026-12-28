'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  normalizeTrainingHotkey,
  normalizeWillblockSports,
  normalizeSportId,
} = require('./willblockClassifier');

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
  host: '127.0.0.1',
  port: 17845,
  token: '',
  allowedOrigins: '',
};

const DEFAULT_TV_SERVER_SETTINGS = {
  enabled: false,
  host: '0.0.0.0',
  port: 17846,
  token: '',
  allowWillblockClassify: true,
  autoBroadcastClutch: true,
};

const DEFAULT_WEB_APP_SETTINGS = {
  enabled: false,
  host: '0.0.0.0',
  port: 17847,
  token: '',
  requirePairing: true,
};

const DEFAULT_CUSTOM_THEME_COLORS = {
  bg: '#0e1116',
  surface: '#161b22',
  surface2: '#1f2630',
  border: '#2d3643',
  text: '#e6edf3',
  muted: '#8b949e',
  accent: '#3b82f6',
};

function normalizeHexColor(value, fallback = '#0e1116') {
  const raw = String(value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    const [, r, g, b] = raw;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function normalizeCustomTheme(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const rawId = String(raw.id || '').trim().replace(/[^a-z0-9_-]/gi, '');
  const id = rawId && rawId !== 'default' && rawId !== 'christmas'
    ? rawId
    : `custom-${index + 1}-${crypto.randomBytes(3).toString('hex')}`;
  const name = String(raw.name || '').trim().slice(0, 32) || `Custom ${index + 1}`;
  const srcColors = raw.colors && typeof raw.colors === 'object' ? raw.colors : {};
  const colors = {};
  for (const [k, defVal] of Object.entries(DEFAULT_CUSTOM_THEME_COLORS)) {
    colors[k] = normalizeHexColor(srcColors[k], defVal);
  }
  return { id, name, colors };
}

function normalizeCustomThemes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set(['default', 'christmas']);
  for (let i = 0; i < list.length; i += 1) {
    const item = normalizeCustomTheme(list[i], i);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function resolveActiveThemeId(themeId, customThemes = []) {
  const raw = String(themeId || 'default').trim();
  if (raw === 'default' || raw === 'christmas') return raw;
  return customThemes.some((t) => t.id === raw) ? raw : 'default';
}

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
  disableLoadingSpinnerPictures: false,
  willblockEnabled: true,
  willblockMode: 'overlay',
  willblockMusicEnabled: true,
  willblockPipTransition: true,
  willblockConfidenceThreshold: 0.6,
  willblockSports: normalizeWillblockSports(),
  willblockSportThresholds: {},
  trainingEnabled: true,
  trainingMistakeHotkey: 'F6',
  trainingSport: 'basketball',
  menuMusicEnabled: true,
  chatOverlayEnabled: false,
  chatOverlayOpacity: 0.7,
  theme: 'default',
  customThemes: [],
  finderKeywords: '',
  customRulesText: DEFAULT_CUSTOM_RULES,
  windowBounds: { width: 1120, height: 680 },
  proxy: { ...DEFAULT_PROXY_SETTINGS },
  api: { ...DEFAULT_API_SETTINGS },
  tvServer: { ...DEFAULT_TV_SERVER_SETTINGS },
  webApp: { ...DEFAULT_WEB_APP_SETTINGS },
};

function normalizeChatOverlayOpacity(value, fallback = 0.7) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const scaled = num > 1 && num <= 100 ? num / 100 : num;
  const clamped = Math.min(1, Math.max(0.1, scaled));
  return Math.round(clamped * 100) / 100;
}

function normalizeSportThresholds(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    const id = normalizeSportId(key, '');
    const num = Number(value);
    if (!id || !Number.isFinite(num) || num < 0.5 || num > 0.99) continue;
    out[id] = Math.round(num * 100) / 100;
  }
  return out;
}

class PresetStore {
  /**
   * @param {string} storageDir
   */
  constructor(storageDir, options = {}) {
    this.storageDir = storageDir;
    this.filePath = path.join(storageDir, 'willstream-config.json');
    this.secretCodec = options.secretCodec || null;
    this.state = this._load();
  }

  _decodeSecrets(settings) {
    const codec = this.secretCodec;
    if (!settings || !codec || !codec.available) return settings;
    return {
      ...settings,
      proxy: {
        ...(settings.proxy || {}),
        password: codec.decode(settings.proxy?.password || ''),
      },
      api: {
        ...(settings.api || {}),
        token: codec.decode(settings.api?.token || ''),
      },
      tvServer: {
        ...(settings.tvServer || {}),
        token: codec.decode(settings.tvServer?.token || ''),
      },
      webApp: {
        ...(settings.webApp || {}),
        token: codec.decode(settings.webApp?.token || ''),
      },
    };
  }

  _encodeSecretsForSave(settings) {
    const codec = this.secretCodec;
    if (!settings || !codec || !codec.available) return settings;
    return {
      ...settings,
      proxy: {
        ...(settings.proxy || {}),
        password: codec.encode(settings.proxy?.password || ''),
      },
      api: {
        ...(settings.api || {}),
        token: codec.encode(settings.api?.token || ''),
      },
      tvServer: {
        ...(settings.tvServer || {}),
        token: codec.encode(settings.tvServer?.token || ''),
      },
      webApp: {
        ...(settings.webApp || {}),
        token: codec.encode(settings.webApp?.token || ''),
      },
    };
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const loadedSettings = parsed.settings || {};
        const customThemes = normalizeCustomThemes(loadedSettings.customThemes);
        const mergedSettings = {
          ...DEFAULT_SETTINGS,
          ...loadedSettings,
          customThemes,
          theme: resolveActiveThemeId(loadedSettings.theme, customThemes),
          trainingMistakeHotkey: normalizeTrainingHotkey(
            loadedSettings.trainingMistakeHotkey || loadedSettings.trainingGameHotkey,
            DEFAULT_SETTINGS.trainingMistakeHotkey
          ),
          trainingSport: normalizeSportId(loadedSettings.trainingSport, 'basketball'),
          willblockSports: normalizeWillblockSports(loadedSettings.willblockSports),
          willblockSportThresholds: normalizeSportThresholds(loadedSettings.willblockSportThresholds),
          chatOverlayOpacity: normalizeChatOverlayOpacity(
            loadedSettings.chatOverlayOpacity,
            DEFAULT_SETTINGS.chatOverlayOpacity
          ),
          proxy: { ...DEFAULT_PROXY_SETTINGS, ...(loadedSettings.proxy || {}) },
          api: { ...DEFAULT_API_SETTINGS, ...(loadedSettings.api || {}) },
          tvServer: { ...DEFAULT_TV_SERVER_SETTINGS, ...(loadedSettings.tvServer || {}) },
          webApp: { ...DEFAULT_WEB_APP_SETTINGS, ...(loadedSettings.webApp || {}) },
        };
        return {
          settings: this._decodeSecrets(mergedSettings),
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
        willblockSports: normalizeWillblockSports(),
        willblockSportThresholds: {},
        proxy: { ...DEFAULT_PROXY_SETTINGS },
        api: { ...DEFAULT_API_SETTINGS },
        tvServer: { ...DEFAULT_TV_SERVER_SETTINGS },
        webApp: { ...DEFAULT_WEB_APP_SETTINGS },
      },
      presets: [],
      sources: [],
    };
  }

  _save() {
    fs.mkdirSync(this.storageDir, { recursive: true });
    const payload = {
      ...this.state,
      settings: this._encodeSecretsForSave(this.state.settings),
    };
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  getSettings() {
    const customThemes = normalizeCustomThemes(this.state.settings.customThemes);
    return {
      ...this.state.settings,
      customThemes,
      theme: resolveActiveThemeId(this.state.settings.theme, customThemes),
      trainingMistakeHotkey: normalizeTrainingHotkey(
        this.state.settings.trainingMistakeHotkey,
        DEFAULT_SETTINGS.trainingMistakeHotkey
      ),
      trainingSport: normalizeSportId(this.state.settings.trainingSport, 'basketball'),
      willblockSports: normalizeWillblockSports(this.state.settings.willblockSports),
      willblockSportThresholds: normalizeSportThresholds(this.state.settings.willblockSportThresholds),
      chatOverlayOpacity: normalizeChatOverlayOpacity(
        this.state.settings.chatOverlayOpacity,
        DEFAULT_SETTINGS.chatOverlayOpacity
      ),
      proxy: { ...DEFAULT_PROXY_SETTINGS, ...(this.state.settings.proxy || {}) },
      api: { ...DEFAULT_API_SETTINGS, ...(this.state.settings.api || {}) },
      tvServer: { ...DEFAULT_TV_SERVER_SETTINGS, ...(this.state.settings.tvServer || {}) },
      webApp: { ...DEFAULT_WEB_APP_SETTINGS, ...(this.state.settings.webApp || {}) },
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
    if (Object.prototype.hasOwnProperty.call(safePatch, 'trainingSport')) {
      safePatch.trainingSport = normalizeSportId(safePatch.trainingSport, 'basketball');
    }
    if (Object.prototype.hasOwnProperty.call(safePatch, 'willblockSports')) {
      safePatch.willblockSports = normalizeWillblockSports(safePatch.willblockSports);
    }
    if (Object.prototype.hasOwnProperty.call(safePatch, 'willblockSportThresholds')) {
      safePatch.willblockSportThresholds = normalizeSportThresholds(safePatch.willblockSportThresholds);
    }
    const nextCustomThemes = Object.prototype.hasOwnProperty.call(safePatch, 'customThemes')
      ? normalizeCustomThemes(safePatch.customThemes)
      : normalizeCustomThemes(this.state.settings.customThemes);
    safePatch.customThemes = nextCustomThemes;
    if (Object.prototype.hasOwnProperty.call(safePatch, 'theme') || Object.prototype.hasOwnProperty.call(safePatch, 'customThemes')) {
      safePatch.theme = resolveActiveThemeId(
        safePatch.theme ?? this.state.settings.theme,
        nextCustomThemes
      );
    }
    const nextProxy = safePatch.proxy
      ? { ...DEFAULT_PROXY_SETTINGS, ...(this.state.settings.proxy || {}), ...safePatch.proxy }
      : { ...DEFAULT_PROXY_SETTINGS, ...(this.state.settings.proxy || {}) };
    const nextApi = safePatch.api
      ? { ...DEFAULT_API_SETTINGS, ...(this.state.settings.api || {}), ...safePatch.api }
      : { ...DEFAULT_API_SETTINGS, ...(this.state.settings.api || {}) };
    const nextTvServer = safePatch.tvServer
      ? { ...DEFAULT_TV_SERVER_SETTINGS, ...(this.state.settings.tvServer || {}), ...safePatch.tvServer }
      : { ...DEFAULT_TV_SERVER_SETTINGS, ...(this.state.settings.tvServer || {}) };
    const nextWebApp = safePatch.webApp
      ? { ...DEFAULT_WEB_APP_SETTINGS, ...(this.state.settings.webApp || {}), ...safePatch.webApp }
      : { ...DEFAULT_WEB_APP_SETTINGS, ...(this.state.settings.webApp || {}) };

    this.state.settings = {
      ...this.state.settings,
      ...safePatch,
      proxy: nextProxy,
      api: nextApi,
      tvServer: nextTvServer,
      webApp: nextWebApp,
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
  DEFAULT_WEB_APP_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_CUSTOM_THEME_COLORS,
  normalizeHexColor,
  normalizeCustomTheme,
  normalizeCustomThemes,
  resolveActiveThemeId,
  PresetStore,
};
