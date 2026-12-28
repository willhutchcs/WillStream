'use strict';

/**
 * Typed/shared IPC channel catalog + payload validation for the renderer/preload/
 * main-process boundary. Keeps channel names in one place and validates the
 * payloads for sensitive configuration/stream actions.
 */

const IPC_CHANNELS = {
  APP_GET_STATE: 'app:get-state',
  APP_GET_LOGS: 'app:get-logs',
  APP_GET_PERFORMANCE: 'app:get-performance',
  API_UPDATE: 'api:update',
  TV_SERVER_GET_STATUS: 'tv-server:get-status',
  TV_SERVER_UPDATE: 'tv-server:update',
  WEB_APP_GET_STATUS: 'web-app:get-status',
  WEB_APP_UPDATE: 'web-app:update',
  WEB_APP_CREATE_PAIRING_CODE: 'web-app:create-pairing-code',
  WEB_APP_CANCEL_PAIRING_CODE: 'web-app:cancel-pairing-code',
  WEB_APP_LIST_PAIRED_DEVICES: 'web-app:list-paired-devices',
  WEB_APP_REVOKE_PAIRED_DEVICE: 'web-app:revoke-paired-device',
  STREAM_LOAD: 'stream:load',
  STREAM_STOP: 'stream:stop',
  STREAM_CLOSE_SLOT: 'stream:close-slot',
  STREAM_FOCUS_SLOT: 'stream:focus-slot',
  STREAM_SET_LAYOUT: 'stream:set-layout',
  STREAM_SET_MUTED: 'stream:set-muted',
  STREAM_SET_LOADING: 'ui:set-stream-loading',
  SETTINGS_UPDATE: 'settings:update',
  UPDATE_GET_STATE: 'update:get-state',
  UPDATE_CHECK: 'update:check',
  UPDATE_INSTALL: 'update:install',
  UPDATE_DISMISS: 'update:dismiss',
  WILLBLOCK_RETRAIN: 'willblock:retrain',
  WILLBLOCK_ROLLBACK_MODEL: 'willblock:rollback-model',
  WILLBLOCK_GET_MODEL_STATUS: 'willblock:get-model-status',
  WILLBLOCK_REPORT_WRONG: 'willblock:report-wrong',
};

const IPC_INVOKE_CHANNELS = [
  'adblock:allow-domain', 'adblock:block-domain', 'adblock:clear-log', 'adblock:sync-lists',
  'api:update', 'app:get-logs', 'app:get-performance', 'app:get-state', 'chat:set-enabled',
  'clutch:check-now', 'clutch:dismiss', 'finder:cancel', 'finder:search-and-probe',
  'presets:delete', 'presets:save', 'proxy:check-ip', 'proxy:update', 'scoreboard:get',
  'settings:update', 'sources:auto', 'sources:delete', 'sources:open-file', 'sources:reload',
  'sources:save', 'sources:toggle', 'stream:close-slot', 'stream:devtools',
  'stream:dismiss-buffering', 'stream:extract-iframe', 'stream:focus-slot', 'stream:load',
  'stream:probe-best', 'stream:reload', 'stream:set-autoplay', 'stream:set-layout',
  'stream:set-muted', 'stream:stop', 'stream:switch-fallback', 'stream:toggle-slot-mute',
  'tv-server:get-status', 'tv-server:update', 'ui:list-loading-icons',
  'ui:set-multistream-drawer', 'ui:set-picker-open', 'ui:set-settings-open',
  'ui:set-stream-loading', 'update:check', 'update:dismiss', 'update:get-state',
  'update:install', 'web-app:cancel-pairing-code', 'web-app:create-pairing-code',
  'web-app:get-status', 'web-app:list-paired-devices', 'web-app:revoke-paired-device',
  'web-app:update', 'willblock:get-model-status', 'willblock:open-training-dir',
  'willblock:report-wrong', 'willblock:retrain', 'willblock:return-to-stream',
  'willblock:rollback-model', 'willblock:toggle-manual-ad', 'willblock:toggle-override',
  'window:close', 'window:minimize', 'window:set-always-on-top', 'window:set-borderless',
  'window:set-chrome-height', 'window:toggle-maximize',
];

const IPC_NOTIFICATION_CHANNELS = ['notif:action', 'notif:highlight', 'notif:resize'];

/**
 * @typedef {Object} StreamLoadPayload
 * @property {string} input
 * @property {boolean} [append]
 * @property {string} [slotId]
 * @property {string} [label]
 * @property {string} [league]
 * @property {string} [gameId]
 * @property {string} [keywords]
 */

/**
 * @typedef {Object} WebAppUpdatePayload
 * @property {boolean} [enabled]
 * @property {'0.0.0.0'|'127.0.0.1'} [host]
 * @property {number|string} [port]
 * @property {string} [token]
 * @property {boolean} [requirePairing]
 */

function validatePort(value) {
  const num = Number.parseInt(value, 10);
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    return { ok: false, error: 'Port must be between 1024 and 65535.' };
  }
  return { ok: true, value: num };
}

function validateIpcPayload(channel, payload) {
  switch (channel) {
    case IPC_CHANNELS.WEB_APP_UPDATE: {
      if (!payload || typeof payload !== 'object') return { ok: false, error: 'Invalid Web App settings payload.' };
      if (payload.port !== undefined) {
        const port = validatePort(payload.port);
        if (!port.ok) return port;
      }
      if (payload.host !== undefined && !['0.0.0.0', '127.0.0.1'].includes(String(payload.host))) {
        return { ok: false, error: 'Invalid Web App bind address.' };
      }
      return { ok: true };
    }
    case IPC_CHANNELS.TV_SERVER_UPDATE: {
      if (!payload || typeof payload !== 'object') return { ok: false, error: 'Invalid TV Server settings payload.' };
      if (payload.port !== undefined) {
        const port = validatePort(payload.port);
        if (!port.ok) return port;
      }
      if (payload.host !== undefined && !['0.0.0.0', '127.0.0.1'].includes(String(payload.host))) {
        return { ok: false, error: 'Invalid TV Server bind address.' };
      }
      return { ok: true };
    }
    case IPC_CHANNELS.API_UPDATE: {
      if (!payload || typeof payload !== 'object') return { ok: false, error: 'Invalid API settings payload.' };
      if (payload.port !== undefined) {
        const port = validatePort(payload.port);
        if (!port.ok) return port;
      }
      return { ok: true };
    }
    case IPC_CHANNELS.STREAM_LOAD: {
      if (!payload || typeof payload !== 'object' || typeof payload.input !== 'string' || !payload.input.trim()) {
        return { ok: false, error: 'Stream load payload requires an input URL or iframe.' };
      }
      return { ok: true };
    }
    case IPC_CHANNELS.STREAM_SET_LAYOUT: {
      if (!['grid', 'focus'].includes(String(payload))) {
        return { ok: false, error: 'Stream layout must be "grid" or "focus".' };
      }
      return { ok: true };
    }
    case IPC_CHANNELS.WILLBLOCK_RETRAIN: {
      if (payload && typeof payload === 'object' && payload.sport !== undefined && typeof payload.sport !== 'string') {
        return { ok: false, error: 'Invalid sport for retraining.' };
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

module.exports = {
  IPC_CHANNELS,
  IPC_INVOKE_CHANNELS,
  IPC_NOTIFICATION_CHANNELS,
  validateIpcPayload,
};
