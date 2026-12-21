'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Expose a strictly scoped API to the control UI shell.
 * The stream WebContentsView never loads this preload.
 */
contextBridge.exposeInMainWorld('willstream', {
  getInitialState: () => ipcRenderer.invoke('app:get-state'),

  loadStream: (payload) => ipcRenderer.invoke('stream:load', payload),
  extractIframes: (payload) => ipcRenderer.invoke('stream:extract-iframe', payload),
  probeBestStream: (payload) => ipcRenderer.invoke('stream:probe-best', payload),
  reloadStream: (slotId) => ipcRenderer.invoke('stream:reload', slotId),
  stopStream: () => ipcRenderer.invoke('stream:stop'),
  closeStreamSlot: (slotId) => ipcRenderer.invoke('stream:close-slot', slotId),
  focusStreamSlot: (payload) => ipcRenderer.invoke('stream:focus-slot', payload),
  toggleSlotMute: (slotId) => ipcRenderer.invoke('stream:toggle-slot-mute', slotId),
  setStreamLayout: (mode) => ipcRenderer.invoke('stream:set-layout', mode),
  setPickerOpen: (open) => ipcRenderer.invoke('ui:set-picker-open', open),
  setMultistreamDrawer: (payload) => ipcRenderer.invoke('ui:set-multistream-drawer', payload),
  switchToNextBitrate: () => ipcRenderer.invoke('stream:switch-fallback'),
  dismissBufferingPrompt: () => ipcRenderer.invoke('stream:dismiss-buffering'),
  dismissClutchAlert: (payload) => ipcRenderer.invoke('clutch:dismiss', payload),
  checkClutchNow: () => ipcRenderer.invoke('clutch:check-now'),
  toggleWillblockOverride: (slotId) => ipcRenderer.invoke('willblock:toggle-override', slotId),
  toggleManualAd: (slotId) => ipcRenderer.invoke('willblock:toggle-manual-ad', slotId),
  returnWillblockToStream: (slotId) => ipcRenderer.invoke('willblock:return-to-stream', slotId),
  reportWrongWillblockReading: (payload) => ipcRenderer.invoke('willblock:report-wrong', payload),
  retrainWillblockModel: () => ipcRenderer.invoke('willblock:retrain'),
  openWillblockTrainingDir: () => ipcRenderer.invoke('willblock:open-training-dir'),
  setChatOverlayEnabled: (enabled) => ipcRenderer.invoke('chat:set-enabled', enabled),
  setMuted: (muted) => ipcRenderer.invoke('stream:set-muted', muted),
  setAutoPlayClick: (enabled) => ipcRenderer.invoke('stream:set-autoplay', enabled),
  openDevTools: () => ipcRenderer.invoke('stream:devtools'),

  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('window:set-always-on-top', enabled),
  setBorderless: (enabled) => ipcRenderer.invoke('window:set-borderless', enabled),
  setChromeHeight: (height) => ipcRenderer.invoke('window:set-chrome-height', height),
  setSettingsOpen: (open) => ipcRenderer.invoke('ui:set-settings-open', open),
  listLoadingIcons: () => ipcRenderer.invoke('ui:list-loading-icons'),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),

  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  updateApiSettings: (apiPatch) => ipcRenderer.invoke('api:update', apiPatch),
  updateTvServerSettings: (tvPatch) => ipcRenderer.invoke('tv-server:update', tvPatch),
  getTvServerStatus: () => ipcRenderer.invoke('tv-server:get-status'),
  updateProxy: (proxyPatch) => ipcRenderer.invoke('proxy:update', proxyPatch),
  checkProxyIp: () => ipcRenderer.invoke('proxy:check-ip'),
  savePreset: (preset) => ipcRenderer.invoke('presets:save', preset),
  deletePreset: (id) => ipcRenderer.invoke('presets:delete', id),

  saveSource: (source) => ipcRenderer.invoke('sources:save', source),
  toggleSource: (id, enabled) => ipcRenderer.invoke('sources:toggle', { id, enabled }),
  deleteSource: (id) => ipcRenderer.invoke('sources:delete', id),
  reloadSources: () => ipcRenderer.invoke('sources:reload'),
  openSourcesFile: () => ipcRenderer.invoke('sources:open-file'),
  searchAndProbeSources: (payload) => ipcRenderer.invoke('finder:search-and-probe', payload),
  getScoreboard: (payload) => ipcRenderer.invoke('scoreboard:get', payload),

  clearBlockedLog: () => ipcRenderer.invoke('adblock:clear-log'),
  allowBlockedDomain: (domain) => ipcRenderer.invoke('adblock:allow-domain', domain),
  blockDomain: (domain) => ipcRenderer.invoke('adblock:block-domain', domain),
  syncFilterLists: () => ipcRenderer.invoke('adblock:sync-lists'),

  onStreamStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('stream:status', listener);
    return () => ipcRenderer.removeListener('stream:status', listener);
  },
  onBufferingPrompt: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('stream:buffering-prompt', listener);
    return () => ipcRenderer.removeListener('stream:buffering-prompt', listener);
  },
  onClutchAlert: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('clutch:alert', listener);
    return () => ipcRenderer.removeListener('clutch:alert', listener);
  },
  onClutchExecuteAction: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('clutch:execute-action', listener);
    return () => ipcRenderer.removeListener('clutch:execute-action', listener);
  },
  onStreamBufferingSwitched: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('stream:buffering-switched', listener);
    return () => ipcRenderer.removeListener('stream:buffering-switched', listener);
  },
  onBlockedEvent: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('adblock:event', listener);
    return () => ipcRenderer.removeListener('adblock:event', listener);
  },
  onLoadedDomains: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('adblock:domains', listener);
    return () => ipcRenderer.removeListener('adblock:domains', listener);
  },
  onProbeProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('stream:probe-progress', listener);
    return () => ipcRenderer.removeListener('stream:probe-progress', listener);
  },
  onFinderProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('finder:progress', listener);
    return () => ipcRenderer.removeListener('finder:progress', listener);
  },
  onFinderExternalResults: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('finder:external-results', listener);
    return () => ipcRenderer.removeListener('finder:external-results', listener);
  },
  onSourcesUpdated: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('sources:updated', listener);
    return () => ipcRenderer.removeListener('sources:updated', listener);
  },
  onWindowState: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('window:state', listener);
    return () => ipcRenderer.removeListener('window:state', listener);
  },
  onRemoteCommand: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('remote:command', listener);
    return () => ipcRenderer.removeListener('remote:command', listener);
  },
  onWillblockSampleSaved: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('willblock:sample-saved', listener);
    return () => ipcRenderer.removeListener('willblock:sample-saved', listener);
  },
});
