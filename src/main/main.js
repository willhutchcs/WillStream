'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, WebContentsView, session, ipcMain, shell, nativeImage } = require('electron');

const { parseStreamInput, normalizeUrl } = require('../core/inputParser');
const {
  AdBlocker,
  matchesDomain,
  classifyThirdPartyDomain,
  isSameSiteDomain,
  isMediaRequest,
} = require('../core/adblock');
const { CHAT_OBSERVER_SCRIPT } = require('../core/chatObserverScript');
const { applyOutgoingHeaders, stripFrameRestrictions, normalizeHeaderUrl, cleanUserAgent } = require('../core/networkPolicy');
const { PresetStore } = require('../core/presetStore');
const { SourceFileStore } = require('../core/sourceFileStore');
const { FilterListStore } = require('../core/filterListStore');
const { AUTO_PLAY_SCRIPT } = require('../core/autoPlayScript');
const { COSMETIC_SHIELD_SCRIPT } = require('../core/cosmeticShieldScript');
const { buildElectronProxyConfig } = require('../core/proxyPolicy');
const {
  formatBitrate,
  measureManifestBitrate,
  pickBestBitrateResult,
  assignShortStreamNames,
} = require('../core/bitrateProbe');
const {
  parseKeywords,
  rankMatchedLinks,
  fetchAndScrapeSite,
} = require('../core/siteScraper');
const {
  extractIframesFromHtml,
  fetchAndExtractIframes,
  rankIframeCandidates,
  detectAntiBotGate,
  isSameSiteFamily,
} = require('../core/iframeExtractor');
const { LocalEmbedServer } = require('./embedServer');
const { LocalApiServer } = require('./apiServer');
const { HlsProxyManager, getLanUrls } = require('../core/hlsProxy');
const { createTvHandlers } = require('./tvServer');
const { BufferingTracker, StreamFallbackQueue } = require('../core/streamQueue');
const { computeStreamLayoutBounds } = require('../core/streamLayout');
const { getScoreboard } = require('../core/scoreboardClient');
const { ClutchTracker } = require('../core/clutchDetector');
const { checkForGitUpdates, applyGitUpdate, getLocalGitHeadSync } = require('../core/gitUpdater');
const { isConfirmKey, mapRemoteKeyAction } = require('../core/remoteControl');
const {
  buildFloatingNotifications,
  reconcileNotificationFocus,
  stepNotificationFocus,
  computeFloatingNotificationBounds,
} = require('../core/notificationState');
const {
  INPUT_SIZE: WILLBLOCK_INPUT_SIZE,
  isNbaBroadcast,
  advanceAdDetectionState,
  hotkeyMatchesElectronInput,
  getCorrectedTrainingLabel,
  WillblockClassifier,
  resolveWillblockAssets,
  resolveMenuMusicPath,
  listWillblockVideos,
  resolveWillblockTrainingDir,
  getWillblockTrainingStats,
  saveWillblockTrainingSample,
} = require('../core/willblockClassifier');

const APP_ROOT = path.resolve(__dirname, '../..');

// Allow embedded video players to start playback smoothly inside the standalone window
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');

const STREAM_PARTITION = 'persist:willstream-player';
const MAX_BLOCKED_LOG = 100;
const IS_SMOKE_TEST = process.argv.includes('--smoke-test');
const IS_WILLBLOCK_TEST = process.argv.includes('--willblock-test');
const IS_TV_SERVER = process.argv.includes('--tv-server');

const MAX_STREAM_SLOTS = 4;
const CLUTCH_POLL_INTERVAL_MS = 30_000;
const WILLBLOCK_POLL_INTERVAL_MS = 3000;
const CHAT_POLL_INTERVAL_MS = 750;
const MAX_CHAT_MESSAGES = 45;

let chatOverlayView = null;
let chatMonitorTimer = null;
let chatScanning = false;

let notificationView = null;
let notificationContentHeight = 112;
let currentBufferingPrompt = null;
let currentClutchAlert = null;
let currentGitUpdateAlert = null;
let gitUpdateChecking = false;
const STARTED_GIT_HEAD_SHA = getLocalGitHeadSync(APP_ROOT);
let notifFocusState = { focusedKind: '', focusedButtonIndex: 0 };

const willblockAssets = resolveWillblockAssets(APP_ROOT);
const menuMusicPath = resolveMenuMusicPath(APP_ROOT);
const willblockClassifier = new WillblockClassifier({
  modelPath: willblockAssets.modelPath,
  threshold: 0.6,
});
let willblockMonitorTimer = null;
let willblockScanning = false;

let mainWindow = null;
let streamSlots = [];
let nextSlotNum = 1;
let focusedSlotId = null;
let layoutMode = 'grid';
let isPickerOpen = false;
let sideDrawerWidth = 0;
const clutchTracker = new ClutchTracker();
let clutchMonitorTimer = null;
let latestClutchCandidates = [];
let lastClutchSignature = '';
let presetStore = null;
let sourceFileStore = null;
let sourcesWatcher = null;
let filterListStore = null;
let adBlocker = null;
let embedServer = null;
let apiServer = null;
let tvServerInstance = null;
let hlsProxyManager = null;
let tvServerRuntimeStatus = {
  running: false,
  host: '0.0.0.0',
  port: 17846,
  lanUrls: [],
  authRequired: false,
  activeProxySessions: 0,
  sseClients: 0,
  hasWillblock: false,
  hasBrowserExtractor: true,
  hasThumbnailer: true,
  error: '',
};
let apiRuntimeStatus = { running: false, port: 0, error: '' };
let activeProxyAuth = null;
const proxyAuthAttempts = new Map();
const fallbackQueue = new StreamFallbackQueue();
const bufferingTracker = new BufferingTracker();
let bufferMonitorTimer = null;
let bufferPromptOpen = false;

let currentChromeHeight = 94;
let isBorderless = false;
let isMuted = false;
let isSettingsOpen = false;

function getFocusedSlot() {
  if (streamSlots.length === 0) return null;
  return streamSlots.find((s) => s.id === focusedSlotId) || streamSlots[0];
}

function getSlotByWcId(wcId) {
  if (typeof wcId !== 'number') return null;
  return streamSlots.find((s) => s.wcId === wcId) || null;
}

function serializeSlot(slot) {
  return {
    id: slot.id,
    league: slot.league || '',
    gameId: slot.gameId || '',
    keywords: slot.keywords || '',
    label: slot.label || slot.title || slot.hostname || 'Stream',
    title: slot.title || '',
    url: slot.url || '',
    sourcePageUrl: slot.sourcePageUrl || '',
    hostname: slot.hostname || '',
    bitrateBps: slot.bitrateBps || 0,
    bitrateLabel: slot.bitrateLabel || '',
    videoWidth: slot.videoWidth || 0,
    videoHeight: slot.videoHeight || 0,
    isMuted: Boolean(slot.isMuted),
    willblockEligible: Boolean(slot.willblockEligible),
    adBlocked: Boolean(slot.adBlocked),
    manualAdActive: Boolean(slot.manualAdActive),
    gamePiPActive: Boolean(slot.gamePiPActive),
    adConfidence: slot.adConfidence || 0,
    willblockOverride: Boolean(slot.willblockOverride),
    lastReadingLabel: slot.lastReading?.predictedLabel || '',
    lastReadingConfidence: slot.lastReading
      ? (slot.lastReading.predictedLabel === 'ad'
        ? slot.lastReading.adConfidence
        : slot.lastReading.gameConfidence)
      : 0,
    lastReadingCorrected: Boolean(slot.lastReading?.corrected),
    chatCount: Array.isArray(slot.chatMessages) ? slot.chatMessages.length : 0,
    loading: Boolean(slot.loading),
    error: slot.error || '',
    isFocused: slot.id === (getFocusedSlot()?.id || null),
  };
}

function isWillblockSlotSuppressed(slot) {
  if (!slot?.active || slot.loading) return false;
  if (slot.manualAdActive) return true;
  const settings = presetStore ? presetStore.getSettings() : {};
  return Boolean(
    settings.willblockEnabled !== false &&
    slot.willblockEligible &&
    slot.adBlocked &&
    !slot.willblockOverride
  );
}

function getWillblockMode() {
  const mode = presetStore ? presetStore.getSettings().willblockMode : 'overlay';
  return mode === 'video' || mode === 'game' ? mode : 'overlay';
}

function isSlotOverlayShown(slot) {
  if (!slot?.active || slot.loading) return false;
  if (slot.manualAdActive) return true;
  const settings = presetStore ? presetStore.getSettings() : {};
  if (settings.willblockEnabled === false || !slot.willblockEligible || slot.willblockOverride) {
    return false;
  }
  if (slot.adBlocked) return true;
  return Boolean(slot.gamePiPActive && getWillblockMode() === 'game');
}

function computeGamePipBounds(box) {
  const pipW = Math.max(180, Math.min(440, Math.round(box.width * 0.34)));
  const pipH = Math.max(102, Math.min(Math.round(box.height * 0.44), Math.round((pipW * 9) / 16)));
  const pad = 14;
  const width = Math.min(pipW, box.width);
  const height = Math.min(pipH, box.height);
  return {
    x: box.x + Math.max(0, box.width - width - pad),
    y: box.y + Math.max(0, box.height - height - pad),
    width,
    height,
  };
}

function shouldPlayWillblockMusic() {
  const settings = presetStore ? presetStore.getSettings() : {};
  if (
    isMuted ||
    getWillblockMode() !== 'overlay' ||
    settings.willblockMusicEnabled === false ||
    !willblockAssets.musicPath ||
    isPickerOpen ||
    isSettingsOpen
  ) {
    return false;
  }
  const activeSlots = streamSlots.filter((s) => s.active);
  if (activeSlots.length === 0) return false;
  const hasBlocked = activeSlots.some((s) => isWillblockSlotSuppressed(s));
  if (!hasBlocked) return false;
  const hasAudibleNonBlocked = activeSlots.some(
    (s) => !s.isMuted && !isWillblockSlotSuppressed(s)
  );
  return !hasAudibleNonBlocked;
}

let blockedLog = [];
let blockedCount = 0;
let loadedDomainsMap = new Map();
let domainNotifyTimer = null;
let checkedActiveManifests = new Set();

function syncAdblockerFromSettings(cfg, extra = {}) {
  if (!adBlocker || !cfg) return;
  adBlocker.configure({
    useBuiltin: cfg.useBuiltinAdblock,
    useCommunity: cfg.useCommunityLists !== false,
    autoBlockThirdParty: cfg.autoBlockThirdParty !== false,
    thirdPartyBlockMode: cfg.thirdPartyBlockMode === 'strict' ? 'strict' : 'balanced',
    customRulesText: cfg.customRulesText,
    ...extra,
  });
}

function getLoadedDomainsSnapshot() {
  return Array.from(loadedDomainsMap.values())
    .map((item) => {
      const types = Array.from(item.types);
      const category = classifyThirdPartyDomain(item.domain, types, adBlocker?.mediaHosts);
      return {
        domain: item.domain,
        types,
        count: item.count,
        category,
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 60);
}

function scheduleDomainsEmit() {
  if (domainNotifyTimer) return;
  domainNotifyTimer = setTimeout(() => {
    domainNotifyTimer = null;
    sendToUI('adblock:domains', getLoadedDomainsSnapshot());
  }, 400);
}

function recordLoadedDomain(rawUrl, resourceType = 'other') {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (!host || host === '127.0.0.1' || host === 'localhost' || streamSlots.some((s) => isSameSiteDomain(s.hostname, host))) {
      return;
    }
    const existing = loadedDomainsMap.get(host);
    if (existing) {
      existing.count += 1;
      existing.types.add(resourceType);
    } else {
      loadedDomainsMap.set(host, {
        domain: host,
        types: new Set([resourceType]),
        count: 1,
      });
    }
    scheduleDomainsEmit();
  } catch {
    // Ignore unparseable URLs
  }
}

function sendToUI(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function getStreamSnapshot() {
  const focused = getFocusedSlot();
  if (!focused) {
    return {
      active: false,
      input: '',
      url: '',
      hostname: '',
      label: '',
      title: '',
      allow: '',
      referer: '',
      origin: '',
      autoOriginFromReferer: true,
      applyToSubresources: false,
      wrapInIframe: false,
      stripFrameRestrictions: false,
      adblockEnabled: true,
      autoPlayClick: presetStore ? presetStore.getSettings().autoPlayClick !== false : true,
      bitrateBps: 0,
      bitrateLabel: '',
      videoWidth: 0,
      videoHeight: 0,
      loading: false,
      error: '',
      isMuted,
      blockedCount,
      slots: [],
      focusedSlotId: null,
      layoutMode,
      isPickerOpen,
      playWillblockMusic: false,
      chatOverlayEnabled: Boolean(presetStore?.getSettings()?.chatOverlayEnabled),
    };
  }

  return {
    active: true,
    input: focused.input,
    url: focused.url,
    hostname: focused.hostname,
    label: focused.label || '',
    title: focused.title,
    allow: focused.allow,
    referer: focused.referer,
    origin: focused.origin,
    autoOriginFromReferer: focused.autoOriginFromReferer,
    applyToSubresources: focused.applyToSubresources,
    wrapInIframe: focused.wrapInIframe,
    stripFrameRestrictions: focused.stripFrameRestrictions,
    adblockEnabled: focused.adblockEnabled,
    autoPlayClick: focused.autoPlayClick,
    bitrateBps: focused.bitrateBps,
    bitrateLabel: focused.bitrateLabel,
    videoWidth: focused.videoWidth,
    videoHeight: focused.videoHeight,
    loading: focused.loading,
    error: focused.error,
    isMuted,
    blockedCount,
    slots: streamSlots.map(serializeSlot),
    focusedSlotId: focused.id,
    layoutMode,
    isPickerOpen,
    sideDrawerOpen: sideDrawerWidth > 0,
    playWillblockMusic: shouldPlayWillblockMusic(),
    chatOverlayEnabled: Boolean(presetStore?.getSettings()?.chatOverlayEnabled),
  };
}

function getWindowStateSnapshot() {
  return {
    alwaysOnTop: mainWindow ? mainWindow.isAlwaysOnTop() : false,
    borderless: isBorderless,
    maximized: mainWindow ? mainWindow.isMaximized() : false,
  };
}

function syncAudioMuteState() {
  for (const slot of streamSlots) {
    if (slot.view && !slot.view.webContents.isDestroyed()) {
      const adMuted = isWillblockSlotSuppressed(slot);
      slot.view.webContents.setAudioMuted(Boolean(isMuted || slot.isMuted || adMuted));
    }
  }
}

function updateStreamBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [contentWidth, contentHeight] = mainWindow.getContentSize();
  const topOffset = isBorderless ? 0 : Math.max(0, Math.min(currentChromeHeight, contentHeight));
  const reservedDrawer = sideDrawerWidth > 0 ? Math.min(sideDrawerWidth, Math.floor(contentWidth * 0.48)) : 0;
  const availWidth = Math.max(0, contentWidth - reservedDrawer);

  if (streamSlots.length === 0 || isSettingsOpen || isPickerOpen) {
    for (const slot of streamSlots) {
      if (slot.view && !slot.view.webContents.isDestroyed()) {
        slot.view.setVisible(false);
      }
      if (slot.overlayView && !slot.overlayView.webContents.isDestroyed()) {
        slot.overlayView.setVisible(false);
        sendOverlayState(slot, false);
      }
    }
    if (chatOverlayView && !chatOverlayView.webContents.isDestroyed()) {
      chatOverlayView.setVisible(false);
    }
    const homeNotifItems = !isSettingsOpen && !isPickerOpen ? getActiveFloatingNotificationItems() : [];
    if (homeNotifItems.length > 0) {
      const view = ensureNotificationView();
      if (view && !view.webContents.isDestroyed()) {
        mainWindow.contentView.addChildView(view);
        view.setBounds(
          computeFloatingNotificationBounds({
            contentWidth,
            contentHeight,
            availWidth: contentWidth,
            topOffset,
            measuredHeight: notificationContentHeight,
          })
        );
        view.setVisible(true);
        sendFloatingNotificationsData();
      }
    } else if (notificationView && !notificationView.webContents.isDestroyed()) {
      notificationView.setVisible(false);
    }
    return;
  }
  const focusedIdx = Math.max(0, streamSlots.findIndex((s) => s.id === focusedSlotId));
  const boxes = computeStreamLayoutBounds({
    count: streamSlots.length,
    layoutMode,
    focusedIndex: focusedIdx,
    contentWidth: availWidth,
    contentHeight,
    topOffset,
  });

  let focusedBox = null;
  const focusedSlot = getFocusedSlot();

  streamSlots.forEach((slot, idx) => {
    if (!slot.view || slot.view.webContents.isDestroyed()) return;
    const box = boxes[idx];
    if (!box) {
      slot.view.setVisible(false);
      if (slot.overlayView && !slot.overlayView.webContents.isDestroyed()) {
        slot.overlayView.setVisible(false);
        sendOverlayState(slot, false);
      }
      return;
    }
    if (focusedSlot && slot.id === focusedSlot.id) {
      focusedBox = box;
    }
    const showOverlay = isSlotOverlayShown(slot);
    if (showOverlay && slot.overlayView && !slot.overlayView.webContents.isDestroyed()) {
      const pipActive = Boolean(slot.manualAdActive || (slot.gamePiPActive && !slot.adBlocked && getWillblockMode() === 'game'));
      const wasVisible = Boolean(slot.overlayVisible);
      slot.overlayView.setBounds(box);
      slot.overlayView.setVisible(true);
      slot.overlayVisible = true;
      if (pipActive) {
        mainWindow.contentView.addChildView(slot.view);
        slot.view.setBounds(computeGamePipBounds(box));
        slot.view.setVisible(true);
      } else {
        mainWindow.contentView.addChildView(slot.overlayView);
        slot.view.setBounds(box);
        slot.view.setVisible(true);
      }
      sendOverlayState(slot, true);
      if (!wasVisible && getWillblockMode() === 'game' && (!pipActive || slot.manualAdActive)) {
        slot.overlayView.webContents.focus();
      }
    } else {
      slot.view.setVisible(true);
      slot.view.setBounds(box);
      if (slot.overlayView && !slot.overlayView.webContents.isDestroyed()) {
        slot.overlayVisible = false;
        slot.overlayView.setVisible(false);
        sendOverlayState(slot, false);
      }
    }
  });

  const chatEnabled = Boolean(presetStore?.getSettings()?.chatOverlayEnabled);
  if (chatEnabled && focusedSlot && focusedBox && !isSlotOverlayShown(focusedSlot)) {
    const view = ensureChatOverlayView();
    if (view && !view.webContents.isDestroyed()) {
      mainWindow.contentView.addChildView(view);
      view.setBounds(computeChatOverlayBounds(focusedBox));
      view.setVisible(true);
      sendChatOverlayData(focusedSlot);
    }
  } else if (chatOverlayView && !chatOverlayView.webContents.isDestroyed()) {
    chatOverlayView.setVisible(false);
  }

  const notifItems = getActiveFloatingNotificationItems();
  if (notifItems.length > 0) {
    const view = ensureNotificationView();
    if (view && !view.webContents.isDestroyed()) {
      mainWindow.contentView.addChildView(view);
      view.setBounds(
        computeFloatingNotificationBounds({
          contentWidth,
          contentHeight,
          availWidth,
          topOffset,
          measuredHeight: notificationContentHeight,
        })
      );
      view.setVisible(true);
      sendFloatingNotificationsData();
    }
  } else if (notificationView && !notificationView.webContents.isDestroyed()) {
    notificationView.setVisible(false);
  }
}

function recordBlocked(url, reason, resourceType = 'other') {
  blockedCount += 1;
  const entry = {
    id: `${Date.now()}-${blockedCount}`,
    url,
    reason,
    resourceType,
    timestamp: new Date().toISOString(),
  };
  blockedLog.unshift(entry);
  if (blockedLog.length > MAX_BLOCKED_LOG) {
    blockedLog = blockedLog.slice(0, MAX_BLOCKED_LOG);
  }
  sendToUI('adblock:event', {
    entry,
    blockedCount,
    blockedLog,
  });
}

function attachShortcuts(webContents) {
  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    const key = (input.key || '').toLowerCase();
    const cfg = presetStore ? presetStore.getSettings() : {};

    if (
      !input.isAutoRepeat &&
      cfg.trainingEnabled !== false &&
      !isSettingsOpen &&
      !isPickerOpen &&
      streamSlots.length > 0
    ) {
      const matchedMistake = hotkeyMatchesElectronInput(cfg.trainingMistakeHotkey || 'F6', input);
      if (matchedMistake) {
        const focused = getFocusedSlot();
        if (focused && focused.active && !focused.loading) {
          event.preventDefault();
          reportWrongWillblockReading(focused.id);
        }
        return;
      }
    }
    if (
      !input.isAutoRepeat &&
      ((mod && key === 'h') ||
        input.key === 'F9' ||
        input.key === 'F11' ||
        (!mod && !input.alt && !input.meta && !input.control && !input.shift && key === 'b' && !isSettingsOpen))
    ) {
      event.preventDefault();
      setBorderless(!isBorderless);
      return;
    }
    if (
      !input.isAutoRepeat &&
      !mod &&
      !input.alt &&
      !input.meta &&
      !input.control &&
      !input.shift &&
      key === 'c' &&
      !isSettingsOpen &&
      streamSlots.length > 0
    ) {
      event.preventDefault();
      setChatOverlayEnabled(!Boolean(presetStore?.getSettings()?.chatOverlayEnabled));
      return;
    }
    if (mod && key === 't') {
      event.preventDefault();
      if (mainWindow) {
        const next = !mainWindow.isAlwaysOnTop();
        mainWindow.setAlwaysOnTop(next, 'floating');
        presetStore.updateSettings({ alwaysOnTop: next });
        sendToUI('window:state', getWindowStateSnapshot());
      }
      return;
    }
    if (mod && key === 'm') {
      event.preventDefault();
      if (streamSlots.length > 0) {
        isMuted = !isMuted;
        syncAudioMuteState();
        sendToUI('stream:status', getStreamSnapshot());
      }
      return;
    }
    if (hasVisibleFloatingNotifications()) {
      const focused = getFocusedSlot();
      const inRetroGame = Boolean(
        focused &&
        isSlotOverlayShown(focused) &&
        getWillblockMode() === 'game' &&
        !focused.gamePiPActive &&
        !focused.manualAdActive
      );
      if (!inRetroGame || (notificationView && webContents === notificationView.webContents)) {
        const items = getActiveFloatingNotificationItems();
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(input.key)) {
          event.preventDefault();
          notifFocusState = stepNotificationFocus(items, notifFocusState, input.key);
          sendFloatingNotificationsData();
          return;
        }
        if (isConfirmKey(input.key) && !input.isAutoRepeat && !mod && !input.alt && !input.meta && !input.control) {
          event.preventDefault();
          executeFocusedNotificationAction();
          return;
        }
        if (input.key === 'Escape' && !input.isAutoRepeat && !isSettingsOpen && !isPickerOpen && sideDrawerWidth === 0) {
          event.preventDefault();
          dismissFocusedFloatingNotification();
          return;
        }
      }
    }
    if (!input.isAutoRepeat) {
      const focused = getFocusedSlot();
      const inRetroGame = Boolean(
        focused &&
        isSlotOverlayShown(focused) &&
        getWillblockMode() === 'game' &&
        !focused.gamePiPActive &&
        !focused.manualAdActive
      );
      const remoteCmd = mapRemoteKeyAction(input, {
        hasStream: streamSlots.length > 0,
        slotsCount: streamSlots.length,
        settingsOpen: isSettingsOpen,
        pickerOpen: isPickerOpen,
        hasFloatingNotif: hasVisibleFloatingNotifications(),
        inRetroGame,
      });
      if (remoteCmd && remoteCmd.action !== 'confirm') {
        if (remoteCmd.preventDefault) event.preventDefault();
        handleRemoteCommand(remoteCmd.action);
        return;
      }
    }
    if (
      !input.isAutoRepeat &&
      !mod &&
      !input.alt &&
      !input.meta &&
      !input.control &&
      !input.shift &&
      key === 'p' &&
      !isSettingsOpen &&
      !isPickerOpen &&
      streamSlots.length > 0
    ) {
      const focused = getFocusedSlot();
      if (focused && focused.active && !focused.loading) {
        event.preventDefault();
        toggleManualAd(focused.id);
      }
      return;
    }
    if (mod && key === 'b') {
      const focused = getFocusedSlot();
      if (focused && focused.willblockEligible) {
        event.preventDefault();
        toggleWillblockOverride(focused.id);
      }
      return;
    }
    if (input.key === 'Escape' && !isSettingsOpen && !isPickerOpen && sideDrawerWidth === 0) {
      const focused = getFocusedSlot();
      if (focused && (focused.gamePiPActive || focused.manualAdActive)) {
        event.preventDefault();
        returnFromGamePiP(focused.id);
        return;
      }
    }
    if ((mod && key === 'r') || input.key === 'F5') {
      const focused = getFocusedSlot();
      if (focused && focused.view && !focused.view.webContents.isDestroyed()) {
        event.preventDefault();
        focused.view.webContents.reloadIgnoringCache();
      }
    }
  });
}

function triggerCosmeticShieldAllFrames(targetSlot) {
  const settings = presetStore.getSettings();
  const slots = targetSlot ? [targetSlot] : streamSlots;
  if (settings.cosmeticShield === false) return;

  for (const slot of slots) {
    if (!slot?.active || !slot.adblockEnabled || !slot.view || slot.view.webContents.isDestroyed()) {
      continue;
    }
    const mainFrame = slot.view.webContents.mainFrame;
    if (!mainFrame) continue;

    for (const frame of mainFrame.framesInSubtree) {
      const frameUrl = frame.url || '';
      if (!frameUrl || frameUrl === 'about:blank' || frameUrl.startsWith('http://127.0.0.1:')) {
        continue;
      }
      if (adBlocker.evaluate(frameUrl).blocked) {
        continue;
      }
      frame.executeJavaScript(COSMETIC_SHIELD_SCRIPT, false).catch(() => {});
    }
  }
}

function triggerAutoPlayAllFrames(targetSlot) {
  const slots = targetSlot ? [targetSlot] : streamSlots;
  for (const slot of slots) {
    if (!slot?.active || !slot.autoPlayClick || !slot.view || slot.view.webContents.isDestroyed()) {
      continue;
    }
    const mainFrame = slot.view.webContents.mainFrame;
    if (!mainFrame) continue;

    for (const frame of mainFrame.framesInSubtree) {
      const frameUrl = frame.url || '';
      if (!frameUrl || frameUrl === 'about:blank' || frameUrl.startsWith('http://127.0.0.1:')) {
        continue;
      }
      if (slot.adblockEnabled && adBlocker.evaluate(frameUrl).blocked) {
        continue;
      }
      frame.executeJavaScript(AUTO_PLAY_SCRIPT, true).catch(() => {
        // Frame may have navigated or been destroyed mid-execution
      });
    }
  }
}

function setBorderless(enabled) {
  isBorderless = Boolean(enabled);
  presetStore.updateSettings({ borderless: isBorderless });
  updateStreamBounds();
  sendToUI('window:state', getWindowStateSnapshot());
}

function getWebRtcPolicy(proxySettings) {
  if (proxySettings && proxySettings.enabled && proxySettings.blockWebRtcLeaks !== false) {
    return 'disable_non_proxied_udp';
  }
  return 'default';
}

async function applyProxyToSession(targetSession, proxySettings, closeExisting = false) {
  const { config, auth } = buildElectronProxyConfig(proxySettings);
  activeProxyAuth = auth;
  await targetSession.setProxy(config);
  if (closeExisting && typeof targetSession.closeAllConnections === 'function') {
    await targetSession.closeAllConnections();
  }
  const rtcPolicy = getWebRtcPolicy(proxySettings);
  for (const slot of streamSlots) {
    if (slot.view && !slot.view.webContents.isDestroyed()) {
      slot.view.webContents.setWebRTCIPHandlingPolicy(rtcPolicy);
    }
  }
}

function setupStreamSession() {
  const streamSession = session.fromPartition(STREAM_PARTITION);
  const chromeUa = cleanUserAgent(streamSession.getUserAgent());
  if (chromeUa) {
    streamSession.setUserAgent(chromeUa);
  }

  streamSession.webRequest.onBeforeRequest((details, callback) => {
    const slot = getSlotByWcId(details.webContentsId) || getFocusedSlot();
    if (!slot || !slot.active || !slot.adblockEnabled) {
      callback({ cancel: false });
      return;
    }

    // Never block the primary target URL itself
    if (details.url === slot.url) {
      callback({ cancel: false });
      return;
    }

    const result = adBlocker.evaluate(details.url, {
      firstPartyHost: slot.hostname,
      resourceType: details.resourceType,
    });
    if (result.blocked) {
      recordBlocked(details.url, result.reason, details.resourceType);
      callback({ cancel: true });
      return;
    }

    recordLoadedDomain(details.url, details.resourceType);
    const manifestKey = `${slot.id}:${details.url}`;
    if (isManifestUrlOrType(details.url) && !checkedActiveManifests.has(manifestKey)) {
      checkedActiveManifests.add(manifestKey);
      inspectActiveStreamManifest(details.url, slot);
    }
    callback({ cancel: false });
  });

  streamSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const slot = getSlotByWcId(details.webContentsId) || getFocusedSlot();
    if (!slot) {
      callback({ requestHeaders: details.requestHeaders });
      return;
    }
    const requestHeaders = applyOutgoingHeaders(details.requestHeaders, details.url, {
      referer: slot.referer,
      origin: slot.origin,
      autoOriginFromReferer: slot.autoOriginFromReferer,
      applyToSubresources: slot.applyToSubresources,
      resourceType: details.resourceType,
      targetUrl: slot.url,
      referrer: details.referrer,
    });
    callback({ requestHeaders });
  });

  streamSession.webRequest.onHeadersReceived((details, callback) => {
    const slot = getSlotByWcId(details.webContentsId) || getFocusedSlot();
    if (slot && slot.active) {
      const ctHeader = details.responseHeaders
        ? details.responseHeaders['content-type'] || details.responseHeaders['Content-Type']
        : null;
      const ct = Array.isArray(ctHeader) ? ctHeader[0] : ctHeader || '';
      const manifestKey = `${slot.id}:${details.url}`;
      if (isManifestUrlOrType(details.url, ct) && !checkedActiveManifests.has(manifestKey)) {
        checkedActiveManifests.add(manifestKey);
        inspectActiveStreamManifest(details.url, slot);
      }
    }
    if (slot && (slot.wrapInIframe || slot.stripFrameRestrictions)) {
      const responseHeaders = stripFrameRestrictions(details.responseHeaders || {});
      callback({ responseHeaders });
      return;
    }
    callback({ cancel: false });
  });
}

async function inspectActiveStreamManifest(manifestUrl, slot) {
  if (!slot || !slot.active) return;
  try {
    const streamSession = session.fromPartition(STREAM_PARTITION);
    const measured = await measureManifestBitrate(manifestUrl, {
      fetchImpl: (u, init) => streamSession.fetch(u, init),
      referer: slot.url || undefined,
      origin: slot.url ? new URL(slot.url).origin : undefined,
      timeoutMs: 6000,
    });
    if (!slot.active || !measured.ok) return;
    if (measured.bitrateBps > (slot.bitrateBps || 0)) {
      slot.bitrateBps = measured.bitrateBps;
      slot.bitrateLabel = formatBitrate(measured.bitrateBps);
    }
    if (measured.width && measured.height && !slot.videoWidth) {
      slot.videoWidth = measured.width;
      slot.videoHeight = measured.height;
    }
    sendToUI('stream:status', getStreamSnapshot());
  } catch {
    // Ignore passive manifest probe failures
  }
}

async function sampleVideoStatsAcrossFrames(wc, sampleWindowMs = 1200) {
  const readStatsScript = `(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    let best = null;
    for (const v of videos) {
      const bytes = (v.webkitVideoDecodedByteCount || 0) + (v.webkitAudioDecodedByteCount || 0);
      const area = (v.videoWidth || 0) * (v.videoHeight || 0);
      if (!best || bytes > best.bytes || area > best.area || v.readyState > best.readyState) {
        best = {
          width: v.videoWidth || 0,
          height: v.videoHeight || 0,
          area,
          readyState: v.readyState || 0,
          paused: Boolean(v.paused),
          bytes,
        };
      }
    }
    return best;
  })()`;

  const readBest = async () => {
    if (!wc || wc.isDestroyed() || !wc.mainFrame) return null;
    let best = null;
    for (const frame of wc.mainFrame.framesInSubtree) {
      const info = await frame.executeJavaScript(readStatsScript).catch(() => null);
      if (info && info.readyState >= 1) {
        if (!best || info.bytes > best.bytes || info.area > best.area) {
          best = info;
        }
      }
    }
    return best;
  };

  const t1 = Date.now();
  const s1 = await readBest();
  if (!s1) return null;

  if (sampleWindowMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, sampleWindowMs));
    const t2 = Date.now();
    const s2 = await readBest();
    if (s2 && s2.bytes > s1.bytes && t2 > t1) {
      const measuredBps = Math.round(((s2.bytes - s1.bytes) * 8 * 1000) / (t2 - t1));
      return {
        width: s2.width || s1.width,
        height: s2.height || s1.height,
        readyState: s2.readyState,
        measuredBps,
      };
    }
    if (s2) {
      return {
        width: s2.width || s1.width,
        height: s2.height || s1.height,
        readyState: s2.readyState,
        measuredBps: 0,
      };
    }
  }

  return {
    width: s1.width,
    height: s1.height,
    readyState: s1.readyState,
    measuredBps: 0,
  };
}

function stopBufferMonitor() {
  if (bufferMonitorTimer) {
    clearInterval(bufferMonitorTimer);
    bufferMonitorTimer = null;
  }
}

function evaluateClutchAlertsFromCache() {
  const nextAlert = clutchTracker.pickNextAlert(latestClutchCandidates, streamSlots);
  const sig = nextAlert
    ? `${nextAlert.game.gameId}:${nextAlert.phase}:${nextAlert.game.awayTeam?.score}-${nextAlert.game.homeTeam?.score}:${nextAlert.game.statusLabel}`
    : 'none';
  if (sig === lastClutchSignature) return;
  lastClutchSignature = sig;
  currentClutchAlert = nextAlert || null;
  sendToUI('clutch:alert', nextAlert);
  const clutchPayload = {
    alert: nextAlert || null,
    alerts: latestClutchCandidates
      .filter((item) => item?.game && item.game.status === 'live')
      .filter((item) => Number(item.game.period || 0) >= 4)
      .slice(0, 8),
    updatedAt: new Date().toISOString(),
  };
  if (apiServer) {
    apiServer.broadcastEvent('clutch', clutchPayload);
  }
  const tvCfg = presetStore ? presetStore.getSettings().tvServer : null;
  if (tvServerInstance && (!tvCfg || tvCfg.autoBroadcastClutch !== false)) {
    tvServerInstance.broadcastEvent('clutch', clutchPayload);
  }
  updateStreamBounds();
}

async function pollClutchGames() {
  try {
    const [nbaRes, nflRes] = await Promise.allSettled([
      getScoreboard(undefined, 'nba'),
      getScoreboard(undefined, 'nfl'),
    ]);
    const candidates = [];
    if (nbaRes.status === 'fulfilled' && Array.isArray(nbaRes.value?.games)) {
      for (const game of nbaRes.value.games) {
        candidates.push({ game, league: 'nba' });
      }
    }
    if (nflRes.status === 'fulfilled' && Array.isArray(nflRes.value?.games)) {
      for (const game of nflRes.value.games) {
        candidates.push({ game, league: 'nfl' });
      }
    }
    latestClutchCandidates = candidates;
    evaluateClutchAlertsFromCache();
  } catch {
    // Ignore transient clutch poll errors
  }
}

function stopClutchMonitor() {
  if (clutchMonitorTimer) {
    clearInterval(clutchMonitorTimer);
    clutchMonitorTimer = null;
  }
}

function startClutchMonitor() {
  stopClutchMonitor();
  setTimeout(() => {
    pollClutchGames();
  }, 5000);
  clutchMonitorTimer = setInterval(() => {
    pollClutchGames();
  }, CLUTCH_POLL_INTERVAL_MS);
}

function startBufferMonitor() {
  stopBufferMonitor();
  const sampleScript = `(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    let best = null;
    for (const v of videos) {
      const area = (v.videoWidth || 0) * (v.videoHeight || 0);
      if (!best || (!v.paused && best.paused) || area > best.area) {
        best = {
          hasVideo: true,
          paused: Boolean(v.paused),
          ended: Boolean(v.ended),
          readyState: v.readyState || 0,
          currentTime: typeof v.currentTime === 'number' ? v.currentTime : 0,
          area,
        };
      }
    }
    return best;
  })()`;

  bufferMonitorTimer = setInterval(async () => {
    const focused = getFocusedSlot();
    if (
      !focused ||
      !focused.active ||
      focused.loading ||
      bufferPromptOpen ||
      !focused.view ||
      focused.view.webContents.isDestroyed() ||
      presetStore.getSettings().bufferingFallbackPrompt === false
    ) {
      return;
    }

    const nextCandidate = fallbackQueue.peekNext();
    if (!nextCandidate) return;

    const wc = focused.view.webContents;
    if (!wc.mainFrame) return;

    let bestSample = null;
    for (const frame of wc.mainFrame.framesInSubtree) {
      const sample = await frame.executeJavaScript(sampleScript).catch(() => null);
      if (sample && sample.hasVideo) {
        if (!bestSample || (!sample.paused && bestSample.paused) || sample.area > bestSample.area) {
          bestSample = sample;
        }
      }
    }

    if (!focused.active || bufferPromptOpen) return;

    const result = bufferingTracker.recordSample({
      active: focused.active,
      hasVideo: Boolean(bestSample && bestSample.hasVideo),
      paused: bestSample ? bestSample.paused : false,
      ended: bestSample ? bestSample.ended : false,
      readyState: bestSample ? bestSample.readyState : 0,
      currentTime: bestSample ? bestSample.currentTime : 0,
    });

    if (result.shouldPrompt) {
      setBufferingPromptState({
        reason: result.reason,
        current: {
          title: focused.label || focused.title,
          bitrateBps: focused.bitrateBps,
          bitrateLabel: focused.bitrateLabel,
          width: focused.videoWidth,
          height: focused.videoHeight,
        },
        next: nextCandidate,
      });
    }
  }, 1000);
}

function isMostlyBlankBitmap(bitmap) {
  if (!bitmap || bitmap.length < 4) return true;
  const totalPixels = Math.floor(bitmap.length / 4);
  const step = Math.max(1, Math.floor(totalPixels / 120));
  let minVal = 255;
  let maxVal = 0;
  for (let p = 0; p < totalPixels; p += step) {
    const off = p * 4;
    const lum = Math.max(bitmap[off], bitmap[off + 1], bitmap[off + 2]);
    if (lum < minVal) minVal = lum;
    if (lum > maxVal) maxVal = lum;
  }
  return maxVal < 10 || maxVal - minVal < 8;
}

function pickWillblockVideoUrl(slot) {
  const videos = listWillblockVideos(APP_ROOT);
  if (videos.length === 0) return '';
  if (videos.length === 1) return pathToFileURL(videos[0]).href;
  const prevUrl = slot?.adVideoUrl || '';
  const pool = videos.filter((v) => pathToFileURL(v).href !== prevUrl);
  const chosen = pool[Math.floor(Math.random() * pool.length)] || videos[0];
  return pathToFileURL(chosen).href;
}

function sendOverlayState(slot, activeOverride = null) {
  if (!slot?.overlayView || slot.overlayView.webContents.isDestroyed()) return;
  const active = typeof activeOverride === 'boolean' ? activeOverride : isSlotOverlayShown(slot);
  const mode = getWillblockMode();
  const manualAd = Boolean(active && slot.manualAdActive);
  const pipActive = Boolean(active && (manualAd || (slot.gamePiPActive && !slot.adBlocked && mode === 'game')));
  if (active && mode === 'video' && !slot.adVideoUrl) {
    slot.adVideoUrl = pickWillblockVideoUrl(slot);
  }
  const videos = listWillblockVideos(APP_ROOT);
  const cfg = presetStore ? presetStore.getSettings() : {};
  slot.overlayView.webContents.send('willblock:overlay-state', {
    active,
    manualAd,
    pipActive,
    mode,
    muted: Boolean(isMuted),
    label: slot.label || slot.title || slot.hostname || 'NBA Stream',
    adConfidence: slot.adConfidence || 0,
    videoUrl: slot.adVideoUrl || '',
    videoCount: videos.length,
    trainingEnabled: cfg.trainingEnabled !== false,
    trainingMistakeHotkey: cfg.trainingMistakeHotkey || 'F6',
    lastReadingLabel: slot.lastReading?.predictedLabel || '',
    lastReadingCorrected: Boolean(slot.lastReading?.corrected),
  });
}

function ensureSlotOverlayView(slot) {
  if (!slot || !mainWindow || mainWindow.isDestroyed()) return null;
  if (slot.overlayView && !slot.overlayView.webContents.isDestroyed()) {
    return slot.overlayView;
  }

  const overlayView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'willblock-overlay-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  overlayView.setBackgroundColor('#06080c');
  overlayView.setVisible(false);
  mainWindow.contentView.addChildView(overlayView);
  attachShortcuts(overlayView.webContents);

  overlayView.webContents.on('did-finish-load', () => {
    sendOverlayState(slot);
  });

  const imgUrl = willblockAssets.overlayPath ? pathToFileURL(willblockAssets.overlayPath).href : '';
  overlayView.webContents.loadFile(path.join(__dirname, '../renderer/willblock-overlay.html'), {
    query: {
      slotId: slot.id,
      img: imgUrl,
    },
  }).catch(() => {});

  slot.overlayView = overlayView;
  return overlayView;
}

function toggleWillblockOverride(slotId) {
  const target = slotId ? streamSlots.find((s) => s.id === slotId) : getFocusedSlot();
  if (!target) return getStreamSnapshot();
  target.willblockOverride = !target.willblockOverride;
  target.adConsecutiveHits = 0;
  if (target.willblockOverride) {
    target.adBlocked = false;
    target.gamePiPActive = false;
    target.manualAdActive = false;
  }
  syncAudioMuteState();
  updateStreamBounds();
  sendToUI('stream:status', getStreamSnapshot());
  return getStreamSnapshot();
}

function toggleManualAd(slotId) {
  const target = slotId ? streamSlots.find((s) => s.id === slotId) : getFocusedSlot();
  if (!target || !target.active || target.loading) return getStreamSnapshot();
  target.manualAdActive = !target.manualAdActive;
  target.adConsecutiveHits = 0;
  if (target.manualAdActive) {
    target.willblockOverride = false;
    target.gamePiPActive = false;
    target.adVideoUrl = '';
    ensureSlotOverlayView(target);
  }
  syncAudioMuteState();
  updateStreamBounds();
  if (!target.manualAdActive && target.view && !target.view.webContents.isDestroyed()) {
    target.view.webContents.focus();
  }
  sendToUI('stream:status', getStreamSnapshot());
  return getStreamSnapshot();
}

function returnFromGamePiP(slotId) {
  const target = slotId ? streamSlots.find((s) => s.id === slotId) : getFocusedSlot();
  if (!target) return getStreamSnapshot();
  target.gamePiPActive = false;
  target.manualAdActive = false;
  syncAudioMuteState();
  updateStreamBounds();
  if (target.view && !target.view.webContents.isDestroyed()) {
    target.view.webContents.focus();
  }
  sendToUI('stream:status', getStreamSnapshot());
  return getStreamSnapshot();
}

function getWillblockTrainingRoot() {
  return resolveWillblockTrainingDir(APP_ROOT, app.getPath('userData'));
}

let isRetrainingModel = false;

function reportWrongWillblockReading(slotId) {
  const cfg = presetStore ? presetStore.getSettings() : {};
  if (cfg.trainingEnabled === false) {
    return { ok: false, error: 'Training mistake capture is disabled in Settings -> Training.' };
  }
  const target = slotId ? streamSlots.find((s) => s.id === slotId) : getFocusedSlot();
  if (!target || !target.active || target.loading) {
    return { ok: false, error: 'No active stream ready to report.' };
  }
  const reading = target.lastReading;
  if (!reading || !reading.captureImage || reading.captureImage.isEmpty()) {
    return { ok: false, error: 'No Willblock reading yet — wait up to 3s for the next check.' };
  }
  if (reading.corrected) {
    return { ok: false, error: 'Already logged this reading — wait for the next 3s check.' };
  }

  try {
    const predictedLabel = reading.predictedLabel;
    const correctedLabel = getCorrectedTrainingLabel(predictedLabel);
    const jpegBuf = reading.captureImage.toJPEG(95);
    const result = saveWillblockTrainingSample(
      getWillblockTrainingRoot(),
      correctedLabel,
      jpegBuf,
      target.label || target.title || target.hostname
    );
    reading.corrected = true;
    result.predictedLabel = predictedLabel;

    // If model falsely classified gameplay as an ad, restore the stream immediately
    if (predictedLabel === 'ad' && correctedLabel === 'game') {
      target.adBlocked = false;
      target.adConsecutiveHits = 0;
      target.gamePiPActive = false;
      syncAudioMuteState();
      updateStreamBounds();
    }

    sendToUI('willblock:sample-saved', result);
    if (target.overlayView && !target.overlayView.webContents.isDestroyed()) {
      target.overlayView.webContents.send('willblock:sample-saved', result);
    }
    sendToUI('stream:status', getStreamSnapshot());
    return result;
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

function execFileAsync(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function findPythonWithTorch() {
  const home = os.homedir();
  const candidates = [];

  if (process.env.WILLBLOCK_PYTHON) {
    candidates.push({ cmd: process.env.WILLBLOCK_PYTHON, prefix: [] });
  }

  const localVenvPy = process.platform === 'win32'
    ? path.join(APP_ROOT, 'willblock', '.venv', 'Scripts', 'python.exe')
    : path.join(APP_ROOT, 'willblock', '.venv', 'bin', 'python');
  if (fs.existsSync(localVenvPy)) {
    candidates.push({ cmd: localVenvPy, prefix: [] });
  }

  if (process.platform === 'win32') {
    for (const rootName of ['anaconda3', 'miniconda3']) {
      const base = path.join(home, rootName);
      const envsDir = path.join(base, 'envs');
      try {
        for (const entry of fs.readdirSync(envsDir, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            const envPy = path.join(envsDir, entry.name, 'python.exe');
            if (fs.existsSync(envPy)) candidates.push({ cmd: envPy, prefix: [] });
          }
        }
      } catch {
        // Ignore missing conda envs dir
      }
      const rootPy = path.join(base, 'python.exe');
      if (fs.existsSync(rootPy)) candidates.push({ cmd: rootPy, prefix: [] });
    }
    candidates.push({ cmd: 'py', prefix: ['-3'] });
  }

  candidates.push({ cmd: 'python3', prefix: [] });
  candidates.push({ cmd: 'python', prefix: [] });

  for (const cand of candidates) {
    try {
      await execFileAsync(cand.cmd, [...cand.prefix, '-c', 'import torch, torchvision, onnx'], {
        timeout: 10000,
      });
      return cand;
    } catch {
      // Try next Python installation
    }
  }
  return null;
}

async function retrainWillblockModel() {
  if (isRetrainingModel) {
    return { ok: false, error: 'Model retraining is already in progress.' };
  }
  const dataDir = getWillblockTrainingRoot();
  const stats = getWillblockTrainingStats(dataDir);
  if (!stats.total) {
    return { ok: false, error: 'No mistake screenshots saved yet. Report wrong readings while watching first.' };
  }

  const retrainScript = path.join(APP_ROOT, 'willblock', 'retrain.py');
  if (!fs.existsSync(retrainScript)) {
    return { ok: false, error: `Retrain script not found at ${retrainScript}` };
  }

  const py = await findPythonWithTorch();
  if (!py) {
    return {
      ok: false,
      error: 'Python with PyTorch, torchvision, and onnx was not found. Set WILLBLOCK_PYTHON or install: pip install torch torchvision onnx',
    };
  }

  const weightsPath = path.join(APP_ROOT, 'willblock', 'Willblock-main', 'nba_vs_ad.pth');
  const onnxPath = willblockAssets.modelPath || path.join(APP_ROOT, 'willblock', 'nba_vs_ad.onnx');

  isRetrainingModel = true;
  try {
    const { stdout } = await execFileAsync(
      py.cmd,
      [
        ...py.prefix,
        retrainScript,
        '--data-dir',
        dataDir,
        '--weights',
        weightsPath,
        '--onnx',
        onnxPath,
      ],
      { timeout: 10 * 60 * 1000, windowsHide: true }
    );

    const match = String(stdout || '').match(/RETRAIN_RESULT=(\{.*\})/);
    const parsed = match ? JSON.parse(match[1]) : { ok: true };
    if (!parsed.ok) {
      return { ok: false, error: parsed.error || 'Retrain failed.' };
    }

    willblockClassifier.modelPath = onnxPath;
    await willblockClassifier.reloadModel();
    willblockAssets.modelPath = onnxPath;

    for (const s of streamSlots) {
      s.adConsecutiveHits = 0;
      s.lastReading = null;
    }
    sendToUI('stream:status', getStreamSnapshot());

    return {
      ...parsed,
      ok: true,
      stats: getWillblockTrainingStats(dataDir),
    };
  } catch (err) {
    const errOut = String(err?.stderr || err?.message || err);
    const match = errOut.match(/RETRAIN_RESULT=(\{.*\})/);
    if (match) {
      try {
        const parsedErr = JSON.parse(match[1]);
        return { ok: false, error: parsedErr.error || errOut };
      } catch {
        // Fall through
      }
    }
    return { ok: false, error: errOut.slice(0, 300) };
  } finally {
    isRetrainingModel = false;
  }
}

function stopWillblockMonitor() {
  if (willblockMonitorTimer) {
    clearInterval(willblockMonitorTimer);
    willblockMonitorTimer = null;
  }
}

function startWillblockMonitor() {
  stopWillblockMonitor();
  if (!willblockAssets.modelPath) return;

  willblockMonitorTimer = setInterval(async () => {
    if (willblockScanning) return;
    const settings = presetStore ? presetStore.getSettings() : {};
    if (settings.willblockEnabled === false || isSettingsOpen || isPickerOpen) {
      return;
    }

    const now = Date.now();
    const candidates = streamSlots.filter(
      (s) =>
        s.active &&
        !s.loading &&
        s.willblockEligible &&
        !s.willblockOverride &&
        !s.manualAdActive &&
        s.view &&
        !s.view.webContents.isDestroyed() &&
        now - (s.loadedAt || 0) >= 1500
    );
    if (candidates.length === 0) return;

    willblockScanning = true;
    try {
      willblockClassifier.setThreshold(
        typeof settings.willblockConfidenceThreshold === 'number'
          ? settings.willblockConfidenceThreshold
          : 0.6
      );

      for (const slot of candidates) {
        if (!slot.active || slot.loading || slot.willblockOverride || slot.manualAdActive || !slot.view || slot.view.webContents.isDestroyed()) {
          continue;
        }
        const capture = await slot.view.webContents.capturePage().catch(() => null);
        if (!capture || capture.isEmpty()) continue;

        const resized = capture.resize({
          width: WILLBLOCK_INPUT_SIZE,
          height: WILLBLOCK_INPUT_SIZE,
          quality: 'good',
        });
        const sz = resized.getSize();
        if (!sz.width || !sz.height) continue;

        const bmp = resized.toBitmap();
        if (isMostlyBlankBitmap(bmp)) continue;

        const pred = await willblockClassifier.classifyBitmap(bmp, sz.width, sz.height).catch(() => null);
        if (!pred || !slot.active || slot.loading || slot.willblockOverride) continue;

        const prevBlocked = Boolean(slot.adBlocked);
        slot.adConfidence = pred.adConfidence;
        slot.lastReading = {
          id: `${slot.id}-${Date.now()}`,
          predictedLabel: pred.isAd ? 'ad' : 'game',
          adConfidence: pred.adConfidence,
          gameConfidence: pred.gameConfidence,
          capturedAt: Date.now(),
          captureImage: capture,
          corrected: false,
        };
        const nextAdState = advanceAdDetectionState(
          { adBlocked: prevBlocked, consecutiveAds: slot.adConsecutiveHits },
          Boolean(pred.isAd)
        );
        slot.adBlocked = nextAdState.adBlocked;
        slot.adConsecutiveHits = nextAdState.consecutiveAds;

        if (slot.adBlocked) {
          if (!prevBlocked) {
            slot.adVideoUrl = '';
            slot.gamePiPActive = false;
          }
          ensureSlotOverlayView(slot);
          sendOverlayState(slot, true);
        } else if (prevBlocked && getWillblockMode() === 'game' && slot.overlayVisible) {
          slot.gamePiPActive = true;
          ensureSlotOverlayView(slot);
          sendOverlayState(slot, true);
        }
        if (slot.adBlocked !== prevBlocked) {
          syncAudioMuteState();
          updateStreamBounds();
        }
        sendToUI('stream:status', getStreamSnapshot());
      }
    } finally {
      willblockScanning = false;
    }
  }, WILLBLOCK_POLL_INTERVAL_MS);
}

function computeChatOverlayBounds(box) {
  const padX = 8;
  const padTop = 4;
  const maxW = Math.max(0, box.width - padX * 2);
  const maxH = Math.max(0, box.height - padTop - 8);
  const width = Math.min(maxW, Math.max(190, Math.min(310, Math.round(box.width * 0.34))));
  const height = Math.min(maxH, Math.max(88, Math.min(148, Math.round(box.height * 0.28))));
  return {
    x: box.x + padX,
    y: box.y + padTop,
    width,
    height,
  };
}

function setChatOverlayEnabled(enabled) {
  const updated = presetStore.updateSettings({ chatOverlayEnabled: Boolean(enabled) });
  if (updated.chatOverlayEnabled) {
    startChatMonitor();
  } else {
    stopChatMonitor();
  }
  updateStreamBounds();
  sendToUI('stream:status', getStreamSnapshot());
  return updated;
}

function getChatOverlayOpacity() {
  const raw = Number(presetStore?.getSettings()?.chatOverlayOpacity);
  if (!Number.isFinite(raw)) return 0.7;
  return Math.min(1, Math.max(0.1, raw));
}

function sendChatOverlayData(slot) {
  if (!chatOverlayView || chatOverlayView.webContents.isDestroyed()) return;
  let sourceHost = '';
  const targetUrl = slot?.sourcePageUrl || slot?.url || '';
  try {
    sourceHost = new URL(targetUrl).hostname.replace(/^www\./i, '');
  } catch {
    sourceHost = slot?.hostname || '';
  }
  const hasWatcher = Boolean(slot?.chatWin && !slot.chatWin.isDestroyed());
  const statusText = slot?.sourcePageUrl || hasWatcher
    ? 'Listening for chat messages...'
    : 'Listening in stream frame for chat...';
  chatOverlayView.webContents.send('chat:overlay-data', {
    sourceHost,
    statusText,
    opacity: getChatOverlayOpacity(),
    messages: Array.isArray(slot?.chatMessages) ? slot.chatMessages : [],
  });
}

function ensureChatOverlayView() {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  if (chatOverlayView && !chatOverlayView.webContents.isDestroyed()) {
    return chatOverlayView;
  }

  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'chat-overlay-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  view.setBackgroundColor('#00000000');
  view.setVisible(false);
  mainWindow.contentView.addChildView(view);
  attachShortcuts(view.webContents);

  view.webContents.on('did-finish-load', () => {
    sendChatOverlayData(getFocusedSlot());
  });

  view.webContents.loadFile(path.join(__dirname, '../renderer/chat-overlay.html')).catch(() => {});
  chatOverlayView = view;
  return view;
}

function getActiveFloatingNotificationItems() {
  if (streamSlots.length === 0) {
    if (isSettingsOpen || isPickerOpen || !currentGitUpdateAlert?.hasUpdate) return [];
    return buildFloatingNotifications({
      updateAlert: currentGitUpdateAlert,
      slotsCount: 0,
    });
  }
  return buildFloatingNotifications({
    bufferingPrompt: currentBufferingPrompt,
    clutchAlert: currentClutchAlert,
    slotsCount: streamSlots.length,
  });
}

function hasVisibleFloatingNotifications() {
  return Boolean(
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !isSettingsOpen &&
    !isPickerOpen &&
    getActiveFloatingNotificationItems().length > 0
  );
}

async function checkForGitUpdatesOnHome() {
  if (IS_SMOKE_TEST || IS_WILLBLOCK_TEST) return;
  if (gitUpdateChecking || currentGitUpdateAlert?.updating) return;
  if (!mainWindow || mainWindow.isDestroyed() || streamSlots.length > 0 || isSettingsOpen || isPickerOpen) {
    return;
  }
  gitUpdateChecking = true;
  try {
    const res = await checkForGitUpdates(APP_ROOT, { startedSha: STARTED_GIT_HEAD_SHA });
    if (!mainWindow || mainWindow.isDestroyed() || streamSlots.length > 0 || isSettingsOpen || isPickerOpen) {
      return;
    }
    if (res && res.hasUpdate) {
      currentGitUpdateAlert = res;
      notifFocusState = { focusedKind: 'update', focusedButtonIndex: 0 };
      updateStreamBounds();
    } else if (currentGitUpdateAlert && !currentGitUpdateAlert.updating) {
      currentGitUpdateAlert = null;
      updateStreamBounds();
    }
  } finally {
    gitUpdateChecking = false;
  }
}

function sendFloatingNotificationsData() {
  if (!notificationView || notificationView.webContents.isDestroyed()) return;
  const items = getActiveFloatingNotificationItems();
  notifFocusState = reconcileNotificationFocus(items, notifFocusState);
  notificationView.webContents.send('notif:data', {
    items,
    focusedKind: notifFocusState.focusedKind,
    focusedButtonIndex: notifFocusState.focusedButtonIndex,
  });
}

function ensureNotificationView() {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  if (notificationView && !notificationView.webContents.isDestroyed()) {
    return notificationView;
  }

  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'notification-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  view.setBackgroundColor('#00000000');
  view.setVisible(false);
  mainWindow.contentView.addChildView(view);
  attachShortcuts(view.webContents);

  view.webContents.on('did-finish-load', () => {
    sendFloatingNotificationsData();
  });

  view.webContents.loadFile(path.join(__dirname, '../renderer/stream-notifications.html')).catch(() => {});
  notificationView = view;
  return view;
}

function setBufferingPromptState(prompt) {
  currentBufferingPrompt = prompt || null;
  bufferPromptOpen = Boolean(currentBufferingPrompt);
  sendToUI('stream:buffering-prompt', currentBufferingPrompt);
  updateStreamBounds();
}

async function switchBufferingFallbackStream() {
  const next = fallbackQueue.advanceToNext();
  if (!next) {
    setBufferingPromptState(null);
    return { ok: false, error: 'No lower-bitrate alternative streams remaining.' };
  }
  const focused = getFocusedSlot();
  const stream = await loadStreamIntoView({
    slotId: focused ? focused.id : undefined,
    input: next.embedUrl,
    referer: next.referer,
    league: focused ? focused.league : '',
    gameId: focused ? focused.gameId : '',
    keywords: focused ? focused.keywords : '',
    sourcePageUrl: next.rawInput || (focused ? focused.sourcePageUrl : '') || '',
    label: next.shortTitle || (focused ? focused.label : '') || '',
    keepFallbackQueue: true,
    probeMeta: {
      bitrateBps: next.bitrateBps || 0,
      width: next.width || 0,
      height: next.height || 0,
    },
  });
  const result = {
    ok: true,
    stream,
    switchedTo: next,
    remaining: fallbackQueue.listAll(),
  };
  sendToUI('stream:buffering-switched', result);
  return result;
}

function dismissBufferingPrompt() {
  bufferingTracker.snooze();
  setBufferingPromptState(null);
  return { ok: true };
}

async function handleNotificationAction(payload) {
  const kind = payload?.kind;
  const action = payload?.action;
  if (kind === 'update') {
    if (action === 'dismiss') {
      currentGitUpdateAlert = null;
      updateStreamBounds();
      return { ok: true };
    }
    if (action === 'update' && currentGitUpdateAlert && !currentGitUpdateAlert.updating) {
      const targetBranch = payload?.branch || currentGitUpdateAlert.branch || 'main';
      currentGitUpdateAlert = {
        ...currentGitUpdateAlert,
        updating: true,
        error: '',
      };
      updateStreamBounds();
      const res = await applyGitUpdate(APP_ROOT, targetBranch);
      if (!res?.ok) {
        currentGitUpdateAlert = {
          ...currentGitUpdateAlert,
          updating: false,
          error: res?.error || 'Update failed.',
        };
        notifFocusState = { focusedKind: 'update', focusedButtonIndex: 0 };
        updateStreamBounds();
        return { ok: false, error: currentGitUpdateAlert.error };
      }
      currentGitUpdateAlert = null;
      updateStreamBounds();
      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 300);
      return { ok: true };
    }
    return { ok: false };
  }

  if (kind === 'buffering') {
    if (action === 'switch') {
      const res = await switchBufferingFallbackStream();
      if (!res.ok && res.error) {
        sendToUI('stream:buffering-switched', res);
      }
      return res;
    }
    if (action === 'keep' || action === 'dismiss') {
      return dismissBufferingPrompt();
    }
    return { ok: false };
  }

  if (kind === 'clutch') {
    const alertSnapshot = currentClutchAlert;
    const gameId = payload?.gameId || alertSnapshot?.game?.gameId;
    const phase = payload?.phase || alertSnapshot?.phase;
    if (gameId && phase) {
      clutchTracker.dismiss(gameId, phase);
    }
    evaluateClutchAlertsFromCache();
    if ((action === 'add' || action === 'switch') && alertSnapshot) {
      sendToUI('clutch:execute-action', {
        append: action === 'add',
        alert: alertSnapshot,
      });
    }
    return { ok: true };
  }
  return { ok: false };
}

function executeFocusedNotificationAction() {
  const items = getActiveFloatingNotificationItems();
  if (items.length === 0) return;
  notifFocusState = reconcileNotificationFocus(items, notifFocusState);
  const activeItem = items.find((it) => it.kind === notifFocusState.focusedKind) || items[0];
  const btn = activeItem?.buttons?.[notifFocusState.focusedButtonIndex] || activeItem?.buttons?.[0];
  if (!activeItem || !btn) return;
  handleNotificationAction({
    kind: activeItem.kind,
    action: btn.id,
    gameId: activeItem.gameId,
    phase: activeItem.phase,
  });
}

function dismissFocusedFloatingNotification() {
  const items = getActiveFloatingNotificationItems();
  if (items.length === 0) return;
  notifFocusState = reconcileNotificationFocus(items, notifFocusState);
  const activeItem = items.find((it) => it.kind === notifFocusState.focusedKind) || items[0];
  if (!activeItem) return;
  handleNotificationAction({
    kind: activeItem.kind,
    action: activeItem.kind === 'buffering' ? 'keep' : 'dismiss',
    gameId: activeItem.gameId,
    phase: activeItem.phase,
  });
}

async function toggleFocusedVideoPlayPause() {
  const focused = getFocusedSlot();
  if (!focused || !focused.view || focused.view.webContents.isDestroyed()) return false;
  const wc = focused.view.webContents;
  if (!wc.mainFrame) return false;
  const toggleScript = `(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return false;
    let best = videos[0];
    let bestArea = 0;
    for (const v of videos) {
      const a = (v.videoWidth || 0) * (v.videoHeight || 0);
      if (a >= bestArea) {
        best = v;
        bestArea = a;
      }
    }
    if (best.paused) {
      best.play?.().catch(() => {});
    } else {
      best.pause?.();
    }
    return true;
  })()`;
  for (const frame of wc.mainFrame.framesInSubtree) {
    const ok = await frame.executeJavaScript(toggleScript, true).catch(() => false);
    if (ok) return true;
  }
  return false;
}

function cycleFocusedStreamSlot(delta) {
  if (streamSlots.length < 2) return;
  const curIdx = Math.max(0, streamSlots.findIndex((s) => s.id === focusedSlotId));
  const nextIdx = (curIdx + delta + streamSlots.length) % streamSlots.length;
  const nextSlot = streamSlots[nextIdx];
  if (!nextSlot) return;
  focusedSlotId = nextSlot.id;
  for (const s of streamSlots) {
    s.isMuted = s.id !== nextSlot.id;
  }
  syncAudioMuteState();
  updateStreamBounds();
  sendChatOverlayData(nextSlot);
  sendToUI('stream:status', getStreamSnapshot());
}

async function handleRemoteCommand(action) {
  if (action === 'toggle-settings') {
    sendToUI('remote:command', { action: 'toggle-settings' });
    return;
  }
  if (action === 'go-home') {
    if (isSettingsOpen) {
      sendToUI('remote:command', { action: 'close-settings' });
    }
    if (streamSlots.length > 0) {
      await stopAllStreams();
    } else {
      sendToUI('remote:command', { action: 'focus-home-top' });
    }
    return;
  }
  if (action === 'back') {
    if (hasVisibleFloatingNotifications()) {
      dismissFocusedFloatingNotification();
      return;
    }
    if (isSettingsOpen) {
      sendToUI('remote:command', { action: 'close-settings' });
      return;
    }
    if (sideDrawerWidth > 0) {
      sideDrawerWidth = 0;
      updateStreamBounds();
      sendToUI('stream:status', getStreamSnapshot());
      return;
    }
    const focused = getFocusedSlot();
    if (focused && (focused.gamePiPActive || focused.manualAdActive)) {
      returnFromGamePiP(focused.id);
      return;
    }
    if (isPickerOpen) {
      isPickerOpen = false;
      updateStreamBounds();
      sendToUI('stream:status', getStreamSnapshot());
      return;
    }
    if (streamSlots.length > 0) {
      await stopAllStreams();
      return;
    }
    sendToUI('remote:command', { action: 'focus-home-top' });
    return;
  }
  if (action === 'stop') {
    if (streamSlots.length > 0) {
      await stopAllStreams();
    }
    return;
  }
  if (action === 'play-pause') {
    if (streamSlots.length > 0 && !isSettingsOpen && !isPickerOpen) {
      await toggleFocusedVideoPlayPause();
    } else if (!isSettingsOpen && streamSlots.length === 0) {
      sendToUI('remote:command', { action: 'activate-focused' });
    }
    return;
  }
  if (action === 'next' || action === 'prev') {
    if (streamSlots.length > 1 && !isSettingsOpen && !isPickerOpen) {
      cycleFocusedStreamSlot(action === 'next' ? 1 : -1);
    } else if (!isSettingsOpen && streamSlots.length === 0) {
      sendToUI('remote:command', { action: 'switch-league' });
    }
    return;
  }
  if (action === 'focus-next-slot') {
    cycleFocusedStreamSlot(1);
    return;
  }
  if (action === 'focus-prev-slot') {
    cycleFocusedStreamSlot(-1);
    return;
  }
  if (action === 'toggle-chat') {
    setChatOverlayEnabled(!Boolean(presetStore?.getSettings()?.chatOverlayEnabled));
    return;
  }
  if (action === 'toggle-manual-ad') {
    const focused = getFocusedSlot();
    if (focused && focused.active && !focused.loading) {
      toggleManualAd(focused.id);
    }
  }
}

function destroySlotChatWatcher(slot) {
  if (!slot) return;
  if (slot.chatWin) {
    try {
      if (!slot.chatWin.isDestroyed()) {
        slot.chatWin.destroy();
      }
    } catch {
      // Ignore if already destroyed
    }
    slot.chatWin = null;
  }
  slot.chatSourceLoaded = '';
}

function ensureSlotChatWatcher(slot) {
  if (!slot || !slot.active) return;
  const pageUrl = slot.sourcePageUrl || '';
  if (!pageUrl || !/^https?:\/\//i.test(pageUrl) || pageUrl === slot.url) {
    return;
  }
  if (slot.chatWin && !slot.chatWin.isDestroyed() && slot.chatSourceLoaded === pageUrl) {
    return;
  }

  destroySlotChatWatcher(slot);

  let chatHost = '';
  try {
    chatHost = new URL(pageUrl).hostname.toLowerCase();
  } catch {
    return;
  }

  const chatPartition = `willstream-chat-${slot.id}-${Date.now()}`;
  const chatSession = session.fromPartition(chatPartition, { cache: false });
  const chromeUa = cleanUserAgent(chatSession.getUserAgent());
  if (chromeUa) {
    chatSession.setUserAgent(chromeUa);
  }
  const proxySettings = presetStore?.getSettings()?.proxy;
  applyProxyToSession(chatSession, proxySettings, false).catch(() => {});

  chatSession.webRequest.onBeforeRequest((details, callback) => {
    if (details.url === slot.url || isMediaRequest(details.url, details.resourceType)) {
      callback({ cancel: true });
      return;
    }
    if (
      adBlocker &&
      adBlocker.evaluate(details.url, {
        firstPartyHost: chatHost,
        resourceType: details.resourceType,
      }).blocked
    ) {
      callback({ cancel: true });
      return;
    }
    callback({ cancel: false });
  });

  const chatWin = new BrowserWindow({
    width: 900,
    height: 700,
    show: false,
    webPreferences: {
      partition: chatPartition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const wc = chatWin.webContents;
  wc.setAudioMuted(true);
  wc.setWebRTCIPHandlingPolicy(getWebRtcPolicy(proxySettings));
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));

  const stripPlayerMediaScript = `(() => {
    for (const v of document.querySelectorAll('video, audio')) {
      try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
    }
    for (const f of document.querySelectorAll('iframe')) {
      const s = (f.getAttribute('src') || '').toLowerCase();
      if (s && !/(chat|cbox|tlk|comment|shout|twitch\\.tv\\/embed\\/[^/]+\\/chat)/i.test(s) && /(embed|player|stream|hls|live)/i.test(s)) {
        try { f.remove(); } catch {}
      }
    }
  })()`;

  wc.on('did-stop-loading', () => {
    wc.executeJavaScript(stripPlayerMediaScript, false).catch(() => {});
  });

  slot.chatWin = chatWin;
  slot.chatSourceLoaded = pageUrl;
  wc.loadURL(pageUrl).catch(() => {});
}

function appendChatMessagesToSlot(slot, incoming) {
  if (!slot || !Array.isArray(incoming) || incoming.length === 0) return false;
  if (!Array.isArray(slot.chatMessages)) slot.chatMessages = [];
  if (!(slot.chatSeenKeys instanceof Set)) slot.chatSeenKeys = new Set();

  let added = false;
  for (const msg of incoming) {
    if (!msg || !msg.text) continue;
    const author = String(msg.author || '').trim();
    const text = String(msg.text || '').trim();
    const key = `${author.toLowerCase()}|${text.toLowerCase()}`;
    if (!text || slot.chatSeenKeys.has(key)) continue;
    slot.chatSeenKeys.add(key);
    slot.chatMessages.push({ author, text, timestamp: msg.timestamp || Date.now() });
    added = true;
  }

  if (slot.chatMessages.length > MAX_CHAT_MESSAGES) {
    slot.chatMessages = slot.chatMessages.slice(-MAX_CHAT_MESSAGES);
  }
  if (slot.chatSeenKeys.size > 400) {
    slot.chatSeenKeys = new Set(slot.chatMessages.map((m) => `${m.author.toLowerCase()}|${m.text.toLowerCase()}`));
  }
  return added;
}

function stopChatMonitor() {
  if (chatMonitorTimer) {
    clearInterval(chatMonitorTimer);
    chatMonitorTimer = null;
  }
  for (const s of streamSlots) {
    destroySlotChatWatcher(s);
  }
}

function startChatMonitor() {
  stopChatMonitor();
  const settings = presetStore ? presetStore.getSettings() : {};
  if (!settings.chatOverlayEnabled) return;

  const focused = getFocusedSlot();
  if (focused && focused.active) {
    ensureSlotChatWatcher(focused);
  }

  chatMonitorTimer = setInterval(async () => {
    if (chatScanning) return;
    const cfg = presetStore ? presetStore.getSettings() : {};
    if (!cfg.chatOverlayEnabled || isSettingsOpen || isPickerOpen) return;

    const targetSlot = getFocusedSlot();
    if (!targetSlot || !targetSlot.active) return;

    ensureSlotChatWatcher(targetSlot);
    chatScanning = true;
    try {
      const targetFrames = [];
      if (targetSlot.chatWin && !targetSlot.chatWin.isDestroyed() && targetSlot.chatWin.webContents.mainFrame) {
        targetFrames.push(...targetSlot.chatWin.webContents.mainFrame.framesInSubtree);
      }
      if (targetSlot.view && !targetSlot.view.webContents.isDestroyed() && targetSlot.view.webContents.mainFrame) {
        targetFrames.push(...targetSlot.view.webContents.mainFrame.framesInSubtree);
      }

      let changed = false;
      for (const frame of targetFrames) {
        const frameUrl = frame.url || '';
        if (!frameUrl || frameUrl === 'about:blank' || frameUrl.startsWith('http://127.0.0.1:')) {
          continue;
        }
        await frame.executeJavaScript(CHAT_OBSERVER_SCRIPT, false).catch(() => null);
        const batch = await frame.executeJavaScript('window.__willstreamDrainChat ? window.__willstreamDrainChat() : []', false).catch(() => null);
        if (Array.isArray(batch) && batch.length > 0 && appendChatMessagesToSlot(targetSlot, batch)) {
          changed = true;
        }
      }

      if (changed) {
        sendChatOverlayData(targetSlot);
        sendToUI('stream:status', getStreamSnapshot());
      }
    } finally {
      chatScanning = false;
    }
  }, CHAT_POLL_INTERVAL_MS);
}

function destroySlotView(slot) {
  if (!slot) return;
  destroySlotChatWatcher(slot);
  if (slot.overlayView) {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.contentView.removeChildView(slot.overlayView);
      }
    } catch {
      // Ignore if already removed
    }
    try {
      if (!slot.overlayView.webContents.isDestroyed()) {
        slot.overlayView.webContents.close();
      }
    } catch {
      // Ignore if already closed
    }
    slot.overlayView = null;
  }
  if (!slot.view) return;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.contentView.removeChildView(slot.view);
    }
  } catch {
    // Ignore if already removed
  }
  try {
    if (!slot.view.webContents.isDestroyed()) {
      slot.view.webContents.close();
    }
  } catch {
    // Ignore if already closed
  }
  slot.view = null;
}

function createStreamSlot(slotId) {
  const view = new WebContentsView({
    webPreferences: {
      partition: STREAM_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  view.setBackgroundColor('#000000');
  view.setVisible(false);
  mainWindow.contentView.addChildView(view);

  const wc = view.webContents;
  const slot = {
    id: slotId,
    view,
    overlayView: null,
    wcId: wc.id,
    active: false,
    league: '',
    gameId: '',
    keywords: '',
    sourcePageUrl: '',
    input: '',
    url: '',
    hostname: '',
    label: '',
    title: '',
    allow: '',
    referer: '',
    origin: '',
    autoOriginFromReferer: true,
    applyToSubresources: false,
    wrapInIframe: false,
    stripFrameRestrictions: false,
    adblockEnabled: true,
    autoPlayClick: true,
    willblockEligible: false,
    adBlocked: false,
    adConsecutiveHits: 0,
    lastReading: null,
    manualAdActive: false,
    gamePiPActive: false,
    adConfidence: 0,
    willblockOverride: false,
    adVideoUrl: '',
    overlayVisible: false,
    loadedAt: 0,
    chatWin: null,
    chatSourceLoaded: '',
    chatMessages: [],
    chatSeenKeys: new Set(),
    bitrateBps: 0,
    bitrateLabel: '',
    videoWidth: 0,
    videoHeight: 0,
    isMuted: false,
    loading: false,
    error: '',
  };

  wc.setWebRTCIPHandlingPolicy(getWebRtcPolicy(presetStore.getSettings().proxy));
  attachShortcuts(wc);

  wc.setWindowOpenHandler(({ url }) => {
    const settings = presetStore.getSettings();
    if (settings.blockPopups) {
      recordBlocked(url || 'about:blank', 'popup-blocked', 'popup');
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  wc.on('will-navigate', (event, targetUrl) => {
    const settings = presetStore.getSettings();
    if (!settings.blockTopRedirects || !slot.active) return;

    if (targetUrl.startsWith('http://127.0.0.1:') || targetUrl === slot.url) {
      return;
    }

    try {
      const parsed = new URL(targetUrl);
      const sameFamily =
        matchesDomain(parsed.hostname, slot.hostname) ||
        matchesDomain(slot.hostname, parsed.hostname);
      if (!sameFamily) {
        event.preventDefault();
        recordBlocked(targetUrl, 'redirect-blocked', 'mainFrame');
      }
    } catch {
      event.preventDefault();
    }
  });

  wc.on('did-start-loading', () => {
    slot.loading = true;
    slot.error = '';
    sendToUI('stream:status', getStreamSnapshot());
  });

  wc.on('dom-ready', () => {
    triggerCosmeticShieldAllFrames(slot);
  });

  wc.on('did-stop-loading', () => {
    slot.loading = false;
    slot.loadedAt = Date.now();
    sendToUI('stream:status', getStreamSnapshot());
    triggerCosmeticShieldAllFrames(slot);
    triggerAutoPlayAllFrames(slot);
    if (slot.active && !slot.bitrateBps) {
      const targetSnapshotUrl = slot.url;
      setTimeout(async () => {
        if (!slot.active || slot.url !== targetSnapshotUrl || slot.bitrateBps > 0 || !slot.view || slot.view.webContents.isDestroyed()) {
          return;
        }
        const stats = await sampleVideoStatsAcrossFrames(wc, 1400).catch(() => null);
        if (!slot.active || slot.url !== targetSnapshotUrl || !stats) return;
        let changed = false;
        if (stats.measuredBps > 0 && !slot.bitrateBps) {
          slot.bitrateBps = stats.measuredBps;
          slot.bitrateLabel = formatBitrate(stats.measuredBps);
          changed = true;
        }
        if (stats.width && stats.height && !slot.videoWidth) {
          slot.videoWidth = stats.width;
          slot.videoHeight = stats.height;
          changed = true;
        }
        if (changed) {
          sendToUI('stream:status', getStreamSnapshot());
        }
      }, 2500);
    }
  });

  wc.on('did-frame-finish-load', () => {
    triggerCosmeticShieldAllFrames(slot);
    triggerAutoPlayAllFrames(slot);
  });

  wc.on('page-title-updated', (_event, title) => {
    if (title && !title.startsWith('127.0.0.1')) {
      slot.title = title;
      if (!slot.league && !slot.willblockEligible) {
        slot.willblockEligible = isNbaBroadcast({
          league: slot.league,
          gameId: slot.gameId,
          keywords: slot.keywords,
          label: slot.label,
          title: slot.title,
        });
      }
      sendToUI('stream:status', getStreamSnapshot());
    }
  });

  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3) return;
    if (isMainFrame) {
      slot.loading = false;
      slot.error = `Load failed (${errorCode}): ${errorDescription || validatedURL}`;
      sendToUI('stream:status', getStreamSnapshot());
    }
  });

  return slot;
}

function createWindow() {
  const settings = presetStore.getSettings();
  const bounds = settings.windowBounds || { width: 1120, height: 680 };
  isBorderless = Boolean(settings.borderless);

  mainWindow = new BrowserWindow({
    width: bounds.width || 1120,
    height: bounds.height || 680,
    x: typeof bounds.x === 'number' ? bounds.x : undefined,
    y: typeof bounds.y === 'number' ? bounds.y : undefined,
    minWidth: 420,
    minHeight: 260,
    show: !IS_SMOKE_TEST,
    frame: false,
    backgroundColor: '#0e1116',
    alwaysOnTop: Boolean(settings.alwaysOnTop),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (settings.alwaysOnTop) {
    mainWindow.setAlwaysOnTop(true, 'floating');
  }

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  attachShortcuts(mainWindow.webContents);

  mainWindow.on('resize', updateStreamBounds);
  mainWindow.on('maximize', () => sendToUI('window:state', getWindowStateSnapshot()));
  mainWindow.on('unmaximize', () => sendToUI('window:state', getWindowStateSnapshot()));

  const persistBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) return;
    const b = mainWindow.getBounds();
    presetStore.updateSettings({ windowBounds: b });
  };
  mainWindow.on('moved', persistBounds);
  mainWindow.on('resized', persistBounds);

  mainWindow.on('closed', () => {
    stopBufferMonitor();
    stopWillblockMonitor();
    stopChatMonitor();
    stopClutchMonitor();
    if (chatOverlayView) {
      try {
        if (!chatOverlayView.webContents.isDestroyed()) {
          chatOverlayView.webContents.close();
        }
      } catch {
        // Ignore
      }
      chatOverlayView = null;
    }
    if (notificationView) {
      try {
        if (!notificationView.webContents.isDestroyed()) {
          notificationView.webContents.close();
        }
      } catch {
        // Ignore
      }
      notificationView = null;
    }
    for (const slot of streamSlots) {
      destroySlotView(slot);
    }
    streamSlots = [];
    focusedSlotId = null;
    mainWindow = null;
  });
}

async function stopAllStreams() {
  for (const slot of streamSlots) {
    destroySlotView(slot);
  }
  streamSlots = [];
  focusedSlotId = null;
  isPickerOpen = false;
  sideDrawerWidth = 0;
  stopBufferMonitor();
  stopWillblockMonitor();
  stopChatMonitor();
  if (chatOverlayView && !chatOverlayView.webContents.isDestroyed()) {
    chatOverlayView.setVisible(false);
  }
  if (notificationView && !notificationView.webContents.isDestroyed()) {
    notificationView.setVisible(false);
  }
  fallbackQueue.clear();
  setBufferingPromptState(null);
  sendToUI('stream:status', getStreamSnapshot());
  evaluateClutchAlertsFromCache();
  checkForGitUpdatesOnHome();
  return getStreamSnapshot();
}

async function loadStreamIntoView(payload) {
  const parsed = parseStreamInput(payload.input);
  const parsedUrl = new URL(parsed.url);

  let slot = null;
  if (payload.slotId) {
    slot = streamSlots.find((s) => s.id === payload.slotId) || null;
  }

  if (!slot && payload.append && streamSlots.length > 0) {
    if (streamSlots.length >= MAX_STREAM_SLOTS) {
      throw new Error(`Maximum ${MAX_STREAM_SLOTS} simultaneous streams reached.`);
    }
    slot = createStreamSlot(`slot-${nextSlotNum++}`);
    streamSlots.push(slot);
    // Solo audio onto newly added stream so multiple games don't clash
    for (const s of streamSlots) {
      s.isMuted = s.id !== slot.id;
    }
  } else if (!slot) {
    // Single-stream load or replace slot 0
    while (streamSlots.length > 1) {
      const removed = streamSlots.pop();
      destroySlotView(removed);
    }
    if (streamSlots.length === 1) {
      slot = streamSlots[0];
    } else {
      slot = createStreamSlot(`slot-${nextSlotNum++}`);
      streamSlots.push(slot);
    }
    slot.isMuted = false;
  }

  focusedSlotId = slot.id;
  isPickerOpen = false;
  sideDrawerWidth = 0;

  slot.active = true;
  slot.league = payload.league ? String(payload.league).toLowerCase() : '';
  slot.gameId = payload.gameId ? String(payload.gameId) : '';
  slot.keywords = payload.keywords ? String(payload.keywords) : '';
  slot.sourcePageUrl = payload.sourcePageUrl ? String(payload.sourcePageUrl) : '';
  slot.chatMessages = [];
  slot.chatSeenKeys = new Set();
  destroySlotChatWatcher(slot);
  slot.input = (payload.input || '').trim();
  slot.url = parsed.url;
  slot.hostname = parsedUrl.hostname.toLowerCase();
  const cleanHost = parsedUrl.hostname.replace(/^www\./i, '').toLowerCase();
  slot.label = (payload.label || cleanHost || parsed.title).trim();
  slot.title = parsed.title;
  slot.willblockEligible = isNbaBroadcast({
    league: slot.league,
    gameId: slot.gameId,
    keywords: slot.keywords,
    label: slot.label,
    title: slot.title,
  });
  slot.adBlocked = false;
  slot.adConsecutiveHits = 0;
  slot.lastReading = null;
  slot.manualAdActive = false;
  slot.gamePiPActive = false;
  slot.adConfidence = 0;
  slot.willblockOverride = false;
  slot.loadedAt = 0;
  slot.allow = parsed.allow;
  slot.referer = normalizeHeaderUrl(payload.referer);
  slot.origin = normalizeHeaderUrl(payload.origin, { originOnly: true });
  slot.autoOriginFromReferer = payload.autoOriginFromReferer !== false;
  slot.applyToSubresources = Boolean(payload.applyToSubresources);
  slot.wrapInIframe = Boolean(payload.wrapInIframe);
  slot.stripFrameRestrictions = Boolean(payload.stripFrameRestrictions);
  slot.adblockEnabled = payload.adblockEnabled !== false;
  slot.autoPlayClick =
    typeof payload.autoPlayClick === 'boolean'
      ? payload.autoPlayClick
      : presetStore.getSettings().autoPlayClick !== false;
  const probeMeta = payload.probeMeta || {};
  if (!payload.keepFallbackQueue && !payload.probeMeta) {
    fallbackQueue.clear();
  } else {
    fallbackQueue.setCurrentByUrl(parsed.url);
  }
  bufferingTracker.reset();
  setBufferingPromptState(null);

  slot.bitrateBps = probeMeta.bitrateBps || 0;
  slot.bitrateLabel = probeMeta.bitrateBps ? formatBitrate(probeMeta.bitrateBps) : '';
  slot.videoWidth = probeMeta.width || 0;
  slot.videoHeight = probeMeta.height || 0;
  slot.error = '';
  slot.loading = true;

  if (streamSlots.length === 1) {
    blockedCount = 0;
    blockedLog = [];
    loadedDomainsMap = new Map();
    checkedActiveManifests = new Set();
    adBlocker?.clearMediaHosts();
    sendToUI('adblock:event', { entry: null, blockedCount: 0, blockedLog: [] });
    sendToUI('adblock:domains', []);
  }
  syncAudioMuteState();
  sendToUI('stream:status', getStreamSnapshot());
  evaluateClutchAlertsFromCache();
  startBufferMonitor();
  startWillblockMonitor();
  startChatMonitor();
  updateStreamBounds();

  if (slot.wrapInIframe) {
    const embedUrl = embedServer.setTarget(
      {
        url: slot.url,
        allow: slot.allow,
        title: slot.title,
      },
      slot.id
    );
    await slot.view.webContents.loadURL(embedUrl);
  } else {
    const loadOpts = {};
    if (/^https?:\/\//i.test(slot.referer)) {
      loadOpts.httpReferrer = slot.referer;
    }
    await slot.view.webContents.loadURL(slot.url, loadOpts);
  }

  return getStreamSnapshot();
}

async function extractIframesWithBrowser(pageUrl, referer) {
  const initialHost = new URL(pageUrl).hostname.toLowerCase();
  const extractorPartition = `willstream-extractor-${Date.now()}`;
  const extractorSession = session.fromPartition(extractorPartition, { cache: false });
  const chromeUa = cleanUserAgent(extractorSession.getUserAgent());
  if (chromeUa) {
    extractorSession.setUserAgent(chromeUa);
  }
  const proxySettings = presetStore.getSettings().proxy;
  await applyProxyToSession(extractorSession, proxySettings, false);

  extractorSession.webRequest.onBeforeRequest((details, callback) => {
    if (adBlocker && adBlocker.evaluate(details.url).blocked) {
      callback({ cancel: true });
      return;
    }
    if (details.resourceType === 'mainFrame') {
      try {
        const host = new URL(details.url).hostname.toLowerCase();
        if (!isSameSiteFamily(host, initialHost)) {
          callback({ cancel: true });
          return;
        }
      } catch {
        callback({ cancel: true });
        return;
      }
    }
    callback({ cancel: false });
  });

  const extractorWin = new BrowserWindow({
    width: 1280,
    height: 720,
    show: false,
    webPreferences: {
      partition: extractorPartition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const wc = extractorWin.webContents;
  wc.setAudioMuted(true);
  wc.setWebRTCIPHandlingPolicy(getWebRtcPolicy(proxySettings));
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));

  const guardTopNav = (event, targetUrl) => {
    try {
      const host = new URL(targetUrl).hostname.toLowerCase();
      if (!isSameSiteFamily(host, initialHost) || (adBlocker && adBlocker.evaluate(targetUrl).blocked)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  };
  wc.on('will-navigate', guardTopNav);
  wc.on('will-redirect', guardTopNav);

  const inspectDomScript = `(() => {
    const html = document.documentElement ? document.documentElement.outerHTML : '';
    const iframes = Array.from(document.querySelectorAll('iframe')).map((el) => ({
      rawSrc:
        el.getAttribute('src') ||
        el.dataset?.src ||
        el.dataset?.lazySrc ||
        el.dataset?.url ||
        el.dataset?.embed ||
        el.dataset?.iframe ||
        '',
      title: el.getAttribute('title') || '',
      allow: el.getAttribute('allow') || '',
      allowFullscreen: el.hasAttribute('allowfullscreen'),
      width: el.getAttribute('width') || el.offsetWidth || '',
      height: el.getAttribute('height') || el.offsetHeight || '',
      id: el.id || '',
      className: typeof el.className === 'string' ? el.className : '',
    }));
    return { url: window.location.href, htmlSample: html.slice(0, 60000), iframes };
  })()`;

  try {
    const loadOpts = {};
    if (referer && /^https?:\/\//i.test(referer)) {
      loadOpts.httpReferrer = referer;
    }

    await Promise.race([
      wc.loadURL(pageUrl, loadOpts).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 7500)),
    ]);

    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (extractorWin.isDestroyed()) break;
      const snapshot = await wc.executeJavaScript(inspectDomScript).catch(() => null);
      const childFrameItems = (wc.mainFrame ? wc.mainFrame.frames : [])
        .map((f) => ({ rawSrc: f.url || '' }))
        .filter((f) => f.rawSrc && f.rawSrc !== 'about:blank');

      if (snapshot || childFrameItems.length > 0) {
        if (snapshot) {
          const gate = detectAntiBotGate(snapshot.htmlSample);
          if (gate) {
            return { sourceUrl: snapshot.url || pageUrl, candidates: [], detectedGate: gate };
          }
        }
        const merged = [...(snapshot ? snapshot.iframes || [] : []), ...childFrameItems];
        const baseUrl = (snapshot && snapshot.url) || wc.getURL() || pageUrl;
        const candidates = rankIframeCandidates(merged, baseUrl, adBlocker);
        if (candidates.length > 0) {
          return { sourceUrl: baseUrl, candidates, detectedGate: null };
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    return { sourceUrl: wc.getURL() || pageUrl, candidates: [], detectedGate: null };
  } finally {
    if (!extractorWin.isDestroyed()) {
      extractorWin.destroy();
    }
    extractorSession.clearStorageData().catch(() => {});
  }
}

async function handleExtractIframes(payload) {
  const rawInput = (payload && payload.input ? payload.input : '').trim();
  if (!rawInput) {
    return { ok: false, error: 'Please enter a webpage URL or HTML snippet to inspect.' };
  }

  // If user already pasted HTML containing <iframe>, extract directly without network fetch
  if (/<iframe\b/i.test(rawInput)) {
    const { candidates } = extractIframesFromHtml(rawInput, 'https://localhost/', adBlocker);
    if (candidates.length === 0) {
      return { ok: false, error: 'No valid non-ad <iframe> src found in the pasted snippet.' };
    }
    return {
      ok: true,
      sourceUrl: '',
      suggestedReferer: '',
      candidates: assignShortStreamNames(candidates),
    };
  }

  let pageUrl;
  try {
    pageUrl = normalizeUrl(rawInput);
  } catch (err) {
    return { ok: false, error: err.message || 'Invalid URL.' };
  }

  const referer = normalizeHeaderUrl(payload && payload.referer ? payload.referer : '');
  const streamSession = session.fromPartition(STREAM_PARTITION);
  const staticResult = await fetchAndExtractIframes(pageUrl, {
    referer,
    adBlocker,
    fetchImpl: (url, init) => streamSession.fetch(url, init),
  });

  if (staticResult.blockedRedirect) {
    return { ok: false, error: staticResult.blockedRedirect };
  }
  if (staticResult.detectedGate) {
    return { ok: false, error: staticResult.detectedGate };
  }
  if (staticResult.candidates.length > 0) {
    return {
      ok: true,
      sourceUrl: staticResult.sourceUrl,
      suggestedReferer: staticResult.sourceUrl,
      candidates: assignShortStreamNames(staticResult.candidates, staticResult.sourceUrl),
    };
  }
  if (payload && payload.skipIfDirectPlayer && staticResult.hasDirectPlayer) {
    return {
      ok: true,
      directPlayer: true,
      sourceUrl: staticResult.sourceUrl,
      suggestedReferer: '',
      candidates: [],
    };
  }

  // Fall back to hardened hidden browser inspect for JS-injected iframes
  const browserResult = await extractIframesWithBrowser(pageUrl, referer);
  if (browserResult.detectedGate) {
    return { ok: false, error: browserResult.detectedGate };
  }
  if (browserResult.candidates.length === 0) {
    return {
      ok: false,
      error: staticResult.httpError
        ? `No embeddable <iframe> found (${staticResult.httpError}).`
        : 'No embeddable <iframe> found on that page.',
    };
  }

  return {
    ok: true,
    sourceUrl: browserResult.sourceUrl,
    suggestedReferer: browserResult.sourceUrl,
    candidates: assignShortStreamNames(browserResult.candidates, browserResult.sourceUrl),
  };
}

function isManifestUrlOrType(url, contentType = '') {
  if (/\.m3u8(\?|$|#)/i.test(url) || /\.mpd(\?|$|#)/i.test(url)) {
    return true;
  }
  const ct = String(contentType || '').toLowerCase();
  return (
    ct.includes('application/vnd.apple.mpegurl') ||
    ct.includes('application/x-mpegurl') ||
    ct.includes('application/dash+xml')
  );
}

async function probeEmbedWithBrowser(embedUrl, referer, index) {
  const startedAt = Date.now();
  const initialHost = new URL(embedUrl).hostname.toLowerCase();
  const probePartition = `willstream-probe-${Date.now()}-${index}`;
  const probeSession = session.fromPartition(probePartition, { cache: false });
  const chromeUa = cleanUserAgent(probeSession.getUserAgent());
  if (chromeUa) {
    probeSession.setUserAgent(chromeUa);
  }
  const settings = presetStore.getSettings();
  await applyProxyToSession(probeSession, settings.proxy, false).catch(() => {});

  const capturedManifests = [];
  const seenManifests = new Set();
  const manifestHeaders = new Map();

  probeSession.webRequest.onBeforeRequest((details, callback) => {
    if (
      details.url !== embedUrl &&
      adBlocker &&
      adBlocker.evaluate(details.url, {
        firstPartyHost: initialHost,
        resourceType: details.resourceType,
      }).blocked
    ) {
      callback({ cancel: true });
      return;
    }
    if (isManifestUrlOrType(details.url) && !seenManifests.has(details.url)) {
      seenManifests.add(details.url);
      capturedManifests.push(details.url);
    }
    callback({ cancel: false });
  });

  probeSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const requestHeaders = applyOutgoingHeaders(details.requestHeaders, details.url, {
      referer,
      resourceType: details.resourceType,
      targetUrl: embedUrl,
      referrer: details.referrer,
    });
    if (isManifestUrlOrType(details.url)) {
      manifestHeaders.set(details.url, {
        referer: requestHeaders.Referer || requestHeaders.referer || '',
        origin: requestHeaders.Origin || requestHeaders.origin || '',
      });
    }
    callback({ requestHeaders });
  });

  probeSession.webRequest.onHeadersReceived((details, callback) => {
    const ctHeader = details.responseHeaders
      ? details.responseHeaders['content-type'] || details.responseHeaders['Content-Type']
      : null;
    const ct = Array.isArray(ctHeader) ? ctHeader[0] : ctHeader || '';
    if (isManifestUrlOrType(details.url, ct) && !seenManifests.has(details.url)) {
      seenManifests.add(details.url);
      capturedManifests.push(details.url);
    }
    callback({ cancel: false });
  });

  const probeWin = new BrowserWindow({
    width: 1280,
    height: 720,
    show: false,
    webPreferences: {
      partition: probePartition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const wc = probeWin.webContents;
  wc.setAudioMuted(true);
  wc.setWebRTCIPHandlingPolicy(getWebRtcPolicy(settings.proxy));
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));

  const guardTopNav = (event, targetUrl) => {
    try {
      const host = new URL(targetUrl).hostname.toLowerCase();
      if (!isSameSiteFamily(host, initialHost) || (adBlocker && adBlocker.evaluate(targetUrl).blocked)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  };
  wc.on('will-navigate', guardTopNav);
  wc.on('will-redirect', guardTopNav);

  const injectProbeHelpers = () => {
    if (probeWin.isDestroyed() || !wc.mainFrame) return;
    for (const frame of wc.mainFrame.framesInSubtree) {
      const fUrl = frame.url || '';
      if (!fUrl || fUrl === 'about:blank') continue;
      if (adBlocker && adBlocker.evaluate(fUrl).blocked) continue;
      if (settings.cosmeticShield !== false) {
        frame.executeJavaScript(COSMETIC_SHIELD_SCRIPT, false).catch(() => {});
      }
      frame.executeJavaScript(AUTO_PLAY_SCRIPT, true).catch(() => {});
    }
  };

  wc.on('did-frame-finish-load', injectProbeHelpers);
  wc.on('did-stop-loading', injectProbeHelpers);

  try {
    const loadOpts = {};
    if (referer && /^https?:\/\//i.test(referer)) {
      loadOpts.httpReferrer = referer;
    }

    await Promise.race([
      wc.loadURL(embedUrl, loadOpts).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);

    const triedManifests = new Set();
    let bestMeasured = null;

    // Poll up to ~7.5s for manifest requests (triggered by autoplay clicker)
    for (let attempt = 0; attempt < 15; attempt += 1) {
      if (probeWin.isDestroyed()) break;

      for (const mUrl of capturedManifests) {
        if (triedManifests.has(mUrl)) continue;
        triedManifests.add(mUrl);
        const hdr = manifestHeaders.get(mUrl) || {};
        const measured = await measureManifestBitrate(mUrl, {
          fetchImpl: (u, init) => probeSession.fetch(u, init),
          referer: hdr.referer || embedUrl,
          origin: hdr.origin || new URL(embedUrl).origin,
          timeoutMs: 5000,
        });
        if (measured.ok && (!bestMeasured || measured.bitrateBps > bestMeasured.bitrateBps)) {
          bestMeasured = {
            ...measured,
            manifestHeaders: {
              referer: hdr.referer || embedUrl,
              origin: hdr.origin || new URL(embedUrl).origin,
            },
          };
        }
      }

      if (bestMeasured && bestMeasured.bitrateBps > 0) {
        if (!bestMeasured.width || !bestMeasured.height) {
          const dim = await sampleVideoStatsAcrossFrames(wc, 0);
          if (dim && dim.width && dim.height) {
            bestMeasured.width = dim.width;
            bestMeasured.height = dim.height;
          }
        }
        return {
          ...bestMeasured,
          elapsedMs: Date.now() - startedAt,
        };
      }

      await new Promise((resolve) => setTimeout(resolve, 450));
    }

    if (bestMeasured) {
      const liveStats = await sampleVideoStatsAcrossFrames(wc, bestMeasured.bitrateBps > 0 ? 0 : 1200);
      if (liveStats) {
        if (!bestMeasured.bitrateBps && liveStats.measuredBps > 0) {
          bestMeasured.bitrateBps = liveStats.measuredBps;
          bestMeasured.estimated = true;
        }
        if ((!bestMeasured.width || !bestMeasured.height) && liveStats.width && liveStats.height) {
          bestMeasured.width = liveStats.width;
          bestMeasured.height = liveStats.height;
        }
      }
      return {
        ...bestMeasured,
        elapsedMs: Date.now() - startedAt,
      };
    }

    // Fallback: inspect <video> resolution & live decoded byte rate across frames
    const bestVideo = await sampleVideoStatsAcrossFrames(wc, 1300);

    if (bestVideo) {
      return {
        ok: true,
        bitrateBps: bestVideo.measuredBps || 0,
        width: bestVideo.width,
        height: bestVideo.height,
        kind: 'video-dom',
        estimated: bestVideo.measuredBps > 0,
        elapsedMs: Date.now() - startedAt,
      };
    }

    return {
      ok: false,
      bitrateBps: 0,
      width: 0,
      height: 0,
      kind: 'no-stream',
      error: 'No playable HLS/DASH or video stream detected',
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    if (!probeWin.isDestroyed()) {
      probeWin.destroy();
    }
    probeSession.clearStorageData().catch(() => {});
  }
}

async function probeSingleLink(rawItem, index, options = {}) {
  const startedAt = Date.now();
  const manualReferer = normalizeHeaderUrl(options.referer || '');
  const autoExtract = options.autoExtract !== false;

  let embedUrl = '';
  let resolvedReferer = manualReferer;
  let title = rawItem;

  try {
    if (/<iframe\b/i.test(rawItem)) {
      const parsed = parseStreamInput(rawItem);
      embedUrl = parsed.url;
      title = parsed.title;
    } else if (/\.m3u8(\?|$|#)|\.mpd(\?|$|#)/i.test(rawItem)) {
      const directUrl = normalizeUrl(rawItem);
      const streamSession = session.fromPartition(STREAM_PARTITION);
      const measured = await measureManifestBitrate(directUrl, {
        fetchImpl: (u, init) => streamSession.fetch(u, init),
        referer: manualReferer || undefined,
      });
      return {
        index,
        rawInput: rawItem,
        embedUrl: directUrl,
        referer: manualReferer,
        title: new URL(directUrl).hostname,
        ...measured,
        bitrateLabel: formatBitrate(measured.bitrateBps),
        elapsedMs: Date.now() - startedAt,
      };
    } else if (autoExtract) {
      const extracted = await handleExtractIframes({
        input: rawItem,
        referer: manualReferer,
        skipIfDirectPlayer: true,
      });
      if (!extracted.ok && /blocked.*redirect|captcha|anti-bot/i.test(extracted.error || '')) {
        return {
          index,
          rawInput: rawItem,
          embedUrl: rawItem,
          referer: manualReferer,
          title: rawItem,
          ok: false,
          bitrateBps: 0,
          bitrateLabel: 'Blocked',
          width: 0,
          height: 0,
          error: extracted.error,
          elapsedMs: Date.now() - startedAt,
        };
      }
      if (extracted.ok && extracted.candidates && extracted.candidates.length > 0) {
        embedUrl = extracted.candidates[0].url;
        title = extracted.candidates[0].title || extracted.candidates[0].hostname;
        resolvedReferer = manualReferer || extracted.suggestedReferer || '';
      } else {
        embedUrl = normalizeUrl(rawItem);
        title = new URL(embedUrl).hostname;
      }
    } else {
      embedUrl = normalizeUrl(rawItem);
      title = new URL(embedUrl).hostname;
    }
  } catch (err) {
    return {
      index,
      rawInput: rawItem,
      embedUrl: rawItem,
      referer: manualReferer,
      title: rawItem,
      ok: false,
      bitrateBps: 0,
      bitrateLabel: 'Error',
      width: 0,
      height: 0,
      error: err.message || String(err),
      elapsedMs: Date.now() - startedAt,
    };
  }

  const probed = await probeEmbedWithBrowser(embedUrl, resolvedReferer, index);
  return {
    index,
    rawInput: rawItem,
    embedUrl,
    referer: resolvedReferer,
    title,
    ...probed,
    bitrateLabel: formatBitrate(probed.bitrateBps),
    elapsedMs: Date.now() - startedAt,
  };
}

async function handleProbeBestStream(payload) {
  const items = Array.isArray(payload.items) ? payload.items.slice(0, 10) : [];
  if (items.length === 0) {
    return { ok: false, error: 'No links provided to probe.' };
  }

  const results = new Array(items.length);
  let nextIdx = 0;
  let completed = 0;
  const concurrency = Math.min(3, items.length);

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      const result = await probeSingleLink(items[idx], idx, {
        referer: payload.referer || '',
        autoExtract: payload.autoExtract !== false,
      });
      results[idx] = result;
      completed += 1;
      sendToUI('stream:probe-progress', {
        completed,
        total: items.length,
        latest: result,
      });
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const bestRaw = pickBestBitrateResult(results);
  const sorted = [...results].sort((a, b) => {
    if (Boolean(a.ok) !== Boolean(b.ok)) return a.ok ? -1 : 1;
    const bwDiff = (b.bitrateBps || 0) - (a.bitrateBps || 0);
    if (bwDiff !== 0) return bwDiff;
    return (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
  });
  const namedResults = assignShortStreamNames(sorted);
  const best = bestRaw ? namedResults.find((r) => r.index === bestRaw.index) || namedResults[0] : null;

  fallbackQueue.setCandidates(namedResults, best ? best.embedUrl : '');

  return {
    ok: Boolean(best && best.ok),
    best,
    results: namedResults,
    error: best && best.ok ? '' : 'None of the provided links returned a playable stream.',
  };
}

async function scrapeSiteWithBrowser(siteUrl, keywords) {
  const initialHost = new URL(siteUrl).hostname.toLowerCase();
  const scraperPartition = `willstream-scraper-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const scraperSession = session.fromPartition(scraperPartition, { cache: false });
  const chromeUa = cleanUserAgent(scraperSession.getUserAgent());
  if (chromeUa) {
    scraperSession.setUserAgent(chromeUa);
  }
  const proxySettings = presetStore.getSettings().proxy;
  await applyProxyToSession(scraperSession, proxySettings, false).catch(() => {});

  scraperSession.webRequest.onBeforeRequest((details, callback) => {
    if (adBlocker && adBlocker.evaluate(details.url).blocked) {
      callback({ cancel: true });
      return;
    }
    if (details.resourceType === 'mainFrame') {
      try {
        const host = new URL(details.url).hostname.toLowerCase();
        if (!isSameSiteFamily(host, initialHost)) {
          callback({ cancel: true });
          return;
        }
      } catch {
        callback({ cancel: true });
        return;
      }
    }
    callback({ cancel: false });
  });

  const scraperWin = new BrowserWindow({
    width: 1280,
    height: 720,
    show: false,
    webPreferences: {
      partition: scraperPartition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const wc = scraperWin.webContents;
  wc.setAudioMuted(true);
  wc.setWebRTCIPHandlingPolicy(getWebRtcPolicy(proxySettings));
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));

  const guardTopNav = (event, targetUrl) => {
    try {
      const host = new URL(targetUrl).hostname.toLowerCase();
      if (!isSameSiteFamily(host, initialHost) || (adBlocker && adBlocker.evaluate(targetUrl).blocked)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  };
  wc.on('will-navigate', guardTopNav);
  wc.on('will-redirect', guardTopNav);

  const scrapeDomScript = `(() => {
    const html = document.documentElement ? document.documentElement.outerHTML : '';
    const rawLinks = [];

    for (const div of document.querySelectorAll('div[href], div[data-href], div[data-url]')) {
      const href = div.getAttribute('href') || div.dataset?.href || div.dataset?.url || '';
      if (!href) continue;
      rawLinks.push({
        href,
        text: div.innerText || div.textContent || '',
        title: div.getAttribute('title') || div.getAttribute('aria-label') || '',
      });
    }

    for (const anchor of document.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href') || '';
      if (!href) continue;
      const parentDiv = anchor.closest('div');
      const containerText = parentDiv ? (parentDiv.innerText || parentDiv.textContent || '') : '';
      rawLinks.push({
        href,
        text: anchor.innerText || anchor.textContent || '',
        containerText: containerText.slice(0, 350),
        title: anchor.getAttribute('title') || anchor.getAttribute('aria-label') || '',
      });
    }

    return { url: window.location.href, htmlSample: html.slice(0, 60000), rawLinks };
  })()`;

  try {
    await Promise.race([
      wc.loadURL(siteUrl).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 7500)),
    ]);

    for (let attempt = 0; attempt < 7; attempt += 1) {
      if (scraperWin.isDestroyed()) break;
      const snapshot = await wc.executeJavaScript(scrapeDomScript).catch(() => null);
      if (snapshot) {
        const gate = detectAntiBotGate(snapshot.htmlSample);
        if (gate) {
          return { siteUrl: snapshot.url || siteUrl, matches: [], detectedGate: gate };
        }
        const matches = rankMatchedLinks(snapshot.rawLinks || [], snapshot.url || siteUrl, keywords, adBlocker);
        if (matches.length > 0) {
          return { siteUrl: snapshot.url || siteUrl, matches, detectedGate: null };
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    return { siteUrl: wc.getURL() || siteUrl, matches: [], detectedGate: null };
  } finally {
    if (!scraperWin.isDestroyed()) {
      scraperWin.destroy();
    }
    scraperSession.clearStorageData().catch(() => {});
  }
}

async function handleFinderSearchAndProbe(payload) {
  const rawKeywords = (payload && payload.keywords ? payload.keywords : '').trim();
  const keywords = parseKeywords(rawKeywords);
  if (keywords.length === 0) {
    return { ok: false, error: 'Please enter at least one keyword to search for.' };
  }

  presetStore.updateSettings({ finderKeywords: rawKeywords });

  const allSources = sourceFileStore.listSources();
  let targetSources = Array.isArray(payload.siteIds) && payload.siteIds.length > 0
    ? allSources.filter((s) => payload.siteIds.includes(s.id))
    : allSources.filter((s) => s.enabled !== false);

  if (Array.isArray(payload.sites) && payload.sites.length > 0) {
    const adHoc = [];
    for (let i = 0; i < payload.sites.length; i += 1) {
      try {
        const normalized = normalizeUrl(payload.sites[i]);
        adHoc.push({
          id: `adhoc-${i}`,
          name: new URL(normalized).hostname,
          url: normalized,
          enabled: true,
        });
      } catch {
        // Ignore invalid ad-hoc site URL
      }
    }
    if (adHoc.length > 0) {
      targetSources = payload.includeSavedSources ? [...targetSources, ...adHoc] : adHoc;
    }
  }

  if (targetSources.length === 0) {
    return { ok: false, error: 'Add and enable at least one source website in Site Finder first.' };
  }

  const streamSession = session.fromPartition(STREAM_PARTITION);
  const siteErrors = [];
  const allMatches = [];
  let sitesCompleted = 0;

  sendToUI('finder:progress', {
    stage: 'scraping',
    message: `Scraping 0/${targetSources.length} site(s)...`,
  });

  // 1. Scrape enabled source websites (concurrency 3)
  let nextSiteIdx = 0;
  async function siteWorker() {
    while (nextSiteIdx < targetSources.length) {
      const site = targetSources[nextSiteIdx];
      nextSiteIdx += 1;
      try {
        const staticRes = await fetchAndScrapeSite(site.url, keywords, {
          adBlocker,
          fetchImpl: (u, init) => streamSession.fetch(u, init),
        });
        if (staticRes.blockedRedirect || staticRes.detectedGate) {
          siteErrors.push(`${site.name}: ${staticRes.blockedRedirect || staticRes.detectedGate}`);
        } else if (staticRes.matches.length > 0) {
          for (const m of staticRes.matches) {
            allMatches.push({ ...m, siteName: site.name });
          }
        } else {
          const browserRes = await scrapeSiteWithBrowser(site.url, keywords);
          if (browserRes.detectedGate) {
            siteErrors.push(`${site.name}: ${browserRes.detectedGate}`);
          } else {
            for (const m of browserRes.matches) {
              allMatches.push({ ...m, siteName: site.name });
            }
          }
        }
      } catch (err) {
        siteErrors.push(`${site.name}: ${err.message || String(err)}`);
      } finally {
        sitesCompleted += 1;
        sendToUI('finder:progress', {
          stage: 'scraping',
          message: `Scraped ${sitesCompleted}/${targetSources.length} site(s)...`,
        });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(3, targetSources.length) }, () => siteWorker()));

  // Deduplicate matched page URLs across sites
  const matchedPagesMap = new Map();
  for (const m of allMatches) {
    const prev = matchedPagesMap.get(m.url);
    if (!prev || m.score > prev.score) {
      matchedPagesMap.set(m.url, m);
    }
  }
  const matchedPages = Array.from(matchedPagesMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  if (matchedPages.length === 0) {
    return {
      ok: false,
      sitesSearched: targetSources.length,
      matchedPagesCount: 0,
      siteErrors,
      error:
        siteErrors.length > 0 && siteErrors.length === targetSources.length
          ? siteErrors[0]
          : `No links matching "${rawKeywords}" were found on ${targetSources.length} site(s).`,
    };
  }

  // 2. Assemble ALL iframes across all matched pages
  sendToUI('finder:progress', {
    stage: 'extracting',
    message: `Extracting iframes from ${matchedPages.length} matched link(s)...`,
  });

  const assembledTargets = [];
  const seenEmbedUrls = new Set();

  let nextPageIdx = 0;
  async function extractWorker() {
    while (nextPageIdx < matchedPages.length) {
      const page = matchedPages[nextPageIdx];
      nextPageIdx += 1;
      try {
        const extracted = await handleExtractIframes({
          input: page.url,
          skipIfDirectPlayer: true,
        });
        if (extracted.ok && extracted.candidates && extracted.candidates.length > 0) {
          for (const cand of extracted.candidates) {
            if (seenEmbedUrls.has(cand.url)) continue;
            seenEmbedUrls.add(cand.url);
            assembledTargets.push({
              rawInput: page.url,
              embedUrl: cand.url,
              referer: extracted.suggestedReferer || page.url,
              title: `${page.title} (${cand.hostname})`,
              siteName: page.siteName,
            });
          }
        } else if (extracted.ok && extracted.directPlayer && !seenEmbedUrls.has(page.url)) {
          seenEmbedUrls.add(page.url);
          assembledTargets.push({
            rawInput: page.url,
            embedUrl: page.url,
            referer: page.sourceUrl || '',
            title: page.title,
            siteName: page.siteName,
          });
        }
      } catch {
        // Ignore individual page extraction failure
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(3, matchedPages.length) }, () => extractWorker()));

  const targetsToProbe = assembledTargets.slice(0, 12);
  if (targetsToProbe.length === 0) {
    return {
      ok: false,
      sitesSearched: targetSources.length,
      matchedPagesCount: matchedPages.length,
      siteErrors,
      error: `Found ${matchedPages.length} matching link(s), but none contained an extractable <iframe> stream.`,
    };
  }

  // 3. Probe all assembled iframes for bitrate
  sendToUI('finder:progress', {
    stage: 'probing',
    message: `Probing bitrates 0/${targetsToProbe.length}...`,
  });

  const probeResults = new Array(targetsToProbe.length);
  let nextTargetIdx = 0;
  let probedCount = 0;

  async function probeWorker() {
    while (nextTargetIdx < targetsToProbe.length) {
      const idx = nextTargetIdx;
      nextTargetIdx += 1;
      const target = targetsToProbe[idx];
      const measured = await probeEmbedWithBrowser(target.embedUrl, target.referer, idx);
      probeResults[idx] = {
        index: idx,
        rawInput: target.rawInput,
        embedUrl: target.embedUrl,
        referer: target.referer,
        title: target.title,
        siteName: target.siteName,
        ...measured,
        bitrateLabel: formatBitrate(measured.bitrateBps),
      };
      probedCount += 1;
      sendToUI('finder:progress', {
        stage: 'probing',
        message: `Probing bitrates ${probedCount}/${targetsToProbe.length}...`,
      });
    }
  }

  await Promise.all(Array.from({ length: Math.min(3, targetsToProbe.length) }, () => probeWorker()));

  const bestRaw = pickBestBitrateResult(probeResults);
  const sorted = [...probeResults].sort((a, b) => {
    if (Boolean(a.ok) !== Boolean(b.ok)) return a.ok ? -1 : 1;
    const bwDiff = (b.bitrateBps || 0) - (a.bitrateBps || 0);
    if (bwDiff !== 0) return bwDiff;
    return (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
  });
  const namedResults = assignShortStreamNames(sorted);
  const best = bestRaw ? namedResults.find((r) => r.index === bestRaw.index) || namedResults[0] : null;

  fallbackQueue.setCandidates(namedResults, best ? best.embedUrl : '');

  return {
    ok: Boolean(best && best.ok),
    best,
    results: namedResults,
    sitesSearched: targetSources.length,
    matchedPagesCount: matchedPages.length,
    siteErrors,
    error: best && best.ok ? '' : 'Matched iframes did not return a playable stream.',
  };
}

function listLoadingIcons() {
  const dir = path.join(__dirname, '../../loading_icons');
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && /\.(png|jpe?g|webp|gif|svg)$/i.test(e.name))
      .map((e) => `../../loading_icons/${encodeURIComponent(e.name)}`);
  } catch {
    return [];
  }
}

function registerIpc() {
  ipcMain.handle('app:get-state', () => ({
    settings: presetStore.getSettings(),
    presets: presetStore.listPresets(),
    sources: sourceFileStore.listSources(),
    sourcesFilePath: sourceFileStore.filePath,
    stream: getStreamSnapshot(),
    windowState: getWindowStateSnapshot(),
    blockedCount,
    blockedLog,
    loadedDomains: getLoadedDomainsSnapshot(),
    filterListStatus: filterListStore.getStatus(),
    apiStatus: apiRuntimeStatus,
    tvServerStatus: getTvServerStatusSnapshot(),
    platform: process.platform,
    loadingIcons: listLoadingIcons(),
    menuMusicUrl: menuMusicPath ? pathToFileURL(menuMusicPath).href : '',
    willblock: {
      modelReady: Boolean(willblockAssets.modelPath),
      overlayUrl: willblockAssets.overlayPath ? pathToFileURL(willblockAssets.overlayPath).href : '',
      musicUrl: willblockAssets.musicPath ? pathToFileURL(willblockAssets.musicPath).href : '',
      videoCount: listWillblockVideos(APP_ROOT).length,
      trainingStats: getWillblockTrainingStats(getWillblockTrainingRoot()),
    },
  }));

  ipcMain.handle('stream:load', async (_event, payload) => {
    try {
      return { ok: true, stream: await loadStreamIntoView(payload || {}) };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('stream:extract-iframe', async (_event, payload) => {
    try {
      return await handleExtractIframes(payload || {});
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('stream:probe-best', async (_event, payload) => {
    try {
      return await handleProbeBestStream(payload || {});
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('finder:search-and-probe', async (_event, payload) => {
    try {
      return await handleFinderSearchAndProbe(payload || {});
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('scoreboard:get', async (_event, payload) => {
    try {
      const league = payload && payload.league === 'nfl' ? 'nfl' : 'nba';
      const forceRefresh = Boolean(payload && payload.forceRefresh);
      const data = await getScoreboard(undefined, league, { forceRefresh });
      return { ok: true, ...data };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('sources:save', (_event, source) => {
    try {
      const saved = sourceFileStore.saveSource(source || {});
      return { ok: true, saved, sources: sourceFileStore.listSources() };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('sources:toggle', (_event, { id, enabled }) => {
    const toggled = sourceFileStore.toggleSource(id, enabled);
    return { toggled, sources: sourceFileStore.listSources() };
  });

  ipcMain.handle('sources:delete', (_event, id) => {
    const deleted = sourceFileStore.deleteSource(id);
    return { deleted, sources: sourceFileStore.listSources() };
  });

  ipcMain.handle('sources:reload', () => sourceFileStore.listSources());

  ipcMain.handle('sources:open-file', async () => {
    sourceFileStore.ensureExists();
    await shell.openPath(sourceFileStore.filePath);
    return sourceFileStore.filePath;
  });

  ipcMain.handle('stream:reload', (_event, slotId) => {
    const target = slotId
      ? streamSlots.find((s) => s.id === slotId)
      : getFocusedSlot();
    if (target && target.view && !target.view.webContents.isDestroyed()) {
      target.view.webContents.reloadIgnoringCache();
    }
    return getStreamSnapshot();
  });

  ipcMain.handle('stream:stop', async () => stopAllStreams());

  ipcMain.handle('stream:close-slot', async (_event, slotId) => {
    const idx = streamSlots.findIndex((s) => s.id === slotId);
    if (idx === -1) return getStreamSnapshot();
    const [removed] = streamSlots.splice(idx, 1);
    destroySlotView(removed);

    if (streamSlots.length === 0) {
      return stopAllStreams();
    }

    if (focusedSlotId === slotId) {
      const nextSlot = streamSlots[Math.min(idx, streamSlots.length - 1)];
      focusedSlotId = nextSlot.id;
      nextSlot.isMuted = false;
      syncAudioMuteState();
    }
    updateStreamBounds();
    sendChatOverlayData(target);
    sendToUI('stream:status', getStreamSnapshot());
    evaluateClutchAlertsFromCache();
    return getStreamSnapshot();
  });

  ipcMain.handle('stream:focus-slot', (_event, payload) => {
    const slotId = typeof payload === 'string' ? payload : payload?.slotId;
    const soloAudio = typeof payload === 'object' && payload ? payload.soloAudio !== false : true;
    const target = streamSlots.find((s) => s.id === slotId);
    if (!target) return getStreamSnapshot();

    focusedSlotId = target.id;
    if (soloAudio) {
      for (const s of streamSlots) {
        s.isMuted = s.id !== target.id;
      }
      syncAudioMuteState();
    }
    updateStreamBounds();
    sendChatOverlayData(target);
    sendToUI('stream:status', getStreamSnapshot());
    evaluateClutchAlertsFromCache();
    return getStreamSnapshot();
  });

  ipcMain.handle('stream:toggle-slot-mute', (_event, slotId) => {
    const target = streamSlots.find((s) => s.id === slotId);
    if (!target) return getStreamSnapshot();
    target.isMuted = !target.isMuted;
    syncAudioMuteState();
    sendToUI('stream:status', getStreamSnapshot());
    return getStreamSnapshot();
  });

  ipcMain.handle('stream:set-layout', (_event, mode) => {
    layoutMode = mode === 'focus' ? 'focus' : 'grid';
    updateStreamBounds();
    sendChatOverlayData(target);
    sendToUI('stream:status', getStreamSnapshot());
    evaluateClutchAlertsFromCache();
    return getStreamSnapshot();
  });

  ipcMain.handle('ui:set-picker-open', (_event, open) => {
    isPickerOpen = Boolean(open);
    updateStreamBounds();
    sendChatOverlayData(target);
    sendToUI('stream:status', getStreamSnapshot());
    evaluateClutchAlertsFromCache();
    return getStreamSnapshot();
  });

  ipcMain.handle('ui:set-multistream-drawer', (_event, payload) => {
    const open = typeof payload === 'boolean' ? payload : Boolean(payload?.open);
    const width = typeof payload === 'object' && Number.isFinite(payload?.width)
      ? Math.max(240, Math.min(480, Math.round(payload.width)))
      : 340;
    sideDrawerWidth = open ? width : 0;
    updateStreamBounds();
    sendChatOverlayData(target);
    sendToUI('stream:status', getStreamSnapshot());
    evaluateClutchAlertsFromCache();
    return getStreamSnapshot();
  });

  ipcMain.handle('clutch:dismiss', (_event, payload) => {
    if (payload && payload.gameId && payload.phase) {
      clutchTracker.dismiss(payload.gameId, payload.phase);
    }
    evaluateClutchAlertsFromCache();
    return { ok: true };
  });

  ipcMain.handle('clutch:check-now', async () => {
    await pollClutchGames();
    return { ok: true };
  });

  ipcMain.handle('willblock:toggle-override', (_event, slotId) => toggleWillblockOverride(slotId));
  ipcMain.handle('willblock:toggle-manual-ad', (_event, slotId) => toggleManualAd(slotId));
  ipcMain.handle('willblock:return-to-stream', (_event, slotId) => returnFromGamePiP(slotId));
  ipcMain.handle('willblock:report-wrong', (_event, payload) =>
    reportWrongWillblockReading(payload?.slotId)
  );
  ipcMain.handle('willblock:retrain', () => retrainWillblockModel());
  ipcMain.handle('willblock:open-training-dir', async () => {
    const dir = getWillblockTrainingRoot();
    if (!dir) return { ok: false, error: 'Training directory unavailable.' };
    fs.mkdirSync(path.join(dir, 'game'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'ad'), { recursive: true });
    await shell.openPath(dir);
    return { ok: true, dir };
  });
  ipcMain.handle('chat:set-enabled', (_event, enabled) => setChatOverlayEnabled(enabled));

  ipcMain.handle('notif:action', (_event, payload) => handleNotificationAction(payload));
  ipcMain.handle('notif:highlight', (_event, payload) => {
    const items = getActiveFloatingNotificationItems();
    notifFocusState = reconcileNotificationFocus(items, payload);
    sendFloatingNotificationsData();
    return notifFocusState;
  });
  ipcMain.handle('notif:resize', (_event, heightPx) => {
    const nextH = Number(heightPx);
    if (Number.isFinite(nextH) && nextH > 40 && nextH < 480 && nextH !== notificationContentHeight) {
      notificationContentHeight = Math.round(nextH);
      updateStreamBounds();
    }
    return notificationContentHeight;
  });

  ipcMain.handle('stream:switch-fallback', () => switchBufferingFallbackStream());

  ipcMain.handle('stream:dismiss-buffering', () => dismissBufferingPrompt());

  ipcMain.handle('stream:set-muted', (_event, muted) => {
    isMuted = Boolean(muted);
    syncAudioMuteState();
    for (const s of streamSlots) {
      sendOverlayState(s);
    }
    sendToUI('stream:status', getStreamSnapshot());
    return isMuted;
  });

  ipcMain.handle('stream:devtools', () => {
    const focused = getFocusedSlot();
    if (focused && focused.active && focused.view && !focused.view.webContents.isDestroyed()) {
      focused.view.webContents.openDevTools({ mode: 'detach' });
    }
  });

  ipcMain.handle('stream:set-autoplay', (_event, enabled) => {
    const next = Boolean(enabled);
    for (const slot of streamSlots) {
      slot.autoPlayClick = next;
    }
    presetStore.updateSettings({ autoPlayClick: next });
    if (next && streamSlots.length > 0) {
      triggerAutoPlayAllFrames();
    }
    sendToUI('stream:status', getStreamSnapshot());
    return presetStore.getSettings();
  });

  ipcMain.handle('window:set-always-on-top', (_event, enabled) => {
    const next = Boolean(enabled);
    if (mainWindow) {
      mainWindow.setAlwaysOnTop(next, 'floating');
    }
    presetStore.updateSettings({ alwaysOnTop: next });
    const state = getWindowStateSnapshot();
    sendToUI('window:state', state);
    return state;
  });

  ipcMain.handle('window:set-borderless', (_event, enabled) => {
    setBorderless(enabled);
    return getWindowStateSnapshot();
  });

  ipcMain.handle('window:set-chrome-height', (_event, height) => {
    if (typeof height === 'number' && Number.isFinite(height)) {
      currentChromeHeight = Math.max(0, Math.round(height));
      updateStreamBounds();
    }
    return currentChromeHeight;
  });

  ipcMain.handle('ui:set-settings-open', (_event, open) => {
    isSettingsOpen = Boolean(open);
    updateStreamBounds();
    if (!isSettingsOpen && streamSlots.length === 0) {
      checkForGitUpdatesOnHome();
    }
    return isSettingsOpen;
  });

  ipcMain.handle('ui:list-loading-icons', () => listLoadingIcons());

  ipcMain.handle('window:minimize', () => {
    if (mainWindow) mainWindow.minimize();
  });

  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    const state = getWindowStateSnapshot();
    sendToUI('window:state', state);
    return state;
  });

  ipcMain.handle('window:close', () => {
    if (mainWindow) mainWindow.close();
  });

  ipcMain.handle('settings:update', (_event, patch) => {
    const updated = presetStore.updateSettings(patch || {});
    syncAdblockerFromSettings(updated);
    if (updated.willblockEnabled === false || getWillblockMode() !== 'game') {
      for (const s of streamSlots) {
        s.gamePiPActive = false;
      }
    }
    if (updated.willblockEnabled === false) {
      for (const s of streamSlots) {
        s.adBlocked = false;
        s.adConsecutiveHits = 0;
        s.adConfidence = 0;
      }
    }
    for (const s of streamSlots) {
      if (isSlotOverlayShown(s)) {
        ensureSlotOverlayView(s);
      }
      sendOverlayState(s);
    }
    syncAudioMuteState();
    if (chatOverlayView && !chatOverlayView.webContents.isDestroyed()) {
      sendChatOverlayData(getFocusedSlot());
    }
    updateStreamBounds();
    sendToUI('stream:status', getStreamSnapshot());
    return {
      ...updated,
      willblockVideoCount: listWillblockVideos(APP_ROOT).length,
    };
  });

  ipcMain.handle('proxy:update', async (_event, proxyPatch) => {
    try {
      const current = presetStore.getSettings().proxy;
      const candidateProxy = { ...current, ...(proxyPatch || {}) };
      // Validate before persisting
      buildElectronProxyConfig(candidateProxy);
      const updated = presetStore.updateSettings({ proxy: candidateProxy });
      await applyProxyToSession(session.fromPartition(STREAM_PARTITION), updated.proxy, true);
      return { ok: true, settings: updated };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('proxy:check-ip', async () => {
    const streamSession = session.fromPartition(STREAM_PARTITION);
    const proxyEnabled = Boolean(presetStore.getSettings().proxy?.enabled);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await streamSession.fetch('https://ipwho.is/', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ip) {
          return {
            ok: true,
            proxyEnabled,
            ip: data.ip,
            country: data.country || '',
            city: data.city || '',
            isp: data.connection?.isp || data.connection?.org || '',
          };
        }
      }
      const fallback = await streamSession.fetch('https://api.ipify.org?format=json', {
        method: 'GET',
        signal: controller.signal,
      });
      if (!fallback.ok) {
        return { ok: false, error: `Exit IP check returned HTTP ${fallback.status}` };
      }
      const fallbackData = await fallback.json();
      return {
        ok: true,
        proxyEnabled,
        ip: fallbackData.ip || 'Unknown',
        country: '',
        city: '',
        isp: '',
      };
    } catch (err) {
      return {
        ok: false,
        error: `Could not reach exit IP check (${err.message || String(err)}). Verify your proxy is running.`,
      };
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('presets:save', (_event, preset) => {
    const saved = presetStore.savePreset(preset || {});
    return { saved, presets: presetStore.listPresets() };
  });

  ipcMain.handle('presets:delete', (_event, id) => {
    const deleted = presetStore.deletePreset(id);
    return { deleted, presets: presetStore.listPresets() };
  });

  ipcMain.handle('adblock:clear-log', () => {
    blockedLog = [];
    blockedCount = 0;
    sendToUI('adblock:event', { entry: null, blockedCount: 0, blockedLog: [] });
    return { blockedCount, blockedLog };
  });

  ipcMain.handle('adblock:allow-domain', (_event, domain) => {
    const clean = String(domain || '').trim().toLowerCase();
    if (!clean) return presetStore.getSettings();
    const current = presetStore.getSettings();
    const rule = `@@${clean}`;
    const existingLines = (current.customRulesText || '').split(/\r?\n/);
    if (!existingLines.includes(rule)) {
      const nextText = `${current.customRulesText || ''}\n${rule}`.trim();
      const updated = presetStore.updateSettings({ customRulesText: nextText });
      syncAdblockerFromSettings(updated);
      return updated;
    }
    return current;
  });

  ipcMain.handle('adblock:block-domain', (_event, domain) => {
    const clean = String(domain || '').trim().toLowerCase();
    if (!clean) return presetStore.getSettings();
    const current = presetStore.getSettings();
    const rule = `||${clean}^`;
    const existingLines = (current.customRulesText || '').split(/\r?\n/);
    let updated = current;
    if (!existingLines.includes(rule)) {
      const nextText = `${current.customRulesText || ''}\n${rule}`.trim();
      updated = presetStore.updateSettings({ customRulesText: nextText });
      syncAdblockerFromSettings(updated);
    }
    loadedDomainsMap.delete(clean);
    sendToUI('adblock:domains', getLoadedDomainsSnapshot());
    return updated;
  });

  ipcMain.handle('adblock:sync-lists', async () => {
    const streamSession = session.fromPartition(STREAM_PARTITION);
    const res = await filterListStore.sync({
      fetchImpl: (url, init) => streamSession.fetch(url, init),
    });
    if (res.ok) {
      const current = presetStore.getSettings();
      syncAdblockerFromSettings(current, {
        communityDomains: filterListStore.getDomains(),
      });
    }
    return res;
  });

  ipcMain.handle('api:update', async (_event, apiPatch) => {
    try {
      const current = presetStore.getSettings().api;
      const next = { ...current, ...(apiPatch || {}) };
      const portNum = Number.parseInt(next.port, 10);
      if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
        return { ok: false, error: 'API port must be between 1024 and 65535.' };
      }
      next.port = portNum;
      next.enabled = Boolean(next.enabled);
      next.token = String(next.token || '').trim();

      const updated = presetStore.updateSettings({ api: next });
      await syncApiServer(updated.api);
      return { ok: true, settings: updated, apiStatus: apiRuntimeStatus };
    } catch (err) {
      return { ok: false, error: err.message || String(err), apiStatus: apiRuntimeStatus };
    }
  });

  ipcMain.handle('tv-server:get-status', () => getTvServerStatusSnapshot());

  ipcMain.handle('tv-server:update', async (_event, tvPatch) => {
    try {
      const current = presetStore.getSettings().tvServer || {};
      const next = { ...current, ...(tvPatch || {}) };
      const portNum = Number.parseInt(next.port, 10);
      if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
        return {
          ok: false,
          error: 'TV Server port must be between 1024 and 65535.',
          tvServerStatus: getTvServerStatusSnapshot(),
        };
      }
      next.port = portNum;
      next.enabled = Boolean(next.enabled);
      next.host = String(next.host || '0.0.0.0').trim() === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0';
      next.token = String(next.token || '').trim();
      next.allowWillblockClassify = next.allowWillblockClassify !== false;
      next.autoBroadcastClutch = next.autoBroadcastClutch !== false;

      const updated = presetStore.updateSettings({ tvServer: next });
      await syncTvServer(updated.tvServer);
      return { ok: true, settings: updated, tvServerStatus: getTvServerStatusSnapshot() };
    } catch (err) {
      return { ok: false, error: err.message || String(err), tvServerStatus: getTvServerStatusSnapshot() };
    }
  });
}

function getTvServerStatusSnapshot() {
  const running = Boolean(tvServerInstance && tvServerInstance.server);
  const host = running ? tvServerInstance.host : (tvServerRuntimeStatus.host || '0.0.0.0');
  const port = running ? tvServerInstance.port : (tvServerRuntimeStatus.port || 0);
  const lanUrls = running
    ? (host === '0.0.0.0' ? getLanUrls(port) : [`http://127.0.0.1:${port}`])
    : [];
  return {
    running,
    host,
    port,
    lanUrls,
    authRequired: running ? Boolean(tvServerInstance.token) : false,
    activeProxySessions: hlsProxyManager ? hlsProxyManager.getActiveCount() : 0,
    sseClients: running ? tvServerInstance.sseClients.size : 0,
    hasWillblock: Boolean(willblockAssets.modelPath),
    hasBrowserExtractor: true,
    hasThumbnailer: true,
    error: tvServerRuntimeStatus.error || '',
  };
}

function ensureHlsProxyManager() {
  if (!hlsProxyManager) {
    hlsProxyManager = new HlsProxyManager({
      adBlocker,
      fetchImpl: (u, init) => session.fromPartition(STREAM_PARTITION).fetch(u, init),
    });
  } else {
    hlsProxyManager.setAdBlocker(adBlocker);
  }
  return hlsProxyManager;
}

function buildTvServerHandlers(getAllowWillblock = () => true) {
  const baseHandlers = createTvHandlers({
    appRoot: APP_ROOT,
    userDataDir: app.getPath('userData'),
    proxyManager: ensureHlsProxyManager(),
    adBlocker,
    willblockClassifier,
    nativeImage,
    findAndProbe: handleFinderSearchAndProbe,
    mode: IS_TV_SERVER ? 'electron-tv-server' : 'electron-desktop-server',
    getWillblockThreshold: () => {
      const s = presetStore ? presetStore.getSettings() : {};
      return typeof s.willblockConfidenceThreshold === 'number' ? s.willblockConfidenceThreshold : 0.6;
    },
    listSources: () => sourceFileStore.listSources(),
    saveSource: (body) => {
      const saved = sourceFileStore.saveSource(body || {});
      const sources = sourceFileStore.listSources();
      sendToUI('sources:updated', sources);
      return { ok: true, saved, sources };
    },
    deleteSource: (id) => {
      const deleted = sourceFileStore.deleteSource(id);
      const sources = sourceFileStore.listSources();
      sendToUI('sources:updated', sources);
      return { deleted, sources };
    },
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

async function syncTvServer(tvSettings) {
  if (tvServerInstance) {
    await tvServerInstance.stop();
    tvServerInstance = null;
  }

  const shouldRun = Boolean(IS_TV_SERVER || (tvSettings && tvSettings.enabled));
  if (!shouldRun) {
    tvServerRuntimeStatus = {
      ...tvServerRuntimeStatus,
      running: false,
      host: tvSettings?.host || '0.0.0.0',
      port: Number(tvSettings?.port) || 17846,
      lanUrls: [],
      authRequired: Boolean(tvSettings?.token),
      error: '',
    };
    return getTvServerStatusSnapshot();
  }

  const targetHost = IS_TV_SERVER
    ? (process.env.WILLSTREAM_HOST || '0.0.0.0')
    : (String(tvSettings?.host || '0.0.0.0').trim() === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0');
  const targetPort = IS_SMOKE_TEST
    ? 0
    : Number(IS_TV_SERVER ? (process.env.WILLSTREAM_PORT || tvSettings?.port || 17846) : (tvSettings?.port || 17846));
  const targetToken = String(
    IS_TV_SERVER ? (process.env.WILLSTREAM_TOKEN ?? tvSettings?.token ?? '') : (tvSettings?.token ?? '')
  ).trim();

  const handlers = buildTvServerHandlers(() => {
    const s = presetStore ? presetStore.getSettings() : {};
    return s.tvServer?.allowWillblockClassify !== false;
  });

  tvServerInstance = new LocalApiServer({
    host: targetHost,
    port: targetPort,
    token: targetToken,
    handlers,
  });

  try {
    const boundPort = await tvServerInstance.start(targetPort, targetHost);
    tvServerRuntimeStatus = {
      ...tvServerRuntimeStatus,
      running: true,
      host: targetHost,
      port: boundPort,
      authRequired: Boolean(targetToken),
      error: '',
    };
  } catch (err) {
    tvServerInstance = null;
    tvServerRuntimeStatus = {
      ...tvServerRuntimeStatus,
      running: false,
      host: targetHost,
      port: targetPort,
      error: err.code === 'EADDRINUSE'
        ? `Port ${targetPort} is already in use.`
        : (err.message || String(err)),
    };
  }
  return getTvServerStatusSnapshot();
}

async function syncApiServer(apiSettings) {
  if (apiServer) {
    await apiServer.stop();
    apiServer = null;
  }
  if (!IS_TV_SERVER && (!apiSettings || apiSettings.enabled === false)) {
    apiRuntimeStatus = { running: false, port: 0, error: '' };
    return apiRuntimeStatus;
  }

  if (!hlsProxyManager) {
    hlsProxyManager = new HlsProxyManager({
      adBlocker,
      fetchImpl: (u, init) => session.fromPartition(STREAM_PARTITION).fetch(u, init),
    });
  } else {
    hlsProxyManager.setAdBlocker(adBlocker);
  }

  const targetHost = IS_TV_SERVER
    ? (process.env.WILLSTREAM_HOST || '0.0.0.0')
    : (String(apiSettings?.host || '127.0.0.1').trim() || '127.0.0.1');
  const targetPort = IS_SMOKE_TEST
    ? 0
    : Number(process.env.WILLSTREAM_PORT || apiSettings?.port) || 17845;
  const targetToken = String(process.env.WILLSTREAM_TOKEN ?? apiSettings?.token ?? '').trim();

  const tvHandlers = createTvHandlers({
    appRoot: APP_ROOT,
    userDataDir: app.getPath('userData'),
    proxyManager: hlsProxyManager,
    adBlocker,
    willblockClassifier,
    nativeImage,
    findAndProbe: handleFinderSearchAndProbe,
    mode: IS_TV_SERVER ? 'electron-tv-server' : 'electron-desktop',
    getWillblockThreshold: () => {
      const s = presetStore ? presetStore.getSettings() : {};
      return typeof s.willblockConfidenceThreshold === 'number' ? s.willblockConfidenceThreshold : 0.6;
    },
    listSources: () => sourceFileStore.listSources(),
    saveSource: (body) => {
      const saved = sourceFileStore.saveSource(body || {});
      const sources = sourceFileStore.listSources();
      sendToUI('sources:updated', sources);
      return { ok: true, saved, sources };
    },
    deleteSource: (id) => {
      const deleted = sourceFileStore.deleteSource(id);
      const sources = sourceFileStore.listSources();
      sendToUI('sources:updated', sources);
      return { deleted, sources };
    },
  });

  apiServer = new LocalApiServer({
    host: targetHost,
    port: targetPort,
    token: targetToken,
    handlers: {
      ...tvHandlers,
      getStatus: () => ({
        stream: getStreamSnapshot(),
        windowState: getWindowStateSnapshot(),
        sources: sourceFileStore.listSources(),
        presets: presetStore.listPresets(),
        tv: {
          activeProxySessions: hlsProxyManager ? hlsProxyManager.getActiveCount() : 0,
          sseClients: apiServer ? apiServer.sseClients.size : 0,
          host: targetHost,
          lanUrls: getLanUrls(targetPort),
        },
      }),
      findByKeywords: async (body) => {
        const res = await handleFinderSearchAndProbe(body || {});
        if (res.ok && res.best && body.autoPlay !== false && !body.returnOnly && !IS_TV_SERVER) {
          await loadStreamIntoView({
            input: res.best.embedUrl,
            referer: res.best.referer,
            keywords: body.keywords || '',
            sourcePageUrl: res.best.rawInput || '',
            label: body.label || res.best.shortTitle || '',
            probeMeta: {
              bitrateBps: res.best.bitrateBps || 0,
              width: res.best.width || 0,
              height: res.best.height || 0,
            },
          });
          sendToUI('finder:external-results', { best: res.best, results: res.results });
          if (body.focusWindow !== false && mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          }
          return { ...res, stream: getStreamSnapshot() };
        }
        return res;
      },
      watchStream: async (body) => {
        if (!body || !body.input) {
          return { ok: false, error: 'Missing "input" URL or <iframe>.' };
        }
        const stream = await loadStreamIntoView(body);
        if (body.focusWindow !== false && mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
        return { ok: true, stream };
      },
      stopStream: async () => stopAllStreams(),
      updateWindow: async (body = {}) => {
        if (typeof body.alwaysOnTop === 'boolean' && mainWindow) {
          mainWindow.setAlwaysOnTop(body.alwaysOnTop, 'floating');
          presetStore.updateSettings({ alwaysOnTop: body.alwaysOnTop });
        }
        if (typeof body.borderless === 'boolean') {
          setBorderless(body.borderless);
        }
        if (typeof body.muted === 'boolean') {
          isMuted = body.muted;
          syncAudioMuteState();
          sendToUI('stream:status', getStreamSnapshot());
        }
        if (body.show && mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
        const ws = getWindowStateSnapshot();
        sendToUI('window:state', ws);
        return ws;
      },
      listSources: () => sourceFileStore.listSources(),
      saveSource: (body) => {
        const saved = sourceFileStore.saveSource(body || {});
        const sources = sourceFileStore.listSources();
        sendToUI('sources:updated', sources);
        return { ok: true, saved, sources };
      },
      deleteSource: (id) => {
        const deleted = sourceFileStore.deleteSource(id);
        const sources = sourceFileStore.listSources();
        sendToUI('sources:updated', sources);
        return { deleted, sources };
      },
    },
  });

  try {
    const boundPort = await apiServer.start(targetPort, targetHost);
    apiRuntimeStatus = { running: true, port: boundPort, host: targetHost, error: '' };
  } catch (err) {
    apiServer = null;
    apiRuntimeStatus = { running: false, port: 0, host: targetHost, error: err.message || String(err) };
  }
  return apiRuntimeStatus;
}

app.on('login', (event, webContents, _details, authInfo, callback) => {
  if (!authInfo || !authInfo.isProxy || !activeProxyAuth) {
    return;
  }
  const key = `${webContents ? webContents.id : 0}:${authInfo.host}:${authInfo.port}`;
  const now = Date.now();
  const prev = proxyAuthAttempts.get(key);
  if (prev && now - prev.ts < 3000 && prev.count >= 2) {
    return;
  }
  const nextCount = prev && now - prev.ts < 3000 ? prev.count + 1 : 1;
  proxyAuthAttempts.set(key, { ts: now, count: nextCount });
  event.preventDefault();
  callback(activeProxyAuth.username || '', activeProxyAuth.password || '');
});

function resolveSourcesFilePath(userDataDir) {
  if (!app.isPackaged) {
    return path.resolve(__dirname, '../..', 'sources.txt');
  }
  const exeDirCandidate = path.join(path.dirname(app.getPath('exe')), 'sources.txt');
  try {
    fs.accessSync(path.dirname(exeDirCandidate), fs.constants.W_OK);
    return exeDirCandidate;
  } catch {
    return path.join(userDataDir, 'sources.txt');
  }
}

function startWatchingSourcesFile() {
  if (sourcesWatcher || !sourceFileStore) return;
  let debounceTimer = null;
  try {
    sourcesWatcher = fs.watch(sourceFileStore.filePath, () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (sourceFileStore) {
          sendToUI('sources:updated', sourceFileStore.listSources());
        }
      }, 250);
    });
  } catch {
    // Ignore watch failures on restricted filesystems
  }
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  presetStore = new PresetStore(userDataDir);
  sourceFileStore = new SourceFileStore(resolveSourcesFilePath(userDataDir));
  sourceFileStore.ensureExists(presetStore.listSources());
  // Migrate any legacy JSON sources into sources.txt once if sources.txt has none yet
  if (sourceFileStore.listSources().length === 0) {
    for (const legacy of presetStore.listSources()) {
      try {
        sourceFileStore.saveSource(legacy);
      } catch {
        // Ignore invalid legacy entries
      }
    }
  }
  startWatchingSourcesFile();
  filterListStore = new FilterListStore(userDataDir);
  const settings = presetStore.getSettings();
  adBlocker = new AdBlocker({
    useBuiltin: settings.useBuiltinAdblock,
    useCommunity: settings.useCommunityLists !== false,
    autoBlockThirdParty: settings.autoBlockThirdParty !== false,
    thirdPartyBlockMode: settings.thirdPartyBlockMode === 'strict' ? 'strict' : 'balanced',
    communityDomains: filterListStore.getDomains(),
    customRulesText: settings.customRulesText,
  });

  embedServer = new LocalEmbedServer();
  await embedServer.start();

  setupStreamSession();
  await applyProxyToSession(session.fromPartition(STREAM_PARTITION), settings.proxy, false).catch(() => {});
  await syncApiServer(settings.api);
  await syncTvServer(settings.tvServer);
  registerIpc();

  if (IS_TV_SERVER) {
    const status = getTvServerStatusSnapshot();
    console.log(`WillStream TV Server (Electron mode) listening on http://${status.host}:${status.port}`);
    for (const u of status.lanUrls) {
      console.log(`  LAN URL: ${u}`);
    }
    if (!status.running) {
      console.error(`Failed to start TV API server: ${status.error}`);
    }
    startClutchMonitor();
    return;
  }

  createWindow();

  if (IS_SMOKE_TEST || IS_WILLBLOCK_TEST) {
    mainWindow.webContents.once('did-finish-load', async () => {
      if (IS_WILLBLOCK_TEST) {
        try {
          const samplePath = path.join(path.resolve(__dirname, '../..'), 'willblock/Willblock-main/test_scs.jpg');
          const img = nativeImage.createFromPath(samplePath);
          const pred = await willblockClassifier.classifyNativeImage(img);
          if (!pred || !pred.isAd || pred.adConfidence < 0.99) {
            throw new Error(`Unexpected test_scs prediction: ${JSON.stringify(pred)}`);
          }
          const testSlot = createStreamSlot('wb-test');
          streamSlots.push(testSlot);
          focusedSlotId = testSlot.id;
          testSlot.active = true;
          testSlot.league = 'nba';
          testSlot.willblockEligible = true;
          ensureSlotOverlayView(testSlot);
          await testSlot.view.webContents.loadURL('data:text/html,<body style="margin:0;background:rgb(0,255,0)"></body>');
          testSlot.adBlocked = true;
          updateStreamBounds();
          await new Promise((r) => setTimeout(r, 250));
          const cap = await testSlot.view.webContents.capturePage();
          const bmp = cap.resize({ width: 16, height: 16 }).toBitmap();
          const b = bmp[0];
          const g = bmp[1];
          const r = bmp[2];
          if (g < 200 || r > 20 || b > 20) {
            throw new Error(`Expected green capture beneath overlayView, got BGR(${b},${g},${r})`);
          }

          // Also verify game overlay initializes WillblockRetroConsole with zero errors + bottom-right PiP bounds
          await new Promise((resolve) => {
            if (!testSlot.overlayView.webContents.isLoading()) return resolve();
            testSlot.overlayView.webContents.once('did-finish-load', resolve);
          });
          testSlot.overlayView.webContents.send('willblock:overlay-state', {
            active: true,
            pipActive: false,
            mode: 'game',
            muted: true,
            label: 'TEST @ NBA',
            adConfidence: 0.99,
          });
          await new Promise((r) => setTimeout(r, 150));
          const gameCheck = await testSlot.overlayView.webContents.executeJavaScript(`(() => {
            const stage = document.getElementById('retro-stage');
            const canvas = document.getElementById('retro-canvas');
            const score = document.getElementById('retro-score')?.textContent || '';
            const rect = canvas.getBoundingClientRect();
            const ctx = canvas.getContext('2d');
            const px = ctx.getImageData(160, 120, 1, 1).data;
            return { hidden: stage.classList.contains('hidden'), w: rect.width, h: rect.height, score, px: Array.from(px) };
          })()`);
          if (gameCheck.hidden || gameCheck.w < 50 || gameCheck.h < 50 || gameCheck.px[3] === 0) {
            throw new Error(`Game overlay render check failed: ${JSON.stringify(gameCheck)}`);
          }

          // Verify chat overlay renders in top-left corner and receives messages
          const chatView = ensureChatOverlayView();
          await new Promise((resolve) => {
            if (!chatView.webContents.isLoading()) return resolve();
            chatView.webContents.once('did-finish-load', resolve);
          });
          appendChatMessagesToSlot(testSlot, [{ author: 'HoopsFan', text: 'What a shot!' }]);
          sendChatOverlayData(testSlot);
          await new Promise((r) => setTimeout(r, 120));
          const chatRendered = await chatView.webContents.executeJavaScript(`document.getElementById('chat-messages')?.innerText || ''`);
          if (!chatRendered.includes('What a shot!')) {
            throw new Error(`Chat overlay render failed: ${chatRendered}`);
          }

          // Verify floating top iOS-style notifications render cleanly with keyboard highlight
          const notifView = ensureNotificationView();
          await new Promise((resolve) => {
            if (!notifView.webContents.isLoading()) return resolve();
            notifView.webContents.once('did-finish-load', resolve);
          });
          currentClutchAlert = {
            league: 'nba',
            phase: 'ot',
            game: {
              gameId: '0022500999',
              statusLabel: 'OT 1:15',
              awayTeam: { tricode: 'BOS', score: 118 },
              homeTeam: { tricode: 'NYK', score: 117 },
            },
          };
          updateStreamBounds();
          await new Promise((r) => setTimeout(r, 120));
          const notifCheck = await notifView.webContents.executeJavaScript(`(() => {
            const card = document.querySelector('.ios-notif');
            const hi = document.querySelector('.ios-btn.is-highlighted');
            return { text: card?.innerText || '', highlighted: hi?.textContent || '' };
          })()`);
          if (!notifCheck.text.includes('BOS 118 @ NYK 117') || !notifCheck.highlighted) {
            throw new Error(`Floating notification render failed: ${JSON.stringify(notifCheck)}`);
          }
          currentClutchAlert = null;

          await stopAllStreams();

          // Verify GitHub update iOS notification displays on home page when updates exist
          currentGitUpdateAlert = {
            hasUpdate: true,
            behindCount: 2,
            branch: 'main',
            latestMessage: 'Fix buffering fallback',
            remoteSha: 'abc123',
          };
          updateStreamBounds();
          await new Promise((r) => setTimeout(r, 120));
          const homeUpdateCheck = await notifView.webContents.executeJavaScript(`(() => {
            const card = document.querySelector('.ios-notif.is-update');
            const hi = document.querySelector('.ios-btn.is-highlighted');
            return { text: card?.innerText || '', highlighted: hi?.textContent || '' };
          })()`);
          if (!homeUpdateCheck.text.includes('Update Available') || !homeUpdateCheck.highlighted.includes('Update Now')) {
            throw new Error(`Home update notification render failed: ${JSON.stringify(homeUpdateCheck)}`);
          }
          currentGitUpdateAlert = null;
          updateStreamBounds();
          console.log(`WILLBLOCK_TEST_OK adConfidence=${pred.adConfidence.toFixed(6)} capturedBGR=${b},${g},${r} retroCanvas=${Math.round(gameCheck.w)}x${Math.round(gameCheck.h)} chatOK=true`);
        } catch (err) {
          console.error(err);
          app.exit(1);
          return;
        }
      }
      console.log(`SMOKE_TEST_OK port=${embedServer.port}`);
      app.quit();
    });
  } else {
    startClutchMonitor();
    mainWindow.webContents.once('did-finish-load', () => {
      checkForGitUpdatesOnHome();
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (IS_TV_SERVER) {
    // Headless TV server mode has no persistent mainWindow; keep alive when temporary probe/scraper windows close.
    return;
  }
  stopBufferMonitor();
  stopWillblockMonitor();
  stopChatMonitor();
  stopClutchMonitor();
  if (sourcesWatcher) {
    sourcesWatcher.close();
    sourcesWatcher = null;
  }
  if (embedServer) {
    embedServer.stop();
  }
  if (apiServer) {
    apiServer.stop();
  }
  if (tvServerInstance) {
    tvServerInstance.stop();
    tvServerInstance = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (!IS_TV_SERVER) return;
  stopClutchMonitor();
  if (sourcesWatcher) {
    sourcesWatcher.close();
    sourcesWatcher = null;
  }
  if (embedServer) embedServer.stop();
  if (apiServer) apiServer.stop();
  if (tvServerInstance) {
    tvServerInstance.stop();
    tvServerInstance = null;
  }
});
