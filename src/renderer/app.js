'use strict';

(() => {
  const api = window.willstream;

  const chromeEl = document.getElementById('chrome');
  const playerChromeEl = document.getElementById('player-chrome');
  const welcomeEl = document.getElementById('welcome-view');
  const settingsScreenEl = document.getElementById('settings-screen');
  const loadingScreenEl = document.getElementById('loading-screen');
  const loadingSpinnerWrap = document.getElementById('loading-spinner-wrap');
  const loadingIconImg = document.getElementById('loading-icon-img');
  const loadingMessageEl = document.getElementById('loading-message');
  const btnLoadingBack = document.getElementById('btn-loading-back');
  const errorBanner = document.getElementById('error-banner');
  const errorText = document.getElementById('error-text');

  const updateBannerEl = document.getElementById('update-banner');
  const updateBannerTitleEl = document.getElementById('update-banner-title');
  const updateBannerSubEl = document.getElementById('update-banner-sub');
  const updateBannerProgressEl = document.getElementById('update-banner-progress');
  const updateBannerProgressFillEl = document.getElementById('update-banner-progress-fill');
  const btnUpdateInstall = document.getElementById('btn-update-install');
  const btnUpdateDismiss = document.getElementById('btn-update-dismiss');
  const updateCurrentVersionEl = document.getElementById('update-current-version');
  const updateStatusTextEl = document.getElementById('update-status-text');
  const btnCheckUpdates = document.getElementById('btn-check-updates');
  const btnInstallUpdate = document.getElementById('btn-install-update');

  const statusDot = document.getElementById('status-dot');
  const streamTitleEl = document.getElementById('stream-title');
  const bitratePillEl = document.getElementById('bitrate-pill');
  const blockedBadge = document.getElementById('blocked-badge');
  const willblockNavPill = document.getElementById('willblock-nav-pill');
  const trainingNavPill = document.getElementById('training-nav-pill');
  const chatNavPill = document.getElementById('chat-nav-pill');
  const themeNavPill = document.getElementById('theme-nav-pill');
  const themeGridEl = document.getElementById('theme-grid');
  const customThemeFormTitleEl = document.getElementById('custom-theme-form-title');
  const customThemeNameEl = document.getElementById('custom-theme-name');
  const btnSaveCustomTheme = document.getElementById('btn-save-custom-theme');
  const btnCancelCustomTheme = document.getElementById('btn-cancel-custom-theme');
  const btnResetCustomTheme = document.getElementById('btn-reset-custom-theme');
  const customThemeHintEl = document.getElementById('custom-theme-hint');
  const themeColorInputs = {
    bg: document.getElementById('theme-color-bg'),
    surface: document.getElementById('theme-color-surface'),
    surface2: document.getElementById('theme-color-surface2'),
    border: document.getElementById('theme-color-border'),
    text: document.getElementById('theme-color-text'),
    muted: document.getElementById('theme-color-muted'),
    accent: document.getElementById('theme-color-accent'),
  };
  const themeHexLabels = {
    bg: document.getElementById('theme-hex-bg'),
    surface: document.getElementById('theme-hex-surface'),
    surface2: document.getElementById('theme-hex-surface2'),
    border: document.getElementById('theme-hex-border'),
    text: document.getElementById('theme-hex-text'),
    muted: document.getElementById('theme-hex-muted'),
    accent: document.getElementById('theme-hex-accent'),
  };
  const vpnNavPill = document.getElementById('vpn-nav-pill');
  const serverNavPill = document.getElementById('server-nav-pill');
  const apiNavPill = document.getElementById('api-nav-pill');
  const logCountEl = document.getElementById('log-count');
  const blockedLogEl = document.getElementById('blocked-log');

  const advReferer = document.getElementById('adv-referer');
  const advOrigin = document.getElementById('adv-origin');
  const chkAlwaysOnTop = document.getElementById('chk-always-on-top');
  const chkBorderless = document.getElementById('chk-borderless');
  const chkMuted = document.getElementById('chk-muted');
  const chkMenuMusic = document.getElementById('chk-menu-music');
  const btnMenuMusic = document.getElementById('btn-menu-music');
  const chkChatOverlay = document.getElementById('chk-chat-overlay');
  const rngChatOpacity = document.getElementById('rng-chat-opacity');
  const chatOpacityValueEl = document.getElementById('chat-opacity-value');
  const chkAutoOrigin = document.getElementById('chk-auto-origin');
  const chkSubresourceHeaders = document.getElementById('chk-subresource-headers');
  const chkWrapIframe = document.getElementById('chk-wrap-iframe');
  const chkStripFrame = document.getElementById('chk-strip-frame');
  const chkStreamAdblock = document.getElementById('chk-stream-adblock');
  const chkAutoPlayClick = document.getElementById('chk-autoplay-click');
  const chkAutoExtract = document.getElementById('chk-auto-extract');
  const chkBufferingPrompt = document.getElementById('chk-buffering-prompt');
  const chkDisableLoadingSpinnerPictures = document.getElementById('chk-disable-loading-spinner-pictures');

  const chkBuiltinAdblock = document.getElementById('chk-builtin-adblock');
  const chkCommunityLists = document.getElementById('chk-community-lists');
  const chkCosmeticShield = document.getElementById('chk-cosmetic-shield');
  const chkBlockPopups = document.getElementById('chk-block-popups');
  const chkBlockRedirects = document.getElementById('chk-block-redirects');
  const chkAutoBlockThirdParty = document.getElementById('chk-auto-block-third-party');
  const selThirdPartyMode = document.getElementById('sel-third-party-mode');
  const chkWillblockEnabled = document.getElementById('chk-willblock-enabled');
  const chkWillblockMusic = document.getElementById('chk-willblock-music');
  const chkWillblockPipTransition = document.getElementById('chk-willblock-pip-transition');
  const selWillblockMode = document.getElementById('sel-willblock-mode');
  const selWillblockThreshold = document.getElementById('sel-willblock-threshold');
  const willblockStatusTextEl = document.getElementById('willblock-status-text');
  const willblockVideosHintEl = document.getElementById('willblock-videos-hint');
  const chkTrainingEnabled = document.getElementById('chk-training-enabled');
  const btnHotkeyMistake = document.getElementById('btn-hotkey-mistake');
  const btnResetTrainingHotkeys = document.getElementById('btn-reset-training-hotkeys');
  const trainingHotkeyHintEl = document.getElementById('training-hotkey-hint');
  const kbdTrainingMistakeEl = document.getElementById('kbd-training-mistake');
  const willblockTrainingStatsEl = document.getElementById('willblock-training-stats');
  const willblockSportsGrid = document.getElementById('willblock-sports-grid');
  const willblockModelNoteEl = document.getElementById('willblock-model-note');
  const selTrainingSport = document.getElementById('sel-training-sport');
  const btnOpenTrainingDir = document.getElementById('btn-open-training-dir');
  const btnRetrainModel = document.getElementById('btn-retrain-model');
  const btnRollbackModel = document.getElementById('btn-rollback-model');
  const willblockRetrainStatusEl = document.getElementById('willblock-retrain-status');
  const willblockModelRegistryStatusEl = document.getElementById('willblock-model-registry-status');
  const btnSyncLists = document.getElementById('btn-sync-lists');
  const filterListStatusEl = document.getElementById('filter-list-status');
  const customRulesEl = document.getElementById('custom-rules');
  const rulesSavedHint = document.getElementById('rules-saved-hint');
  const domainsCountEl = document.getElementById('domains-count');
  const loadedDomainsLogEl = document.getElementById('loaded-domains-log');

  const chkProxyEnabled = document.getElementById('chk-proxy-enabled');
  const chkProxyWebRtc = document.getElementById('chk-proxy-webrtc');
  const chkProxyBypassLocal = document.getElementById('chk-proxy-bypass-local');
  const proxyUrlEl = document.getElementById('proxy-url');
  const proxyUserEl = document.getElementById('proxy-user');
  const proxyPassEl = document.getElementById('proxy-pass');
  const btnSaveProxy = document.getElementById('btn-save-proxy');
  const btnCheckIp = document.getElementById('btn-check-ip');
  const vpnStatusText = document.getElementById('vpn-status-text');
  const vpnChips = Array.from(document.querySelectorAll('.vpn-chip'));

  const presetNameEl = document.getElementById('preset-name');
  const presetCountEl = document.getElementById('preset-count');
  const drawerPresetList = document.getElementById('drawer-preset-list');

  const finderStatusEl = document.getElementById('finder-status');
  const finderDiagnosticPanel = document.getElementById('finder-diagnostic-panel');
  const finderDiagnosticOutput = document.getElementById('finder-diagnostic-output');
  const btnCopyFinderDiagnostics = document.getElementById('btn-copy-finder-diagnostics');
  const sourceNameEl = document.getElementById('source-name');
  const sourceUrlEl = document.getElementById('source-url');
  const btnAddSource = document.getElementById('btn-add-source');
  const btnOpenSources = document.getElementById('btn-open-sources');
  const btnReloadSources = document.getElementById('btn-reload-sources');
  const sourceCountEl = document.getElementById('source-count');
  const sourceListEl = document.getElementById('source-list');
  const chkTvServerEnabled = document.getElementById('chk-tv-server-enabled');
  const tvServerHostEl = document.getElementById('tv-server-host');
  const tvServerPortEl = document.getElementById('tv-server-port');
  const tvServerTokenEl = document.getElementById('tv-server-token');
  const chkTvWillblock = document.getElementById('chk-tv-willblock');
  const chkTvClutch = document.getElementById('chk-tv-clutch');
  const btnSaveTvServer = document.getElementById('btn-save-tv-server');
  const btnRefreshTvServer = document.getElementById('btn-refresh-tv-server');
  const btnCopyTvUrl = document.getElementById('btn-copy-tv-url');
  const btnGenerateTvToken = document.getElementById('btn-generate-tv-token');
  const btnToggleTvToken = document.getElementById('btn-toggle-tv-token');
  const tvServerStatusTextEl = document.getElementById('tv-server-status-text');
  const tvServerSseCountEl = document.getElementById('tv-server-sse-count');
  const tvServerProxyCountEl = document.getElementById('tv-server-proxy-count');
  const tvServerUrlsWrapEl = document.getElementById('tv-server-urls-wrap');
  const tvServerUrlsListEl = document.getElementById('tv-server-urls-list');
  const tvServerCopyHintEl = document.getElementById('tv-server-copy-hint');
  const tvServerSaveHintEl = document.getElementById('tv-server-save-hint');

  const chkWebAppEnabled = document.getElementById('chk-web-app-enabled');
  const chkWebAppRequirePairing = document.getElementById('chk-web-app-require-pairing');
  const btnCreatePairingCode = document.getElementById('btn-create-pairing-code');
  const btnCancelPairingCode = document.getElementById('btn-cancel-pairing-code');
  const webAppPairingHintEl = document.getElementById('web-app-pairing-hint');
  const webAppPairingCodeWrapEl = document.getElementById('web-app-pairing-code-wrap');
  const webAppPairingCodeEl = document.getElementById('web-app-pairing-code');
  const webAppPairingExpiryEl = document.getElementById('web-app-pairing-expiry');
  const webAppPairedDevicesListEl = document.getElementById('web-app-paired-devices-list');
  const webAppHostEl = document.getElementById('web-app-host');
  const webAppPortEl = document.getElementById('web-app-port');
  const webAppTokenEl = document.getElementById('web-app-token');
  const btnSaveWebApp = document.getElementById('btn-save-web-app');
  const btnRefreshWebApp = document.getElementById('btn-refresh-web-app');
  const btnCopyWebAppUrl = document.getElementById('btn-copy-web-app-url');
  const btnGenerateWebAppToken = document.getElementById('btn-generate-web-app-token');
  const btnToggleWebAppToken = document.getElementById('btn-toggle-web-app-token');
  const webAppStatusTextEl = document.getElementById('web-app-status-text');
  const webAppUrlsWrapEl = document.getElementById('web-app-urls-wrap');
  const webAppUrlsListEl = document.getElementById('web-app-urls-list');
  const webAppCopyHintEl = document.getElementById('web-app-copy-hint');
  const webAppSaveHintEl = document.getElementById('web-app-save-hint');

  const apiEndpointLabelEl = document.getElementById('api-endpoint-label');
  const chkApiEnabled = document.getElementById('chk-api-enabled');
  const apiPortEl = document.getElementById('api-port');
  const apiTokenEl = document.getElementById('api-token');
  const btnSaveApi = document.getElementById('btn-save-api');
  const btnCopyApiSnippet = document.getElementById('btn-copy-api-snippet');
  const apiStatusHint = document.getElementById('api-status-hint');
  const apiAllowedOriginsEl = document.getElementById('api-allowed-origins');

  const streamStripEl = document.getElementById('stream-strip');
  const streamSlotsBarEl = document.getElementById('stream-slots-bar');
  const btnChatToggle = document.getElementById('btn-chat-toggle');
  const btnManualAd = document.getElementById('btn-manual-ad');
  const btnWrongReading = document.getElementById('btn-wrong-reading');
  const btnWillblockOverride = document.getElementById('btn-willblock-override');
  const btnLayoutToggle = document.getElementById('btn-layout-toggle');
  const btnAddStream = document.getElementById('btn-add-stream');
  const extractorPanel = document.getElementById('extractor-panel');
  const extractorSummary = document.getElementById('extractor-summary');
  const extractorList = document.getElementById('extractor-list');
  const btnCloseExtractor = document.getElementById('btn-close-extractor');
  const btnStop = document.getElementById('btn-stop');
  const btnMute = document.getElementById('btn-mute');
  const muteLabel = document.getElementById('mute-label');
  const btnReload = document.getElementById('btn-reload');
  const btnPin = document.getElementById('btn-pin');
  const btnBorderless = document.getElementById('btn-borderless');
  const btnSettings = document.getElementById('btn-settings');
  const btnCloseSettings = document.getElementById('btn-close-settings');
  const btnApplyStream = document.getElementById('btn-apply-stream');
  const btnDevtools = document.getElementById('btn-devtools');
  const btnCreatePreset = document.getElementById('btn-create-preset');
  const btnSaveRules = document.getElementById('btn-save-rules');
  const btnClearLog = document.getElementById('btn-clear-log');
  const btnDismissError = document.getElementById('btn-dismiss-error');
  const bufferingBanner = document.getElementById('buffering-banner');
  const bufferingText = document.getElementById('buffering-text');
  const btnSwitchStream = document.getElementById('btn-switch-stream');
  const btnKeepWatching = document.getElementById('btn-keep-watching');
  const clutchBanner = document.getElementById('clutch-banner');
  const clutchBadge = document.getElementById('clutch-badge');
  const clutchText = document.getElementById('clutch-text');
  const btnClutchAdd = document.getElementById('btn-clutch-add');
  const btnClutchSwitch = document.getElementById('btn-clutch-switch');
  const btnClutchDismiss = document.getElementById('btn-clutch-dismiss');

  const btnMin = document.getElementById('btn-min');
  const btnMax = document.getElementById('btn-max');
  const btnClose = document.getElementById('btn-close');

  const settingsNavBtns = Array.from(document.querySelectorAll('.settings-nav-btn'));
  const settingsSections = Array.from(document.querySelectorAll('.settings-section'));

  let settingsOpen = false;
  let recordingHotkeyTarget = null;
  let editingCustomThemeId = null;

  let state = {
    settings: {},
    presets: [],
    sources: [],
    stream: {},
    windowState: {},
    blockedCount: 0,
    blockedLog: [],
    loadedDomains: [],
    filterListStatus: null,
    apiStatus: { running: false, port: 17845, error: '' },
    tvServerStatus: { running: false, host: '0.0.0.0', port: 17846, lanUrls: [], sseClients: 0, activeProxySessions: 0, hasWillblock: false, error: '' },
    webAppStatus: { running: false, host: '0.0.0.0', port: 17847, urls: [], lanUrls: [], tailscaleUrls: [], localUrl: '', authRequired: false, error: '' },
    lastProbeResults: [],
    loadingIcons: [],
    updateState: null,
  };
  let refererAutoPopulated = false;
  let currentStreamInput = '';
  let lastLoadingIcon = '';
  let activeClutchAlert = null;
  let errorBannerTimer = null;
  let webAppPairingCountdownTimer = null;
  let activePairingCode = null;
  let pairedDevicesCache = [];
  const centeredIconCache = new Map();

  function createRandomLoopAudioController(volume = 0.8) {
    let audio = null;
    let active = false;
    return {
      sync(shouldPlay, srcUrl) {
        if (!shouldPlay || !srcUrl) {
          active = false;
          if (audio && !audio.paused) {
            audio.pause();
          }
          return;
        }
        if (!audio) {
          audio = new Audio(srcUrl);
          audio.loop = true;
          audio.volume = volume;
        } else if (audio.src !== srcUrl) {
          audio.src = srcUrl;
        }
        if (!active) {
          active = true;
          const seekAndPlay = () => {
            if (!active || !audio) return;
            const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
            if (dur > 15) {
              audio.currentTime = Math.random() * Math.max(1, dur - 10);
            }
            audio.play().catch(() => {});
          };
          if (audio.readyState >= 1) {
            seekAndPlay();
          } else {
            audio.addEventListener('loadedmetadata', seekAndPlay, { once: true });
            audio.play().catch(() => {});
          }
        }
      },
    };
  }

  const willblockMusicCtrl = createRandomLoopAudioController(0.8);
  const menuMusicCtrl = createRandomLoopAudioController(0.5);

  function syncWillblockMusic(shouldPlay) {
    willblockMusicCtrl.sync(Boolean(shouldPlay && !settingsOpen), state.willblock?.musicUrl || '');
  }

  function renderMenuMusicBtn() {
    if (!btnMenuMusic) return;
    const muted = state.settings?.menuMusicEnabled === false;
    const label = muted ? 'Unmute menu music' : 'Mute menu music';
    btnMenuMusic.title = label;
    btnMenuMusic.setAttribute('aria-label', label);
    btnMenuMusic.setAttribute('aria-pressed', String(muted));
    btnMenuMusic.classList.toggle('is-muted-music', muted);
  }

  function syncMenuMusic() {
    const s = state.stream || {};
    const inMenu = !s.active || Boolean(s.isPickerOpen);
    const loadingVisible = Boolean(loadingScreenEl && !loadingScreenEl.classList.contains('hidden'));
    const wantMenuMusic =
      inMenu &&
      !loadingVisible &&
      !s.playWillblockMusic &&
      !s.isMuted &&
      state.settings?.menuMusicEnabled !== false;
    menuMusicCtrl.sync(wantMenuMusic, state.menuMusicUrl || '');
    renderMenuMusicBtn();
  }

  function pickRandomLoadingIcon() {
    const icons = Array.isArray(state.loadingIcons) ? state.loadingIcons : [];
    if (icons.length === 0) return '';
    const pool = icons.length > 1 ? icons.filter((item) => item !== lastLoadingIcon) : icons;
    const chosen = pool[Math.floor(Math.random() * pool.length)] || icons[0];
    lastLoadingIcon = chosen;
    return chosen;
  }

  function getCenteredIconSrc(iconSrc) {
    if (!iconSrc) return Promise.resolve('');
    if (centeredIconCache.has(iconSrc)) {
      return Promise.resolve(centeredIconCache.get(iconSrc));
    }

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const natW = img.naturalWidth || 0;
          const natH = img.naturalHeight || 0;
          if (!natW || !natH) {
            resolve(iconSrc);
            return;
          }

          const probeSize = 128;
          const scale = Math.min(probeSize / natW, probeSize / natH, 1);
          const probeW = Math.max(1, Math.round(natW * scale));
          const probeH = Math.max(1, Math.round(natH * scale));

          const probeCanvas = document.createElement('canvas');
          probeCanvas.width = probeW;
          probeCanvas.height = probeH;
          const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
          pCtx.drawImage(img, 0, 0, probeW, probeH);

          const { data } = pCtx.getImageData(0, 0, probeW, probeH);
          let minX = probeW;
          let minY = probeH;
          let maxX = -1;
          let maxY = -1;

          for (let y = 0; y < probeH; y += 1) {
            for (let x = 0; x < probeW; x += 1) {
              if (data[(y * probeW + x) * 4 + 3] > 12) {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
              }
            }
          }

          if (maxX < minX || maxY < minY) {
            resolve(iconSrc);
            return;
          }

          const sx = Math.max(0, Math.floor((minX / probeW) * natW));
          const sy = Math.max(0, Math.floor((minY / probeH) * natH));
          const sw = Math.min(natW - sx, Math.ceil(((maxX - minX + 1) / probeW) * natW));
          const sh = Math.min(natH - sy, Math.ceil(((maxY - minY + 1) / probeH) * natH));

          const outSize = 296;
          const outCanvas = document.createElement('canvas');
          outCanvas.width = outSize;
          outCanvas.height = outSize;
          const oCtx = outCanvas.getContext('2d');
          const fitScale = Math.min(outSize / sw, outSize / sh);
          const dw = sw * fitScale;
          const dh = sh * fitScale;
          const dx = (outSize - dw) / 2;
          const dy = (outSize - dh) / 2;
          oCtx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);

          const centeredUrl = outCanvas.toDataURL('image/png');
          centeredIconCache.set(iconSrc, centeredUrl);
          resolve(centeredUrl);
        } catch {
          resolve(iconSrc);
        }
      };
      img.onerror = () => resolve(iconSrc);
      img.src = iconSrc;
    });
  }

  let loadingGeneration = 0;
  let cancelledLoadingGeneration = -1;

  function isCurrentLoading(gen) {
    return Boolean(
      loadingScreenEl &&
      gen === loadingGeneration &&
      cancelledLoadingGeneration !== gen &&
      !loadingScreenEl.classList.contains('hidden')
    );
  }

  function updateLoadingMessage(msg) {
    if (!loadingMessageEl || !msg) return;
    loadingMessageEl.textContent = msg;
  }

  function applySpinnerPicturePreference() {
    const disabled = Boolean(state.settings?.disableLoadingSpinnerPictures);
    document.documentElement.classList.toggle('spinner-pictures-disabled', disabled);
    if (loadingSpinnerWrap) loadingSpinnerWrap.classList.toggle('hidden', disabled);
  }

  async function showLoadingScreen(initialMessage) {
    loadingGeneration += 1;
    const gen = loadingGeneration;
    if (!loadingScreenEl) return gen;
    syncChromeHeight();
    updateLoadingMessage(initialMessage || 'Finding stream...');
    document.getElementById('scoreboard-toast')?.classList.add('hidden');
    loadingScreenEl.classList.remove('hidden');
    api.setStreamLoading?.(true)?.catch?.(() => {});
    syncMenuMusic();
    applySpinnerPicturePreference();
    if (state.settings?.disableLoadingSpinnerPictures) {
      if (loadingIconImg) {
        loadingIconImg.removeAttribute('src');
        loadingIconImg.classList.add('hidden');
      }
      return gen;
    }

    if (!Array.isArray(state.loadingIcons) || state.loadingIcons.length === 0) {
      try {
        state.loadingIcons = await api.listLoadingIcons();
      } catch {
        state.loadingIcons = [];
      }
    }
    if (!isCurrentLoading(gen)) return gen;
    const iconSrc = pickRandomLoadingIcon();

    if (loadingIconImg) {
      loadingIconImg.removeAttribute('src');
      loadingIconImg.classList.add('hidden');
      if (iconSrc) {
        const centeredSrc = await getCenteredIconSrc(iconSrc);
        if (isCurrentLoading(gen)) {
          loadingIconImg.src = centeredSrc;
          loadingIconImg.classList.remove('hidden');
        }
      }
    }
    return gen;
  }

  function hideLoadingScreen(gen) {
    if (gen !== undefined && gen !== loadingGeneration) return;
    loadingScreenEl?.classList.add('hidden');
    api.setStreamLoading?.(false)?.catch?.(() => {});
    syncMenuMusic();
  }

  function cancelLoadingScreen() {
    if (!loadingScreenEl || loadingScreenEl.classList.contains('hidden')) return;
    cancelledLoadingGeneration = loadingGeneration;
    hideLoadingScreen(loadingGeneration);
    try {
      api.cancelFinder?.();
    } catch {
      // Ignore cancellation errors
    }
    try {
      setFinderStatus('Search cancelled.');
    } catch {
      // Ignore if finder UI is unavailable
    }
  }

  btnLoadingBack?.addEventListener('click', cancelLoadingScreen);
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      if (!loadingScreenEl || loadingScreenEl.classList.contains('hidden')) return;
      event.preventDefault();
      event.stopPropagation();
      cancelLoadingScreen();
    },
    true
  );

  function showError(msg, durationMs = 0) {
    clearTimeout(errorBannerTimer);
    errorBannerTimer = null;
    if (!msg) {
      errorBanner.classList.add('hidden');
      errorText.textContent = '';
      syncChromeHeight();
      return;
    }
    errorText.textContent = msg;
    errorBanner.classList.remove('hidden');
    syncChromeHeight();
    if (durationMs > 0) {
      errorBannerTimer = setTimeout(() => {
        showError('');
      }, durationMs);
    }
  }

  function syncChromeHeight() {
    if (state.windowState.borderless && !settingsOpen) {
      document.documentElement.style.setProperty('--chrome-height', '0px');
      api.setChromeHeight(0);
      return;
    }
    const rect = chromeEl.getBoundingClientRect();
    const h = Math.ceil(rect.height);
    document.documentElement.style.setProperty('--chrome-height', `${h}px`);
    api.setChromeHeight(h);
  }

  const chromeObserver = new ResizeObserver(() => syncChromeHeight());
  chromeObserver.observe(chromeEl);

  let tvServerPollTimer = null;

  function stopTvServerPolling() {
    if (tvServerPollTimer) {
      clearInterval(tvServerPollTimer);
      tvServerPollTimer = null;
    }
  }

  function startTvServerPolling() {
    stopTvServerPolling();
    tvServerPollTimer = setInterval(async () => {
      if (settingsScreen.classList.contains('hidden')) {
        stopTvServerPolling();
        return;
      }
      const activeSection = document.querySelector('.settings-section.active');
      if (!activeSection || activeSection.id !== 'section-server') {
        stopTvServerPolling();
        return;
      }
      if (typeof api.getTvServerStatus === 'function') {
        state.tvServerStatus = await api.getTvServerStatus();
        renderTvServerStatus();
      }
    }, 3000);
  }

  function switchSettingsSection(sectionName) {
    for (const btn of settingsNavBtns) {
      btn.classList.toggle('active', btn.dataset.section === sectionName);
    }
    if (sectionName === 'server') {
      if (typeof api.getTvServerStatus === 'function') {
        api.getTvServerStatus().then((st) => {
          state.tvServerStatus = st;
          renderTvServerStatus();
        }).catch(() => {});
      }
      startTvServerPolling();
    } else {
      stopTvServerPolling();
    }
    for (const sec of settingsSections) {
      sec.classList.toggle('active', sec.id === `section-${sectionName}`);
    }
  }

  async function setSettingsScreenOpen(open, sectionName) {
    settingsOpen = Boolean(open);
    if (settingsOpen) {
      if (state.stream?.sideDrawerOpen) {
        state.stream = await api.setMultistreamDrawer({ open: false });
      }
      settingsScreenEl.classList.remove('hidden');
      playerChromeEl.classList.add('hidden');
      welcomeEl.classList.add('hidden');
      btnSettings.classList.add('active');
      btnSettings.textContent = 'Back';
      if (sectionName) {
        switchSettingsSection(sectionName);
      }
      await api.setSettingsOpen(true);
      syncWillblockMusic(false);
      const activeNav = settingsNavBtns.find((b) => b.classList.contains('active')) || settingsNavBtns[0];
      activeNav?.focus();
    } else {
      settingsScreenEl.classList.add('hidden');
      playerChromeEl.classList.remove('hidden');
      btnSettings.classList.remove('active');
      btnSettings.textContent = 'Settings';
      editingCustomThemeId = null;
      applyTheme(state.settings?.theme);
      renderStreamStatus();
      renderWindowState();
      syncChromeHeight();
      await api.setSettingsOpen(false);
      if (!state.stream?.active) {
        document.getElementById('btn-scoreboard-settings')?.focus();
      }
    }
  }

  function gatherStreamPayload() {
    return {
      input: (currentStreamInput || state.stream?.input || state.stream?.url || '').trim(),
      referer: (advReferer.value || '').trim(),
      origin: advOrigin.value.trim(),
      autoOriginFromReferer: chkAutoOrigin.checked,
      applyToSubresources: chkSubresourceHeaders.checked,
      wrapInIframe: chkWrapIframe.checked,
      stripFrameRestrictions: chkStripFrame.checked,
      adblockEnabled: chkStreamAdblock.checked,
      autoPlayClick: chkAutoPlayClick.checked,
    };
  }

  function applyConfigToInputs(cfg) {
    const input = cfg.input || '';
    const referer = cfg.referer || '';
    currentStreamInput = input.replace(/\s+/g, ' ');
    advReferer.value = referer;
    refererAutoPopulated = false;
    advOrigin.value = cfg.origin || '';
    chkAutoOrigin.checked = cfg.autoOriginFromReferer !== false;
    chkSubresourceHeaders.checked = Boolean(cfg.applyToSubresources);
    chkWrapIframe.checked = Boolean(cfg.wrapInIframe);
    chkStripFrame.checked = Boolean(cfg.stripFrameRestrictions);
    chkStreamAdblock.checked = cfg.adblockEnabled !== false;
    chkAutoPlayClick.checked = cfg.autoPlayClick !== false;
  }

  async function launchStream(payload) {
    showError('');
    const res = await api.loadStream(payload);
    if (!res.ok) {
      showError(res.error || 'Failed to load stream.');
      return res;
    }
    state.stream = res.stream;
    renderStreamStatus();
    return res;
  }

  function renderStreamSlots(s) {
    if (!streamStripEl || !streamSlotsBarEl) return;
    const slots = Array.isArray(s.slots) ? s.slots : [];
    const active = Boolean(s.active && slots.length > 0);
    streamStripEl.classList.toggle('hidden', !active);
    if (!active) {
      streamSlotsBarEl.innerHTML = '';
      syncChromeHeight();
      return;
    }

    streamSlotsBarEl.innerHTML = '';
    slots.forEach((slot, idx) => {
      const pill = document.createElement('div');
      const isSuppressed = Boolean(slot.willblockEligible && slot.adBlocked && !slot.willblockOverride);
      pill.className = `slot-pill${slot.isFocused ? ' is-focused' : ''}${slot.loading ? ' is-loading' : ''}${isSuppressed ? ' is-ad-blocked' : ''}`;

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'slot-focus-btn';
      focusBtn.title = 'Click to focus & solo audio on this stream';
      const baseTitle = `${idx + 1}. ${slot.label || slot.title || slot.hostname || 'Stream'}`;
      focusBtn.textContent = isSuppressed ? `${baseTitle} [AD]` : baseTitle;
      focusBtn.addEventListener('click', async () => {
        state.stream = await api.focusStreamSlot({ slotId: slot.id, soloAudio: true });
        renderStreamStatus();
      });

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = `slot-mini-btn${slot.isMuted ? ' is-muted' : ''}`;
      muteBtn.title = slot.isMuted ? 'Unmute this stream' : 'Mute this stream';
      muteBtn.textContent = slot.isMuted ? 'Muted' : 'Audio';
      muteBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        state.stream = await api.toggleSlotMute(slot.id);
        renderStreamStatus();
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'slot-mini-btn slot-close-btn';
      closeBtn.title = 'Close this stream';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          state.stream = await api.closeStreamSlot(slot.id);
          renderStreamStatus();
        } catch (err) {
          showError(`Could not close stream: ${err?.message || String(err)}`, 5000);
        }
      });

      pill.append(focusBtn, muteBtn, closeBtn);
      streamSlotsBarEl.appendChild(pill);
    });

    if (btnChatToggle) {
      const chatOn = Boolean(s.chatOverlayEnabled ?? (state.settings?.chatOverlayEnabled === true));
      const focusedSlot = slots.find((item) => item.isFocused) || slots[0];
      const msgCount = focusedSlot?.chatCount || 0;
      btnChatToggle.classList.toggle('active', chatOn);
      btnChatToggle.classList.toggle('is-override', chatOn);
      btnChatToggle.textContent = chatOn ? (msgCount > 0 ? `Chat: On (${msgCount})` : 'Chat: On') : 'Chat: Off';
    }
    if (btnManualAd) {
      const focusedSlot = slots.find((item) => item.isFocused) || slots[0];
      const manualOn = Boolean(focusedSlot?.manualAdActive);
      btnManualAd.disabled = !focusedSlot || Boolean(focusedSlot.loading);
      btnManualAd.classList.toggle('is-ad-alert', manualOn);
      btnManualAd.classList.toggle('active', manualOn);
      btnManualAd.textContent = manualOn ? 'Ad Break: On' : 'Ad Break: Off';
      btnManualAd.title = manualOn
        ? 'End Manual Ad Break and return stream to full screen (P / Esc)'
        : 'Manual Ad Break: mute stream & show it in bottom corner (P)';
    }
    const focusedForShot = slots.find((item) => item.isFocused) || slots[0];
    const trainingOn = state.settings?.trainingEnabled !== false;
    const mistakeKey = state.settings?.trainingMistakeHotkey || 'F6';
    const hasReading = Boolean(focusedForShot?.lastReadingLabel);
    const alreadyCorrected = Boolean(focusedForShot?.lastReadingCorrected);
    if (btnWrongReading) {
      btnWrongReading.classList.toggle('hidden', !trainingOn);
      btnWrongReading.disabled = !trainingOn || !focusedForShot || Boolean(focusedForShot.loading) || !hasReading || alreadyCorrected;
      if (!hasReading) {
        btnWrongReading.title = `Waiting for first Willblock scan (every 3s) (${mistakeKey})`;
      } else if (alreadyCorrected) {
        btnWrongReading.title = 'Correction logged for this reading — waiting for next 3s scan';
      } else {
        const gameName = focusedForShot.sportLabel || 'Game';
        const predName = focusedForShot.lastReadingLabel === 'ad' ? 'Ad' : gameName;
        const fixName = focusedForShot.lastReadingLabel === 'ad' ? gameName : 'Ad';
        const pct = Math.round((focusedForShot.lastReadingConfidence || 0) * 100);
        btnWrongReading.title = `Last scan: ${predName} (${pct}%) �?" Click if wrong to save as ${fixName} (${mistakeKey})`;
      }
    }
    if (btnWillblockOverride) {
      const focusedSlot = slots.find((item) => item.isFocused) || slots[0];
      const willblockOn = state.settings?.willblockEnabled !== false;
      const eligible = Boolean(willblockOn && focusedSlot && focusedSlot.willblockEligible);
      btnWillblockOverride.classList.toggle('hidden', !eligible);
      btnWillblockOverride.classList.remove('is-ad-alert', 'is-override', 'is-pip-ready');
      if (eligible) {
        if (focusedSlot.gamePiPActive) {
          btnWillblockOverride.textContent = 'Game Live �?� Back to Stream';
          btnWillblockOverride.classList.add('is-pip-ready');
          btnWillblockOverride.title = 'Return stream to full screen (Esc / G)';
        } else if (focusedSlot.willblockOverride) {
          btnWillblockOverride.textContent = 'Willblock: Override On';
          btnWillblockOverride.classList.add('is-override');
          btnWillblockOverride.title = 'Resume Willblock ad detection for this stream (Ctrl+B)';
        } else if (focusedSlot.adBlocked) {
          const pct = Math.round((focusedSlot.adConfidence || 0) * 100);
          btnWillblockOverride.textContent = `Ad Muted (${pct}%) �?� Override`;
          btnWillblockOverride.classList.add('is-ad-alert');
          btnWillblockOverride.title = 'Temporarily show blocked stream (Ctrl+B)';
          if (focusedSlot.adPipActive) {
            btnWillblockOverride.textContent = `Ad in Corner (${pct}%) - Override`;
            btnWillblockOverride.title = 'Blocked ad is playing in the corner PiP; temporarily show it full-screen (Ctrl+B)';
          }
        } else {
          const sportName = focusedSlot.sportLabel || 'Sports';
          btnWillblockOverride.textContent = `Willblock: ${sportName} On`;
          btnWillblockOverride.title = 'Toggle manual commercial override for this stream (Ctrl+B)';
        }
      }
    }
    if (btnLayoutToggle) {
      btnLayoutToggle.classList.toggle('hidden', slots.length < 2);
      btnLayoutToggle.textContent = s.layoutMode === 'focus' ? 'Layout: Focus' : 'Layout: Grid';
    }
    if (btnAddStream) {
      btnAddStream.disabled = slots.length >= 4;
      btnAddStream.classList.toggle('active', Boolean(s.sideDrawerOpen));
      btnAddStream.textContent = slots.length >= 4 ? 'Multistream (4/4)' : 'Multistream';
    }
    const drawerEl = document.getElementById('multistream-drawer');
    if (drawerEl) {
      drawerEl.classList.toggle('hidden', !active || !s.sideDrawerOpen || settingsOpen);
    }
    syncChromeHeight();
  }

  function renderClutchAlert() {
    if (!clutchBanner) return;
    const alert = activeClutchAlert;
    const slots = Array.isArray(state.stream?.slots) ? state.stream.slots : [];
    const watchingAny = Boolean(state.stream?.active && slots.length > 0);
    const showingPicker = Boolean(state.stream?.active && state.stream?.isPickerOpen);
    if (!alert || !alert.game || (watchingAny && !showingPicker)) {
      clutchBanner.classList.add('hidden');
      syncChromeHeight();
      return;
    }

    const g = alert.game;
    const leagueLabel = (alert.league || 'nba').toUpperCase();
    const isOt = alert.phase === 'ot';
    if (clutchBadge) {
      clutchBadge.textContent = isOt ? `${leagueLabel} OT CLUTCH` : `${leagueLabel} CLUTCH`;
    }
    if (clutchText) {
      const matchup = `${g.awayTeam.tricode} ${g.awayTeam.score} @ ${g.homeTeam.tricode} ${g.homeTeam.score}`;
      const timeText = g.statusLabel || (g.quarter && g.clock ? `${g.quarter} • ${g.clock}` : 'Live');
      clutchText.textContent = `${matchup} • ${timeText}`;
    }

    if (btnClutchAdd) {
      btnClutchAdd.classList.toggle('hidden', !watchingAny);
      btnClutchAdd.disabled = slots.length >= 4;
      btnClutchAdd.textContent = slots.length >= 4 ? 'Multistream Full (4/4)' : 'Add to Multistream';
    }
    if (btnClutchSwitch) {
      btnClutchSwitch.textContent = watchingAny ? 'Switch Stream' : 'Watch Game';
    }

    clutchBanner.classList.remove('hidden');
    syncChromeHeight();
  }

  function renderStreamStatus() {
    const s = state.stream || {};
    const slots = Array.isArray(s.slots) ? s.slots : [];
    const showingPicker = Boolean(s.active && s.isPickerOpen);
    statusDot.classList.remove('live', 'loading');
    if (s.active) {
      statusDot.classList.add(s.loading ? 'loading' : 'live');
      statusDot.title = s.loading ? 'Loading...' : 'Live';
      const focusedName = s.label || s.hostname || s.title || s.url || 'Stream';
      streamTitleEl.textContent =
        slots.length > 1
          ? `${slots.length} Streams Active — Focus: ${focusedName}`
          : focusedName;
      const pillParts = [];
      if (s.bitrateBps > 0 && s.bitrateLabel) pillParts.push(s.bitrateLabel);
      if (s.videoWidth && s.videoHeight) pillParts.push(`${s.videoWidth}x${s.videoHeight}`);
      if (pillParts.length > 0) {
        bitratePillEl.textContent = pillParts.join(' • ');
        bitratePillEl.classList.remove('hidden');
      } else {
        bitratePillEl.classList.add('hidden');
        bitratePillEl.textContent = '';
      }
      welcomeEl.classList.toggle('hidden', !showingPicker || settingsOpen);
      btnStop.classList.remove('hidden');
      btnStop.textContent = slots.length > 1 ? 'Stop All' : 'Stop';
      btnMute.disabled = false;
      btnReload.disabled = false;
      muteLabel.textContent = s.isMuted ? 'Muted' : 'Audio';
      btnMute.classList.toggle('active', Boolean(s.isMuted));
      chkMuted.checked = Boolean(s.isMuted);
      chkMuted.disabled = false;
    } else {
      statusDot.title = 'Idle';
      streamTitleEl.textContent = 'No stream loaded';
      bitratePillEl.classList.add('hidden');
      bitratePillEl.textContent = '';
      welcomeEl.classList.toggle('hidden', settingsOpen);
      btnStop.classList.add('hidden');
      btnMute.disabled = true;
      btnReload.disabled = true;
      muteLabel.textContent = 'Audio';
      btnMute.classList.remove('active');
      chkMuted.checked = Boolean(s.isMuted);
      chkMuted.disabled = true;
    }

    renderStreamSlots(s);
    renderClutchAlert();
    renderWillblockStatus();
    syncWillblockMusic(Boolean(s.playWillblockMusic));
    syncMenuMusic();

    if (s.error) {
      showError(s.error);
    }
  }

  function renderWindowState() {
    const ws = state.windowState || {};
    btnPin.classList.toggle('active', Boolean(ws.alwaysOnTop));
    btnBorderless.classList.toggle('active', Boolean(ws.borderless));
    chkAlwaysOnTop.checked = Boolean(ws.alwaysOnTop);
    chkBorderless.checked = Boolean(ws.borderless);
    chromeEl.classList.toggle('hidden', Boolean(ws.borderless) && !settingsOpen);
    syncChromeHeight();
  }

  function renderBlockedLog() {
    const count = state.blockedCount || 0;
    const log = state.blockedLog || [];
    blockedBadge.textContent = String(count);
    logCountEl.textContent = String(log.length);

    if (log.length === 0) {
      blockedLogEl.innerHTML = '<div class="empty-muted">No blocked requests yet.</div>';
      return;
    }

    blockedLogEl.innerHTML = '';
    for (const entry of log) {
      const row = document.createElement('div');
      row.className = 'log-entry';

      const info = document.createElement('div');
      info.className = 'log-entry-info';

      const tag = document.createElement('span');
      tag.className = 'log-tag';
      tag.textContent = entry.resourceType || 'req';

      const urlSpan = document.createElement('span');
      urlSpan.textContent = entry.url;
      urlSpan.title = `${entry.reason}\n${entry.url}`;

      info.appendChild(tag);
      info.appendChild(urlSpan);
      row.appendChild(info);

      let domain = '';
      try {
        domain = new URL(entry.url).hostname;
      } catch {
        domain = '';
      }

      if (domain) {
        const allowBtn = document.createElement('button');
        allowBtn.className = 'link-btn';
        allowBtn.textContent = 'Allow';
        allowBtn.title = `Allow ${domain}`;
        allowBtn.addEventListener('click', async () => {
          const updated = await api.allowBlockedDomain(domain);
          state.settings = updated;
          customRulesEl.value = updated.customRulesText || '';
          rulesSavedHint.textContent = `Allowed ${domain}`;
        });
        row.appendChild(allowBtn);
      }

      blockedLogEl.appendChild(row);
    }
  }

  function renderLoadedDomains() {
    const domains = state.loadedDomains || [];
    domainsCountEl.textContent = String(domains.length);

    if (domains.length === 0) {
      loadedDomainsLogEl.innerHTML = '<div class="empty-muted">No 3rd-party domains loaded yet.</div>';
      return;
    }

    loadedDomainsLogEl.innerHTML = '';
    for (const item of domains) {
      const row = document.createElement('div');
      row.className = 'log-entry';

      const info = document.createElement('div');
      info.className = 'log-entry-info';

      const tag = document.createElement('span');
      tag.className = 'log-tag';
      tag.textContent = (item.types || []).slice(0, 2).join(',') || 'req';

      const domainSpan = document.createElement('span');
      domainSpan.textContent = `${item.domain} (${item.count})`;
      domainSpan.title = `${item.domain}\nTypes: ${(item.types || []).join(', ')}`;

      info.appendChild(tag);
      info.appendChild(domainSpan);
      if (item.category?.label) {
        const catBadge = document.createElement('span');
        catBadge.className = `domain-badge is-${item.category.status || 'unknown'}`;
        catBadge.textContent = item.category.label;
        info.appendChild(catBadge);
      }
      row.appendChild(info);

      const blockBtn = document.createElement('button');
      blockBtn.className = 'link-btn block-domain-btn';
      blockBtn.textContent = 'Block';
      blockBtn.title = `Block ${item.domain}`;
      blockBtn.addEventListener('click', async () => {
        const updated = await api.blockDomain(item.domain);
        state.settings = updated;
        customRulesEl.value = updated.customRulesText || '';
        rulesSavedHint.textContent = `Blocked ${item.domain}`;
      });
      row.appendChild(blockBtn);
      loadedDomainsLogEl.appendChild(row);
    }
  }

  function renderFilterListStatus() {
    const st = state.filterListStatus;
    if (!st || !st.domainCount) {
      filterListStatusEl.textContent = 'Not synced yet — click Update Community Lists to download (~48k ad domains)';
      return;
    }
    const when = st.updatedAt ? new Date(st.updatedAt).toLocaleDateString() : '';
    filterListStatusEl.textContent = `${st.domainCount.toLocaleString()} domains cached${when ? ` (updated ${when})` : ''}`;
  }

  function renderPresets() {
    const presets = state.presets || [];
    presetCountEl.textContent = String(presets.length);

    // Drawer preset list
    drawerPresetList.innerHTML = '';
    if (presets.length === 0) {
      drawerPresetList.innerHTML = '<div class="empty-muted">No saved presets yet.</div>';
    } else {
      for (const preset of presets) {
        const item = document.createElement('div');
        item.className = 'preset-item';

        const meta = document.createElement('div');
        meta.className = 'preset-meta';
        const nameEl = document.createElement('div');
        nameEl.className = 'preset-name';
        nameEl.textContent = preset.name;
        const subEl = document.createElement('div');
        subEl.className = 'preset-sub';
        subEl.textContent = preset.referer
          ? `${preset.input}  •  Referer: ${preset.referer}`
          : preset.input;
        meta.appendChild(nameEl);
        meta.appendChild(subEl);

        const actions = document.createElement('div');
        actions.className = 'preset-actions';

        const playBtn = document.createElement('button');
        playBtn.className = 'primary-btn';
        playBtn.textContent = 'Watch';
        playBtn.addEventListener('click', () => {
          applyConfigToInputs(preset);
          launchStream(preset);
          setSettingsScreenOpen(false);
        });

        const loadBtn = document.createElement('button');
        loadBtn.className = 'secondary-btn';
        loadBtn.textContent = 'Edit';
        loadBtn.addEventListener('click', () => {
          applyConfigToInputs(preset);
          presetNameEl.value = preset.name;
          switchSettingsSection('headers');
        });

        const delBtn = document.createElement('button');
        delBtn.className = 'danger-btn';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          const res = await api.deletePreset(preset.id);
          state.presets = res.presets;
          renderPresets();
        });

        actions.appendChild(playBtn);
        actions.appendChild(loadBtn);
        actions.appendChild(delBtn);
        item.appendChild(meta);
        item.appendChild(actions);
        drawerPresetList.appendChild(item);
      }
    }
  }

  function renderWillblockSportsGrid(s) {
    if (!willblockSportsGrid) return;
    const sports = Array.isArray(state.willblock?.sports) ? state.willblock.sports : [];
    const selected = s.willblockSports || {};
    willblockSportsGrid.innerHTML = '';
    for (const sport of sports) {
      const label = document.createElement('label');
      label.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.willblockSport = sport.id;
      input.checked = selected[sport.id] !== false;
      input.addEventListener('change', saveAdblockSettings);
      const span = document.createElement('span');
      span.textContent = sport.label;
      label.append(input, span);
      willblockSportsGrid.appendChild(label);
    }
    if (willblockModelNoteEl) {
      const models = state.willblock?.sportModels || {};
      const specific = sports.filter((sport) => models[sport.id]?.specific).map((sport) => sport.label);
      const shared = sports.filter((sport) => !models[sport.id]?.specific).map((sport) => sport.label);
      const parts = [];
      if (specific.length) parts.push(`Sport-specific model: ${specific.join(', ')}.`);
      if (shared.length) parts.push(`Shared fallback model: ${shared.join(', ')}. Log mistakes per sport and retrain to build dedicated models.`);
      willblockModelNoteEl.textContent = parts.join(' ');
    }
  }

  function renderTrainingSportSelect(s) {
    if (!selTrainingSport) return;
    const sports = Array.isArray(state.willblock?.sports) ? state.willblock.sports : [];
    const currentOptions = Array.from(selTrainingSport.options).map((opt) => opt.value).join(',');
    const nextOptions = sports.map((sport) => sport.id).join(',');
    if (currentOptions !== nextOptions) {
      selTrainingSport.innerHTML = '';
      for (const sport of sports) {
        const option = document.createElement('option');
        option.value = sport.id;
        option.textContent = `${sport.label}${state.willblock?.sportModels?.[sport.id]?.specific ? ' (dedicated model)' : ' (shared model)'}`;
        selTrainingSport.appendChild(option);
      }
    }
    const desired = s.trainingSport || 'basketball';
    if (Array.from(selTrainingSport.options).some((opt) => opt.value === desired)) {
      selTrainingSport.value = desired;
    }
  }

  function renderSettings() {
    const s = state.settings || {};
    chkBuiltinAdblock.checked = s.useBuiltinAdblock !== false;
    chkCommunityLists.checked = s.useCommunityLists !== false;
    chkCosmeticShield.checked = s.cosmeticShield !== false;
    chkBlockPopups.checked = s.blockPopups !== false;
    chkBlockRedirects.checked = s.blockTopRedirects !== false;
    if (chkAutoBlockThirdParty) chkAutoBlockThirdParty.checked = s.autoBlockThirdParty !== false;
    if (selThirdPartyMode) {
      selThirdPartyMode.value = s.thirdPartyBlockMode === 'strict' ? 'strict' : 'balanced';
      selThirdPartyMode.disabled = s.autoBlockThirdParty === false;
    }
    if (chkWillblockEnabled) chkWillblockEnabled.checked = s.willblockEnabled !== false;
    if (selWillblockMode) {
      selWillblockMode.value = s.willblockMode === 'video' || s.willblockMode === 'game' ? s.willblockMode : 'overlay';
    }
    if (chkWillblockMusic) {
      chkWillblockMusic.checked = s.willblockMusicEnabled !== false;
      chkWillblockMusic.disabled = (selWillblockMode?.value || 'overlay') !== 'overlay';
    }
    if (chkWillblockPipTransition) {
      chkWillblockPipTransition.checked = s.willblockPipTransition !== false;
    }
    if (selWillblockThreshold) {
      const threshVal = typeof s.willblockConfidenceThreshold === 'number' ? String(s.willblockConfidenceThreshold) : '0.6';
      selWillblockThreshold.value = threshVal;
    }
    renderWillblockSportsGrid(s);
    renderTrainingSportSelect(s);
    if (chkMenuMusic) {
      chkMenuMusic.checked = s.menuMusicEnabled !== false;
    }
    renderMenuMusicBtn();
    const trainingOn = s.trainingEnabled !== false;
    const mistakeKey = s.trainingMistakeHotkey || 'F6';
    if (chkTrainingEnabled) {
      chkTrainingEnabled.checked = trainingOn;
    }
    if (trainingNavPill) {
      trainingNavPill.textContent = trainingOn ? 'On' : 'Off';
      trainingNavPill.classList.toggle('vpn-active', trainingOn);
    }
    if (btnHotkeyMistake) {
      const recMistake = recordingHotkeyTarget === 'mistake';
      btnHotkeyMistake.classList.toggle('is-recording', recMistake);
      btnHotkeyMistake.textContent = recMistake ? 'Press key...' : mistakeKey;
    }
    if (kbdTrainingMistakeEl) kbdTrainingMistakeEl.textContent = mistakeKey;
    if (trainingHotkeyHintEl && !recordingHotkeyTarget) {
      trainingHotkeyHintEl.textContent = 'Click the hotkey button, then press your desired key or shortcut.';
    }
    if (chkChatOverlay) {
      chkChatOverlay.checked = Boolean(s.chatOverlayEnabled);
    }
    const rawOpacity = Number(s.chatOverlayOpacity);
    const clampedOpacity = Number.isFinite(rawOpacity)
      ? Math.min(1, Math.max(0.1, rawOpacity > 1 && rawOpacity <= 100 ? rawOpacity / 100 : rawOpacity))
      : 0.7;
    const chatOpacityPct = Math.round(clampedOpacity * 100);
    if (rngChatOpacity) {
      rngChatOpacity.value = String(chatOpacityPct);
    }
    if (chatOpacityValueEl) {
      chatOpacityValueEl.textContent = `${chatOpacityPct}%`;
    }
    if (chatNavPill) {
      chatNavPill.textContent = `${chatOpacityPct}%`;
      chatNavPill.classList.toggle('vpn-active', Boolean(s.chatOverlayEnabled));
    }
    if (willblockVideosHintEl) {
      const vc = state.willblock?.videoCount || 0;
      willblockVideosHintEl.textContent = vc > 0
        ? `${vc} video file(s) ready in videos/`
        : 'Video mode: place .mp4, .webm, or .mov files inside the videos/ folder.';
    }
    applyTheme(s.theme);
    renderWillblockStatus();
    customRulesEl.value = s.customRulesText || '';
    const autoPlayOn = s.autoPlayClick !== false;
    chkAutoPlayClick.checked = autoPlayOn;
    const autoExtractOn = s.autoExtractIframe !== false;
    chkAutoExtract.checked = autoExtractOn;
    chkBufferingPrompt.checked = s.bufferingFallbackPrompt !== false;
    if (chkDisableLoadingSpinnerPictures) {
      chkDisableLoadingSpinnerPictures.checked = s.disableLoadingSpinnerPictures === true;
    }
    applySpinnerPicturePreference();

    const p = s.proxy || {};
    const proxyOn = Boolean(p.enabled);
    chkProxyEnabled.checked = proxyOn;
    chkProxyWebRtc.checked = p.blockWebRtcLeaks !== false;
    chkProxyBypassLocal.checked = p.bypassLocal !== false;
    proxyUrlEl.value = p.url || 'socks5://127.0.0.1:1080';
    proxyUserEl.value = p.username || '';
    proxyPassEl.value = p.password || '';
    vpnNavPill.textContent = proxyOn ? 'On' : 'Off';
    vpnNavPill.classList.toggle('vpn-active', proxyOn);

    const apiCfg = s.api || {};
    chkApiEnabled.checked = apiCfg.enabled !== false;
    apiPortEl.value = String(apiCfg.port || 17845);
    apiTokenEl.value = apiCfg.token || '';
    if (apiAllowedOriginsEl) apiAllowedOriginsEl.value = apiCfg.allowedOrigins || '';
    const rt = state.apiStatus || {};
    if (rt.running && rt.port) {
      apiEndpointLabelEl.textContent = `http://127.0.0.1:${rt.port}`;
      apiNavPill.textContent = `:${rt.port}`;
    } else if (rt.error) {
      apiEndpointLabelEl.textContent = `Error: ${rt.error}`;
      apiNavPill.textContent = 'Err';
    } else {
      apiEndpointLabelEl.textContent = 'Disabled';
      apiNavPill.textContent = 'Off';
    }

    const tvCfg = s.tvServer || {};
    if (chkTvServerEnabled) chkTvServerEnabled.checked = Boolean(tvCfg.enabled);
    if (tvServerHostEl) tvServerHostEl.value = tvCfg.host === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0';
    if (tvServerPortEl) tvServerPortEl.value = String(tvCfg.port || 17846);
    if (tvServerTokenEl) tvServerTokenEl.value = tvCfg.token || '';
    if (chkTvWillblock) chkTvWillblock.checked = tvCfg.allowWillblockClassify !== false;
    if (chkTvClutch) chkTvClutch.checked = tvCfg.autoBroadcastClutch !== false;
    const waCfg = s.webApp || {};
    if (chkWebAppEnabled) chkWebAppEnabled.checked = Boolean(waCfg.enabled);
    if (chkWebAppRequirePairing) chkWebAppRequirePairing.checked = waCfg.requirePairing !== false;
    if (webAppHostEl) webAppHostEl.value = waCfg.host === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0';
    if (webAppPortEl) webAppPortEl.value = String(waCfg.port || 17847);
    if (webAppTokenEl) webAppTokenEl.value = waCfg.token || '';
    renderTvServerStatus();
    renderWebAppStatus();
  }

  function renderServerNavPill() {
    if (!serverNavPill) return;
    const tv = state.tvServerStatus || {};
    const web = state.webAppStatus || {};
    if (tv.running && web.running) {
      serverNavPill.textContent = 'TV+Web';
      serverNavPill.classList.add('vpn-active');
    } else if (tv.running) {
      serverNavPill.textContent = `:${tv.port}`;
      serverNavPill.classList.add('vpn-active');
    } else if (web.running) {
      serverNavPill.textContent = `:${web.port}`;
      serverNavPill.classList.add('vpn-active');
    } else if (tv.error || web.error) {
      serverNavPill.textContent = 'Err';
      serverNavPill.classList.remove('vpn-active');
    } else {
      serverNavPill.textContent = 'Off';
      serverNavPill.classList.remove('vpn-active');
    }
  }

  function renderTvServerStatus() {
    const tv = state.tvServerStatus || {};
    renderServerNavPill();
    if (tvServerSseCountEl) tvServerSseCountEl.textContent = String(tv.sseClients || 0);
    if (tvServerProxyCountEl) tvServerProxyCountEl.textContent = String(tv.activeProxySessions || 0);
    if (tvServerStatusTextEl) {
      if (tv.running) {
        const wb = tv.hasWillblock ? 'Willblock AI Ready' : 'Willblock N/A';
        const auth = tv.authRequired ? 'Token Auth ON' : 'Open LAN';
        tvServerStatusTextEl.textContent = `Running on http://${tv.host}:${tv.port}  •  ${wb}  •  ${auth}`;
      } else if (tv.error) {
        tvServerStatusTextEl.textContent = `Error: ${tv.error}`;
      } else {
        tvServerStatusTextEl.textContent = 'Stopped (disabled by default)';
      }
    }
    if (tvServerUrlsWrapEl && tvServerUrlsListEl) {
      const urls = Array.isArray(tv.lanUrls) ? tv.lanUrls : [];
      tvServerUrlsListEl.innerHTML = '';
      if (tv.running && urls.length > 0) {
        tvServerUrlsWrapEl.classList.remove('hidden');
        for (const u of urls) {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;gap:8px;';
          const code = document.createElement('code');
          code.textContent = u;
          code.style.cssText = 'flex:1;padding:6px 10px;border-radius:6px;background:var(--surface-2);';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'secondary-btn';
          copyBtn.textContent = 'Copy';
          copyBtn.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(u);
              if (tvServerCopyHintEl) tvServerCopyHintEl.textContent = `Copied ${u}`;
            } catch {
              if (tvServerCopyHintEl) tvServerCopyHintEl.textContent = u;
            }
          });
          row.appendChild(code);
          row.appendChild(copyBtn);
          tvServerUrlsListEl.appendChild(row);
        }
      } else {
        tvServerUrlsWrapEl.classList.add('hidden');
      }
    }
  }

  function renderWebAppStatus() {
    const web = state.webAppStatus || {};
    if (webAppStatusTextEl) {
      if (web.running) {
        const tokenOn = web.tokenRequired ?? Boolean(web.authRequired && !web.pairingRequired);
        const pairingOn = Boolean(web.pairingRequired);
        const auth = tokenOn && pairingOn
          ? 'Pairing + Token Required'
          : pairingOn
            ? 'Device Pairing Required'
            : tokenOn
              ? 'Token Auth ON'
              : 'Open Access';
        const bindText = web.loopbackOnly
          ? 'Localhost only — switch Bind Address to LAN / Tailscale for network access'
          : `Listening on ${web.host}:${web.port}`;
        webAppStatusTextEl.textContent = `${bindText}  •  ${auth}`;
      } else if (web.error) {
        webAppStatusTextEl.textContent = `Error: ${web.error}`;
      } else {
        webAppStatusTextEl.textContent = 'Stopped (disabled by default)';
      }
    }
    if (webAppUrlsWrapEl && webAppUrlsListEl) {
      const urls = Array.isArray(web.urls) ? web.urls : [];
      webAppUrlsListEl.innerHTML = '';
      if (web.running && urls.length > 0) {
        webAppUrlsWrapEl.classList.remove('hidden');
        for (const entry of urls) {
          const url = typeof entry === 'string' ? entry : entry.url;
          if (!url) continue;
          const label = typeof entry === 'string' ? 'URL' : (entry.label || entry.kind || 'URL');
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;gap:8px;';
          const badge = document.createElement('span');
          badge.className = 'domain-badge';
          badge.textContent = label;
          badge.style.cssText = 'min-width:92px;text-align:center;';
          const code = document.createElement('code');
          code.textContent = url;
          code.style.cssText = 'flex:1;padding:6px 10px;border-radius:6px;background:var(--surface-2);overflow-wrap:anywhere;';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'secondary-btn';
          copyBtn.textContent = 'Copy';
          copyBtn.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(url);
              if (webAppCopyHintEl) webAppCopyHintEl.textContent = `Copied ${url}`;
            } catch {
              if (webAppCopyHintEl) webAppCopyHintEl.textContent = url;
            }
          });
          row.appendChild(badge);
          row.appendChild(code);
          row.appendChild(copyBtn);
          webAppUrlsListEl.appendChild(row);
        }
      } else {
        webAppUrlsWrapEl.classList.add('hidden');
      }
    }
    renderServerNavPill();
  }

  function renderPairedDevices() {
    if (!webAppPairedDevicesListEl) return;
    webAppPairedDevicesListEl.innerHTML = '';
    const devices = Array.isArray(pairedDevicesCache) ? pairedDevicesCache : [];
    if (devices.length === 0) {
      webAppPairedDevicesListEl.innerHTML = '<div class="empty-muted">No paired browsers yet.</div>';
      return;
    }
    for (const device of devices) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;';
      const info = document.createElement('div');
      info.style.cssText = 'flex:1;min-width:0;';
      const name = document.createElement('div');
      name.style.cssText = 'font-weight:700;font-size:12px;';
      name.textContent = device.name || 'Paired browser';
      const meta = document.createElement('div');
      meta.className = 'hint';
      meta.style.margin = '0';
      const created = device.createdAt ? new Date(device.createdAt).toLocaleString() : '';
      const seen = device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : '';
      meta.textContent = [created ? `Paired ${created}` : '', seen ? `Last seen ${seen}` : ''].filter(Boolean).join(' • ');
      info.appendChild(name);
      info.appendChild(meta);
      const revokeBtn = document.createElement('button');
      revokeBtn.type = 'button';
      revokeBtn.className = 'danger-btn';
      revokeBtn.textContent = 'Revoke';
      revokeBtn.addEventListener('click', async () => {
        const res = await api.revokePairedDevice(device.id);
        if (res?.ok) {
          pairedDevicesCache = Array.isArray(res.devices) ? res.devices : [];
          if (res.webAppStatus) state.webAppStatus = res.webAppStatus;
          renderPairedDevices();
          renderWebAppStatus();
          if (webAppPairingHintEl) webAppPairingHintEl.textContent = `Revoked ${device.name || 'device'}`;
        }
      });
      row.appendChild(info);
      row.appendChild(revokeBtn);
      webAppPairedDevicesListEl.appendChild(row);
    }
  }

  async function refreshPairedDevices() {
    if (typeof api.listPairedDevices !== 'function') return;
    try {
      const res = await api.listPairedDevices();
      if (res?.ok) {
        pairedDevicesCache = Array.isArray(res.devices) ? res.devices : [];
        if (res.webAppStatus) state.webAppStatus = res.webAppStatus;
        renderPairedDevices();
        renderWebAppStatus();
      }
    } catch {
      // Ignore transient device-list errors.
    }
  }

  function renderWebAppPairingCode() {
    if (!webAppPairingCodeWrapEl || !webAppPairingCodeEl) return;
    clearTimeout(webAppPairingCountdownTimer);
    webAppPairingCountdownTimer = null;
    if (!activePairingCode || activePairingCode.expiresAt <= Date.now()) {
      activePairingCode = null;
      webAppPairingCodeWrapEl.classList.add('hidden');
      btnCancelPairingCode?.classList.add('hidden');
      if (webAppPairingExpiryEl) webAppPairingExpiryEl.textContent = '';
      return;
    }
    const remainingMs = activePairingCode.expiresAt - Date.now();
    const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = String(totalSec % 60).padStart(2, '0');
    webAppPairingCodeEl.textContent = activePairingCode.code;
    if (webAppPairingExpiryEl) webAppPairingExpiryEl.textContent = `Expires in ${mins}:${secs}`;
    webAppPairingCodeWrapEl.classList.remove('hidden');
    btnCancelPairingCode?.classList.remove('hidden');
    webAppPairingCountdownTimer = setTimeout(renderWebAppPairingCode, 1000);
  }

  function renderWillblockStatus() {
    const modelReady = Boolean(state.willblock?.modelReady);
    const enabled = state.settings?.willblockEnabled !== false;
    const slots = Array.isArray(state.stream?.slots) ? state.stream.slots : [];
    const nbaSlots = slots.filter((s) => s.active && s.willblockEligible);
    const anyBlocked = nbaSlots.some((s) => s.adBlocked && !s.willblockOverride);

    if (willblockNavPill) {
      if (!modelReady) {
        willblockNavPill.textContent = 'N/A';
        willblockNavPill.classList.remove('vpn-active');
      } else if (!enabled) {
        willblockNavPill.textContent = 'Off';
        willblockNavPill.classList.remove('vpn-active');
      } else {
        willblockNavPill.textContent = anyBlocked ? 'Ad' : 'On';
        willblockNavPill.classList.add('vpn-active');
      }
    }

    const selectedTrainingSport = selTrainingSport?.value || state.settings?.trainingSport || 'basketball';
    if (willblockTrainingStatsEl) {
      const ts = state.willblock?.trainingStatsBySport?.[selectedTrainingSport] || state.willblock?.trainingStats || {};
      const gc = ts.gameCount || 0;
      const ac = ts.adCount || 0;
      const dirPart = ts.dir ? ` • ${ts.dir}` : '';
      willblockTrainingStatsEl.textContent = `${selectedTrainingSport}: ${gc} game • ${ac} ad${dirPart}`;
    }
    if (willblockModelRegistryStatusEl) {
      const registry = state.willblock?.modelRegistry || {};
      const backupCount = Array.isArray(registry.backups?.[selectedTrainingSport])
        ? registry.backups[selectedTrainingSport].length
        : 0;
      const modelEntry = registry.models?.[selectedTrainingSport] || null;
      const metrics = modelEntry?.metrics || {};
      const parts = [];
      if (modelEntry?.updatedAt) parts.push(`Model version ${new Date(modelEntry.updatedAt).toLocaleString()}`);
      if (metrics.valAcc != null) parts.push(`val acc ${Math.round(Number(metrics.valAcc) * 100)}%`);
      else if (metrics.trainAcc != null) parts.push(`acc ${Math.round(Number(metrics.trainAcc) * 100)}%`);
      const grouped = modelEntry?.videoGroupedEval;
      if (grouped?.accuracy != null) {
        parts.push(`video-grouped ${Math.round(Number(grouped.accuracy) * 100)}% (ECE ${grouped.ece ?? 'n/a'})`);
      }
      if (metrics.samplesUsed != null) parts.push(`${metrics.samplesUsed} samples`);
      parts.push(backupCount > 0 ? `${backupCount} rollback backup(s) available` : 'No rollback backups yet');
      const telemetry = state.willblock?.telemetry?.sports?.[selectedTrainingSport];
      if (telemetry?.wrongReads) parts.push(`${telemetry.wrongReads} logged wrong read(s)`);
      willblockModelRegistryStatusEl.textContent = parts.join(' • ');
    }

    if (!willblockStatusTextEl) return;
    if (!modelReady) {
      willblockStatusTextEl.textContent = 'No Willblock ONNX model found (expected nba_vs_ad.onnx or a sport model)';
      return;
    }
    if (!enabled) {
      willblockStatusTextEl.textContent = 'Disabled';
      return;
    }
    if (nbaSlots.length === 0) {
      willblockStatusTextEl.textContent = 'Model ready (basketball, soccer/football and more sports)';
      return;
    }
    const summary = nbaSlots
      .map((s) => {
        const name = s.sportLabel ? `${s.label} [${s.sportLabel}]` : s.label;
        if (s.willblockOverride) return `${name}: Override`;
        if (s.adBlocked) return `${name}: Ad (${Math.round((s.adConfidence || 0) * 100)}%)`;
        const gamePct = s.adConfidence > 0 ? `${Math.round((1 - s.adConfidence) * 100)}% game` : 'Watching';
        return `${name}: ${gamePct}`;
      })
      .join(' �?� ');
    willblockStatusTextEl.textContent = summary;
  }

  const DEFAULT_CUSTOM_COLORS = {
    bg: '#0e1116',
    surface: '#161b22',
    surface2: '#1f2630',
    border: '#2d3643',
    text: '#e6edf3',
    muted: '#8b949e',
    accent: '#3b82f6',
  };

  function darkenHex(hex, amount = 0.14) {
    const clean = String(hex || '').replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(clean)) return '#2563eb';
    const r = Math.max(0, Math.round(Number.parseInt(clean.slice(0, 2), 16) * (1 - amount)));
    const g = Math.max(0, Math.round(Number.parseInt(clean.slice(2, 4), 16) * (1 - amount)));
    const b = Math.max(0, Math.round(Number.parseInt(clean.slice(4, 6), 16) * (1 - amount)));
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }

  function applyCssThemeColors(colors) {
    const rootStyle = document.documentElement.style;
    if (!colors) {
      rootStyle.removeProperty('--bg');
      rootStyle.removeProperty('--surface');
      rootStyle.removeProperty('--surface-2');
      rootStyle.removeProperty('--border');
      rootStyle.removeProperty('--text');
      rootStyle.removeProperty('--muted');
      rootStyle.removeProperty('--accent');
      rootStyle.removeProperty('--accent-hover');
      return;
    }
    rootStyle.setProperty('--bg', colors.bg);
    rootStyle.setProperty('--surface', colors.surface);
    rootStyle.setProperty('--surface-2', colors.surface2);
    rootStyle.setProperty('--border', colors.border);
    rootStyle.setProperty('--text', colors.text);
    rootStyle.setProperty('--muted', colors.muted);
    rootStyle.setProperty('--accent', colors.accent);
    rootStyle.setProperty('--accent-hover', darkenHex(colors.accent, 0.14));
  }

  function syncThemeBuilderInputs(colors, name = '', editId = null) {
    const palette = { ...DEFAULT_CUSTOM_COLORS, ...(colors || {}) };
    for (const [key, input] of Object.entries(themeColorInputs)) {
      if (input) input.value = palette[key];
      if (themeHexLabels[key]) themeHexLabels[key].textContent = palette[key];
    }
    if (customThemeNameEl) customThemeNameEl.value = name;
    editingCustomThemeId = editId;
    if (customThemeFormTitleEl) {
      customThemeFormTitleEl.textContent = editId ? 'Edit Custom Theme' : 'Create Custom Theme';
    }
    if (btnSaveCustomTheme) {
      btnSaveCustomTheme.textContent = editId ? 'Update & Apply Theme' : 'Save & Apply Theme';
    }
    if (btnCancelCustomTheme) {
      btnCancelCustomTheme.classList.toggle('hidden', !editId);
    }
  }

  function readThemeBuilderColors() {
    const colors = {};
    for (const [key, defVal] of Object.entries(DEFAULT_CUSTOM_COLORS)) {
      const val = themeColorInputs[key]?.value;
      colors[key] = /^#[0-9a-f]{6}$/i.test(String(val || '')) ? String(val).toLowerCase() : defVal;
    }
    return colors;
  }

  function renderCustomThemes(activeId) {
    if (!themeGridEl) return;
    for (const el of Array.from(themeGridEl.querySelectorAll('.theme-card.is-custom-card'))) {
      el.remove();
    }
    const list = Array.isArray(state.settings?.customThemes) ? state.settings.customThemes : [];
    for (const custom of list) {
      const card = document.createElement('div');
      card.className = 'theme-card is-custom-card';
      card.dataset.themeChoice = custom.id;
      card.setAttribute('role', 'radio');
      card.setAttribute('tabindex', '0');
      const isActive = custom.id === activeId;
      card.classList.toggle('is-active', isActive);
      card.setAttribute('aria-checked', String(isActive));

      const swatches = document.createElement('div');
      swatches.className = 'theme-swatches';
      for (const hex of [custom.colors.bg, custom.colors.surface, custom.colors.surface2, custom.colors.accent, custom.colors.text]) {
        const sw = document.createElement('span');
        sw.className = 'theme-swatch';
        sw.style.background = hex;
        swatches.appendChild(sw);
      }

      const title = document.createElement('div');
      title.className = 'theme-card-title';
      title.textContent = custom.name;

      const desc = document.createElement('div');
      desc.className = 'theme-card-desc';
      desc.textContent = 'Custom color palette';

      const actions = document.createElement('div');
      actions.className = 'theme-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'theme-mini-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        syncThemeBuilderInputs(custom.colors, custom.name, custom.id);
        document.documentElement.dataset.theme = 'custom';
        applyCssThemeColors(custom.colors);
        customThemeNameEl?.focus();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'theme-mini-btn danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const existing = Array.isArray(state.settings?.customThemes) ? state.settings.customThemes : [];
        const nextList = existing.filter((t) => t.id !== custom.id);
        const nextTheme = state.settings?.theme === custom.id ? 'default' : state.settings?.theme;
        if (editingCustomThemeId === custom.id) {
          syncThemeBuilderInputs(DEFAULT_CUSTOM_COLORS, '', null);
        }
        state.settings = await api.updateSettings({
          customThemes: nextList,
          theme: nextTheme,
        });
        renderSettings();
      });

      actions.append(editBtn, delBtn);
      card.append(swatches, title, desc, actions);

      const activateCustom = async () => {
        applyTheme(custom.id);
        state.settings = await api.updateSettings({ theme: custom.id });
        renderSettings();
      };
      card.addEventListener('click', activateCustom);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateCustom();
        }
      });

      themeGridEl.appendChild(card);
    }
  }

  function applyTheme(themeId) {
    const customList = Array.isArray(state.settings?.customThemes) ? state.settings.customThemes : [];
    const customMatch = customList.find((t) => t.id === themeId);
    const normalized = customMatch ? customMatch.id : themeId === 'christmas' ? 'christmas' : 'default';

    if (customMatch) {
      document.documentElement.dataset.theme = 'custom';
      applyCssThemeColors(customMatch.colors);
      if (themeNavPill) {
        themeNavPill.textContent = customMatch.name.slice(0, 10);
      }
    } else {
      document.documentElement.dataset.theme = normalized;
      applyCssThemeColors(null);
      if (themeNavPill) {
        themeNavPill.textContent = normalized === 'christmas' ? 'Xmas' : 'Dark';
      }
    }

    renderCustomThemes(normalized);

    const allCards = themeGridEl ? Array.from(themeGridEl.querySelectorAll('.theme-card')) : [];
    for (const card of allCards) {
      const active = card.dataset.themeChoice === normalized;
      card.classList.toggle('is-active', active);
      card.setAttribute('aria-checked', String(active));
    }
  }

  function renderSources() {
    const sources = state.sources || [];
    const autoCheckbox = document.getElementById('automatic-sources');
    if (autoCheckbox && state.automaticSources !== undefined) autoCheckbox.checked = state.automaticSources;
    sourceCountEl.textContent = String(sources.length);
    sourceListEl.innerHTML = '';

    if (sources.length === 0) {
      sourceListEl.innerHTML =
        '<div class="empty-muted">No source websites saved yet. Add a site above to scrape for keyword links.</div>';
      return;
    }

    for (const src of sources) {
      const item = document.createElement('div');
      item.className = 'preset-item';

      const left = document.createElement('div');
      left.className = 'source-check-wrap';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = src.enabled !== false;
      chk.title = 'Include this site when searching';
      chk.addEventListener('change', async () => {
        const res = await api.toggleSource(src.id, chk.checked);
        state.sources = res.sources;
      });

      const meta = document.createElement('div');
      meta.className = 'preset-meta';
      const nameEl = document.createElement('div');
      nameEl.className = 'preset-name';
      nameEl.textContent = src.name + (src.automatic ? ' (FMHY)' : '');
      const subEl = document.createElement('div');
      subEl.className = 'preset-sub';
      subEl.textContent = src.url;
      meta.appendChild(nameEl);
      meta.appendChild(subEl);

      left.appendChild(chk);
      left.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'preset-actions';

      const delBtn = document.createElement('button');
      delBtn.className = 'danger-btn';
      delBtn.textContent = src.automatic ? 'Disable' : 'Remove';
      delBtn.addEventListener('click', async () => {
        const res = await api.deleteSource(src.id);
        state.sources = res.sources;
        renderSources();
      });

      actions.appendChild(delBtn);
      item.appendChild(left);
      item.appendChild(actions);
      sourceListEl.appendChild(item);
    }
  }

  document.getElementById('automatic-sources')?.addEventListener('change', async event => {
    const result = await api.setAutomaticSources(event.target.checked);
    state.automaticSources = result.enabled;
    state.sources = result.sources;
    renderSources();
    setFinderStatus(result.error || 'Source preferences saved.', Boolean(result.error));
  });

  advReferer.addEventListener('input', () => {
    refererAutoPopulated = false;
  });

  function applyExtractedCandidate(candidate, suggestedReferer) {
    const manualReferer = refererAutoPopulated ? '' : (advReferer.value || '').trim();
    const referer = manualReferer || suggestedReferer || '';
    currentStreamInput = candidate.url;
    if (referer) {
      advReferer.value = referer;
      refererAutoPopulated = !manualReferer;
    }
    extractorPanel.classList.add('hidden');
    syncChromeHeight();
  }

  function renderExtractorCandidates(candidates, suggestedReferer, sourceUrl) {
    extractorSummary.textContent = `Found ${candidates.length} iframe(s) on ${sourceUrl || 'page'}`;
    extractorList.innerHTML = '';

    for (const candidate of candidates) {
      const row = document.createElement('div');
      row.className = 'extractor-item';

      const meta = document.createElement('div');
      meta.className = 'extractor-meta';

      const title = document.createElement('div');
      title.className = 'extractor-title';
      const displayTitle = candidate.shortTitle || candidate.hostname || candidate.title;
      title.textContent = displayTitle;
      if (candidate.bitrateLabel || (candidate.width && candidate.height)) {
        const resText = candidate.width && candidate.height ? `${candidate.width}x${candidate.height}` : '';
        const badge = document.createElement('span');
        badge.className = 'bitrate-badge';
        badge.textContent = [candidate.bitrateLabel || '', resText].filter(Boolean).join(' • ');
        title.appendChild(badge);
      }

      const url = document.createElement('div');
      url.className = 'extractor-url';
      url.textContent = candidate.url;
      url.title = candidate.url;

      meta.appendChild(title);
      meta.appendChild(url);

      const actions = document.createElement('div');
      actions.className = 'extractor-actions';

      const watchBtn = document.createElement('button');
      watchBtn.className = 'primary-btn';
      watchBtn.textContent = 'Watch';
      watchBtn.addEventListener('click', () => {
        applyExtractedCandidate(candidate, suggestedReferer);
        launchStream({
          ...gatherStreamPayload(),
          label: displayTitle,
          sourcePageUrl: sourceUrl || '',
        });
      });

      const fillBtn = document.createElement('button');
      fillBtn.className = 'secondary-btn';
      fillBtn.textContent = 'Fill';
      fillBtn.addEventListener('click', () => {
        applyExtractedCandidate(candidate, suggestedReferer);
      });

      actions.appendChild(watchBtn);
      actions.appendChild(fillBtn);
      row.appendChild(meta);
      row.appendChild(actions);
      extractorList.appendChild(row);
    }

    extractorPanel.classList.remove('hidden');
    syncChromeHeight();
  }

  function splitMultipleInputs(rawInput) {
    const trimmed = (rawInput || '').trim();
    if (!trimmed) return [];

    const iframeBlocks = trimmed.match(/<iframe\b[^>]*>[\s\S]*?<\/iframe>|<iframe\b[^>]*\/?>/gi);
    if (iframeBlocks && iframeBlocks.length > 1) {
      return Array.from(new Set(iframeBlocks.map((s) => s.trim()).filter(Boolean)));
    }
    if (iframeBlocks && iframeBlocks.length === 1 && trimmed.startsWith('<')) {
      return [trimmed];
    }

    const tokens = trimmed
      .split(/[\r\n,;]+|\s+(?=(?:https?:\/\/|\/\/))/i)
      .map((t) => t.trim())
      .filter(Boolean);

    if (tokens.length === 1 && !tokens[0].includes('<') && /\s+/.test(tokens[0])) {
      const spaceParts = tokens[0].split(/\s+/).filter(Boolean);
      if (spaceParts.length > 1 && spaceParts.every((p) => /\.[a-z]{2,}/i.test(p))) {
        return Array.from(new Set(spaceParts));
      }
    }

    return Array.from(new Set(tokens));
  }

  function renderProbeResults(results, bestItem) {
    state.lastProbeResults = Array.isArray(results) ? results : [];
    const bestRes = bestItem && bestItem.width && bestItem.height ? ` (${bestItem.width}x${bestItem.height})` : '';
    const bestLabel =
      bestItem && bestItem.bitrateBps > 0
        ? `${bestItem.bitrateLabel}${bestRes}`
        : bestItem && bestItem.ok
          ? `best available${bestRes}`
          : 'no stream found';
    extractorSummary.textContent = `Probed ${results.length} links — selected ${bestLabel}`;
    extractorList.innerHTML = '';

    for (const item of results) {
      const row = document.createElement('div');
      row.className = 'extractor-item';

      const meta = document.createElement('div');
      meta.className = 'extractor-meta';

      const title = document.createElement('div');
      title.className = 'extractor-title';
      const displayName = item.shortTitle || item.title || item.rawInput;
      title.textContent = displayName;

      const resText = item.width && item.height ? `${item.width}x${item.height}` : '';
      const estTag = item.estimated ? ' (est.)' : '';
      const bitrateText = item.ok
        ? item.bitrateBps > 0
          ? `${item.bitrateLabel}${estTag}`
          : item.qualityChecked ? 'Bitrate unavailable' : 'Checking quality…'
        : item.error || 'Failed';

      const bitrateBadge = document.createElement('span');
      bitrateBadge.className = item.ok ? 'bitrate-badge' : 'fail-badge';
      bitrateBadge.textContent = [bitrateText, resText, item.ok && item.stability != null ? 'Stability ' + item.stability + '/100' : ''].filter(Boolean).join(' • ');
      title.appendChild(bitrateBadge);

      if (bestItem && item.embedUrl === bestItem.embedUrl && item.ok) {
        const badge = document.createElement('span');
        badge.className = 'best-badge';
        badge.textContent = 'Recommended / Active';
        title.appendChild(badge);
      }

      const url = document.createElement('div');
      url.className = 'extractor-url';
      url.textContent = item.embedUrl || item.rawInput;
      url.title = item.embedUrl || item.rawInput;

      meta.appendChild(title);
      meta.appendChild(url);

      const actions = document.createElement('div');
      actions.className = 'extractor-actions';

      const watchBtn = document.createElement('button');
      watchBtn.className = 'primary-btn';
      watchBtn.textContent = 'Watch';
      if (!item.ok) {
        watchBtn.disabled = true;
        watchBtn.title = item.error || 'Stream is not playable.';
      }
      watchBtn.addEventListener('click', () => {
        if (!item.ok) return;
        applyExtractedCandidate({ url: item.embedUrl }, item.referer);
        launchStream({
          ...gatherStreamPayload(),
          label: item.shortTitle || item.hostname || '',
          sourcePageUrl: item.rawInput || '',
          keepFallbackQueue: true,
          probeMeta: {
            manifestUrl: item.manifestUrl || '',
            manifestHeaders: item.manifestHeaders || null,
            kind: item.kind || '',
            bitrateBps: item.bitrateBps || 0,
            width: item.width || 0,
            height: item.height || 0,
          },
        });
        renderProbeResults(state.lastProbeResults, item);
      });

      actions.appendChild(watchBtn);
      row.appendChild(meta);
      row.appendChild(actions);
      extractorList.appendChild(row);
    }

    extractorPanel.classList.remove('hidden');
    syncChromeHeight();
  }

  async function probeAndWatchBest(items, rawManualReferer) {
    showError('');
    extractorPanel.classList.add('hidden');
    const loadGen = await showLoadingScreen(`Probing 0/${items.length}...`);

    try {
      const res = await api.probeBestStream({
        items,
        referer: rawManualReferer,
        autoExtract: chkAutoExtract.checked,
      });
      if (!isCurrentLoading(loadGen)) return { ok: false, cancelled: true };

      if (!res.ok || !res.best) {
        if (res.results && res.results.length > 0) {
          renderProbeResults(res.results, null);
        }
        showError(res.error || 'None of the provided links returned a playable stream.');
        return;
      }

      applyExtractedCandidate({ url: res.best.embedUrl }, res.best.referer);
      await setSettingsScreenOpen(false);
      if (!isCurrentLoading(loadGen)) return { ok: false, cancelled: true };
      await launchStream({
        ...gatherStreamPayload(),
        label: res.best.shortTitle || '',
        sourcePageUrl: res.best.rawInput || '',
        probeMeta: {
          manifestUrl: res.best.manifestUrl || '',
          manifestHeaders: res.best.manifestHeaders || null,
          kind: res.best.kind || '',
          bitrateBps: res.best.bitrateBps || 0,
          width: res.best.width || 0,
          height: res.best.height || 0,
        },
      });
      renderProbeResults(res.results, res.best);
    } finally {
      hideLoadingScreen(loadGen);
      syncChromeHeight();
    }
  }

  async function watchWithAutoExtract() {
    const payload = gatherStreamPayload();
    if (!payload.input) {
      await launchStream(payload);
      return;
    }

    const inspectReferer = refererAutoPopulated ? '' : payload.referer;
    const multiItems = splitMultipleInputs(payload.input);
    if (multiItems.length > 1) {
      await probeAndWatchBest(multiItems, inspectReferer);
      return;
    }

    if (!chkAutoExtract.checked || /<iframe\b/i.test(payload.input)) {
      await launchStream(payload);
      return;
    }

    showError('');
    extractorPanel.classList.add('hidden');
    const loadGen = await showLoadingScreen('Extracting stream...');

    try {
      const res = await api.extractIframes({
        input: payload.input,
        referer: inspectReferer,
        skipIfDirectPlayer: true,
      });
      if (!isCurrentLoading(loadGen)) return;

      if (res.ok && res.candidates && res.candidates.length > 0) {
        const hasClearWinner =
          res.candidates.length === 1 ||
          res.candidates[0].score >= res.candidates[1].score + 20;

        if (hasClearWinner) {
          applyExtractedCandidate(res.candidates[0], res.suggestedReferer);
          await launchStream({
            ...gatherStreamPayload(),
            sourcePageUrl: res.sourceUrl || '',
          });
          return;
        }

        renderExtractorCandidates(res.candidates, res.suggestedReferer, res.sourceUrl);
        return;
      }

      if (res.ok && res.directPlayer) {
        await launchStream(payload);
        return;
      }

      if (!res.ok && /blocked.*redirect|captcha|anti-bot/i.test(res.error || '')) {
        showError(res.error);
        return;
      }

      await launchStream(payload);
    } finally {
      hideLoadingScreen(loadGen);
      syncChromeHeight();
    }
  }

  btnCloseExtractor.addEventListener('click', () => {
    extractorPanel.classList.add('hidden');
    syncChromeHeight();
  });
  btnApplyStream.addEventListener('click', async () => {
    await setSettingsScreenOpen(false);
    await watchWithAutoExtract();
  });

  btnLayoutToggle?.addEventListener('click', async () => {
    const nextMode = state.stream?.layoutMode === 'focus' ? 'grid' : 'focus';
    try {
      state.stream = await api.setStreamLayout(nextMode);
      renderStreamStatus();
    } catch (err) {
      showError(`Could not change layout: ${err?.message || String(err)}`, 5000);
    }
  });

  btnChatToggle?.addEventListener('click', async () => {
    const current = Boolean(state.stream?.chatOverlayEnabled ?? state.settings?.chatOverlayEnabled);
    state.settings = await api.setChatOverlayEnabled(!current);
    renderSettings();
    renderStreamStatus();
  });

  btnManualAd?.addEventListener('click', async () => {
    const slots = Array.isArray(state.stream?.slots) ? state.stream.slots : [];
    const focused = slots.find((item) => item.isFocused) || slots[0];
    if (!focused) return;
    state.stream = await api.toggleManualAd(focused.id);
    renderStreamStatus();
  });

  let wrongFlashTimer = null;
  function flashCaptureFeedback(res) {
    if (!res?.ok) {
      if (res?.error) showError(res.error, 3500);
      return;
    }
    if (res.stats && state.willblock) {
      state.willblock.trainingStats = res.stats;
      if (res.sport) {
        state.willblock.trainingStatsBySport = state.willblock.trainingStatsBySport || {};
        state.willblock.trainingStatsBySport[res.sport] = res.stats;
      }
      renderWillblockStatus();
    }
    if (btnWrongReading) {
      clearTimeout(wrongFlashTimer);
      const savedAs = res.label === 'ad' ? 'Ad' : (res.sportLabel || 'Game');
      btnWrongReading.textContent = `Saved ${savedAs}`;
      btnWrongReading.classList.add('active');
      wrongFlashTimer = setTimeout(() => {
        btnWrongReading.textContent = 'Wrong Read';
        btnWrongReading.classList.remove('active');
      }, 1600);
    }
  }

  function formatDomHotkey(e) {
    const modOnly = ['Control', 'Shift', 'Alt', 'Meta'];
    if (modOnly.includes(e.key)) return '';
    const code = String(e.code || '');
    let keyToken = '';
    if (/^Key[A-Z]$/i.test(code)) keyToken = code.slice(3).toUpperCase();
    else if (/^Digit[0-9]$/.test(code)) keyToken = code.slice(5);
    else if (/^Numpad[0-9]$/.test(code)) keyToken = `Num${code.slice(6)}`;
    else if (code === 'Space' || e.key === ' ') keyToken = 'Space';
    else if (/^f([1-9]|1[0-2])$/i.test(e.key)) keyToken = e.key.toUpperCase();
    else if (e.key.length === 1) keyToken = e.key.toUpperCase();
    else keyToken = e.key.charAt(0).toUpperCase() + e.key.slice(1);
    if (!keyToken) return '';
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Meta');
    parts.push(keyToken);
    return parts.join('+');
  }

  function startHotkeyRecording(target) {
    recordingHotkeyTarget = recordingHotkeyTarget === target ? null : target;
    if (trainingHotkeyHintEl) {
      trainingHotkeyHintEl.textContent = recordingHotkeyTarget
        ? 'Press any key or shortcut for Wrong Reading capture (Esc to cancel)...'
        : 'Click the hotkey button, then press your desired key or shortcut.';
    }
    renderSettings();
  }

  async function triggerWrongReadingReport() {
    const slots = Array.isArray(state.stream?.slots) ? state.stream.slots : [];
    const focused = slots.find((item) => item.isFocused) || slots[0];
    if (!focused) return;
    const res = await api.reportWrongWillblockReading({ slotId: focused.id });
    if (!res?.ok) {
      showError(res?.error || 'Could not log wrong Willblock reading.');
    }
  }

  btnWrongReading?.addEventListener('click', triggerWrongReadingReport);
  chkTrainingEnabled?.addEventListener('change', async () => {
    state.settings = await api.updateSettings({ trainingEnabled: chkTrainingEnabled.checked });
    renderSettings();
    renderStreamStatus();
  });
  btnHotkeyMistake?.addEventListener('click', () => startHotkeyRecording('mistake'));
  btnResetTrainingHotkeys?.addEventListener('click', async () => {
    recordingHotkeyTarget = null;
    state.settings = await api.updateSettings({
      trainingMistakeHotkey: 'F6',
    });
    renderSettings();
    renderStreamStatus();
  });
  btnOpenTrainingDir?.addEventListener('click', () => api.openWillblockTrainingDir(selTrainingSport?.value || 'basketball'));
  btnRollbackModel?.addEventListener('click', async () => {
    if (!btnRollbackModel) return;
    const trainingSport = selTrainingSport?.value || state.settings?.trainingSport || 'basketball';
    const sportLabel = selTrainingSport?.selectedOptions?.[0]?.textContent || trainingSport;
    btnRollbackModel.disabled = true;
    btnRollbackModel.textContent = 'Rolling back...';
    if (willblockRetrainStatusEl) willblockRetrainStatusEl.textContent = `Restoring previous ${sportLabel} model...`;
    try {
      const res = await api.rollbackWillblockModel(trainingSport);
      if (!res?.ok) {
        if (willblockRetrainStatusEl) willblockRetrainStatusEl.textContent = res?.error || 'Rollback failed.';
        return;
      }
      if (state.willblock) {
        state.willblock.modelRegistry = res.registry || state.willblock.modelRegistry;
        state.willblock.telemetry = res.telemetry || state.willblock.telemetry;
      }
      if (willblockRetrainStatusEl) {
        willblockRetrainStatusEl.textContent = `Rolled back ${res.sportLabel || sportLabel} to backup ${res.backupId}. Reloaded live.`;
      }
      renderWillblockStatus();
    } catch (err) {
      if (willblockRetrainStatusEl) willblockRetrainStatusEl.textContent = err?.message || String(err);
    } finally {
      btnRollbackModel.disabled = false;
      btnRollbackModel.textContent = 'Rollback Last Model';
    }
  });
  btnRetrainModel?.addEventListener('click', async () => {
    if (!btnRetrainModel) return;
    const trainingSport = selTrainingSport?.value || state.settings?.trainingSport || 'basketball';
    const sportLabel = selTrainingSport?.selectedOptions?.[0]?.textContent || trainingSport;
    btnRetrainModel.disabled = true;
    btnRetrainModel.textContent = 'Retraining...';
    if (willblockRetrainStatusEl) {
      willblockRetrainStatusEl.textContent = `Fine-tuning ${sportLabel} on logged mistakes & exporting ONNX...`;
    }
    try {
      const res = await api.retrainWillblockModel(trainingSport);
      if (res?.stats && state.willblock) {
        state.willblock.trainingStats = res.stats;
        if (res.registry) state.willblock.modelRegistry = res.registry;
        if (res.telemetry) state.willblock.telemetry = res.telemetry;
        if (res.sport) {
          state.willblock.trainingStatsBySport = state.willblock.trainingStatsBySport || {};
          state.willblock.trainingStatsBySport[res.sport] = res.stats;
          state.willblock.sportModels = state.willblock.sportModels || {};
          state.willblock.sportModels[res.sport] = { ready: true, specific: true, file: `${res.sport}_vs_ad.onnx` };
        }
        renderSettings();
        renderWillblockStatus();
      }
      if (!res?.ok) {
        if (willblockRetrainStatusEl) {
          willblockRetrainStatusEl.textContent = res?.error || 'Retrain failed.';
        }
        return;
      }
      const valAccuracy = res.valAcc ?? res.trainAcc;
      const accPct = typeof valAccuracy === 'number' ? `${Math.round(valAccuracy * 100)}%` : 'OK';
      if (willblockRetrainStatusEl) {
        const split = res.splitStrategy ? `, ${res.splitStrategy} split` : '';
        const ece = typeof res.valEce === 'number' ? `, ECE ${res.valEce}` : '';
        willblockRetrainStatusEl.textContent = `Model updated & reloaded live! (${res.samplesUsed} samples, ${res.epochs} epochs, val acc ${accPct}${split}${ece}, loss ${res.finalLoss})`;
      }
    } catch (err) {
      if (willblockRetrainStatusEl) {
        willblockRetrainStatusEl.textContent = err?.message || String(err);
      }
    } finally {
      btnRetrainModel.disabled = false;
      btnRetrainModel.textContent = 'Retrain Model';
    }
  });

  btnWillblockOverride?.addEventListener('click', async () => {
    const slots = Array.isArray(state.stream?.slots) ? state.stream.slots : [];
    const focused = slots.find((item) => item.isFocused) || slots[0];
    if (!focused) return;
    if (focused.gamePiPActive) {
      state.stream = await api.returnWillblockToStream(focused.id);
    } else {
      state.stream = await api.toggleWillblockOverride(focused.id);
    }
    renderStreamStatus();
  });

  btnAddStream?.addEventListener('click', async () => {
    const nextOpen = !Boolean(state.stream?.sideDrawerOpen);
    try {
      state.stream = await api.setMultistreamDrawer({ open: nextOpen, width: 340 });
      renderStreamStatus();
      if (nextOpen) {
        window.WillStreamScoreboard?.openMultistreamDrawer?.();
      }
    } catch (err) {
      showError(`Could not ${nextOpen ? 'open' : 'close'} multistream drawer: ${err?.message || String(err)}`, 5000);
    }
  });

  btnStop.addEventListener('click', async () => {
    state.stream = await api.stopStream();
    renderStreamStatus();
  });

  btnReload.addEventListener('click', () => api.reloadStream());
  chkAutoPlayClick.addEventListener('change', async () => {
    state.settings = await api.setAutoPlayClick(chkAutoPlayClick.checked);
    renderSettings();
  });
  chkAutoExtract.addEventListener('change', async () => {
    state.settings = await api.updateSettings({ autoExtractIframe: chkAutoExtract.checked });
    renderSettings();
  });
  chkBufferingPrompt.addEventListener('change', async () => {
    state.settings = await api.updateSettings({ bufferingFallbackPrompt: chkBufferingPrompt.checked });
    renderSettings();
  });
  chkDisableLoadingSpinnerPictures?.addEventListener('change', async () => {
    state.settings = await api.updateSettings({
      disableLoadingSpinnerPictures: chkDisableLoadingSpinnerPictures.checked,
    });
    renderSettings();
  });
  btnCheckUpdates?.addEventListener('click', async () => {
    renderUpdateState({ ...(state.updateState || {}), checking: true, error: '' });
    try {
      const next = await api.checkForUpdates();
      if (next) renderUpdateState(next);
    } catch (err) {
      renderUpdateState({ ...(state.updateState || {}), checking: false, error: err?.message || String(err) });
    }
  });
  btnInstallUpdate?.addEventListener('click', () => btnUpdateInstall?.click());
  btnUpdateInstall?.addEventListener('click', async () => {
    if (!state.updateState?.available || state.updateState?.updating) return;
    try {
      await api.installUpdate();
    } catch (err) {
      renderUpdateState({ ...(state.updateState || {}), updating: false, error: err?.message || String(err) });
    }
  });
  btnUpdateDismiss?.addEventListener('click', async () => {
    try {
      await api.dismissUpdate();
    } catch {
      // Ignore dismiss failures.
    }
    renderUpdateState({ ...(state.updateState || {}), available: false });
  });
  btnMute.addEventListener('click', () => api.setMuted(!state.stream.isMuted));
  chkMuted.addEventListener('change', () => api.setMuted(chkMuted.checked));
  chkMenuMusic?.addEventListener('change', async () => {
    const updated = await api.updateSettings({ menuMusicEnabled: chkMenuMusic.checked });
    state.settings = updated;
    syncMenuMusic();
  });
  btnMenuMusic?.addEventListener('click', async () => {
    const nextEnabled = state.settings?.menuMusicEnabled === false;
    const updated = await api.updateSettings({ menuMusicEnabled: nextEnabled });
    state.settings = updated;
    renderSettings();
    syncMenuMusic();
  });
  chkChatOverlay?.addEventListener('change', async () => {
    state.settings = await api.setChatOverlayEnabled(chkChatOverlay.checked);
    renderSettings();
    renderStreamStatus();
  });

  let chatOpacityDebounce = null;
  function updateChatOpacityLabels(pct) {
    const clampedPct = Math.min(100, Math.max(10, Math.round(Number(pct) || 70)));
    if (chatOpacityValueEl) chatOpacityValueEl.textContent = `${clampedPct}%`;
    if (chatNavPill) chatNavPill.textContent = `${clampedPct}%`;
    return clampedPct;
  }

  rngChatOpacity?.addEventListener('input', () => {
    const pct = updateChatOpacityLabels(rngChatOpacity.value);
    clearTimeout(chatOpacityDebounce);
    chatOpacityDebounce = setTimeout(async () => {
      state.settings = await api.updateSettings({ chatOverlayOpacity: pct / 100 });
    }, 45);
  });

  rngChatOpacity?.addEventListener('change', async () => {
    clearTimeout(chatOpacityDebounce);
    const pct = updateChatOpacityLabels(rngChatOpacity.value);
    state.settings = await api.updateSettings({ chatOverlayOpacity: pct / 100 });
    renderSettings();
  });
  btnDevtools.addEventListener('click', () => api.openDevTools());

  btnPin.addEventListener('click', async () => {
    state.windowState = await api.setAlwaysOnTop(!state.windowState.alwaysOnTop);
    renderWindowState();
  });
  chkAlwaysOnTop.addEventListener('change', async () => {
    state.windowState = await api.setAlwaysOnTop(chkAlwaysOnTop.checked);
    renderWindowState();
  });

  btnBorderless.addEventListener('click', async () => {
    state.windowState = await api.setBorderless(!state.windowState.borderless);
    renderWindowState();
    if (state.windowState.borderless && !state.stream?.active) {
      window.WillStreamScoreboard?.showToast?.(
        'Borderless mode enabled — press B, F9, or F11 to restore bar.',
        'info',
        3500
      );
    }
  });
  chkBorderless.addEventListener('change', async () => {
    state.windowState = await api.setBorderless(chkBorderless.checked);
    renderWindowState();
  });

  btnSettings.addEventListener('click', () => setSettingsScreenOpen(!settingsOpen));
  btnCloseSettings.addEventListener('click', () => setSettingsScreenOpen(false));

  function getActiveSectionControls() {
    const activeSec = settingsSections.find((sec) => sec.classList.contains('active'));
    if (!activeSec) return [];
    return Array.from(
      activeSec.querySelectorAll('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), .theme-card[tabindex="0"]')
    ).filter((el) => el.offsetParent !== null);
  }

  function focusActiveSidebarNav() {
    const activeNav = settingsNavBtns.find((b) => b.classList.contains('active')) || settingsNavBtns[0];
    activeNav?.focus();
  }

  function handleSettingsKeydown(e) {
    if (!settingsOpen) return;
    if (recordingHotkeyTarget) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        recordingHotkeyTarget = null;
        renderSettings();
        return;
      }
      const formatted = formatDomHotkey(e);
      if (!formatted) return;
      recordingHotkeyTarget = null;
      api.updateSettings({ trainingMistakeHotkey: formatted }).then((updated) => {
        state.settings = updated;
        renderSettings();
        renderStreamStatus();
      });
      return;
    }
    if (e.key === 'Escape' || e.key === 'BrowserBack' || e.key === 'GoBack') {
      e.preventDefault();
      setSettingsScreenOpen(false);
      return;
    }

    const sidebarItems = [btnCloseSettings, ...settingsNavBtns].filter(Boolean);
    const sideIdx = sidebarItems.indexOf(document.activeElement);

    if (sideIdx >= 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = sidebarItems[Math.min(sidebarItems.length - 1, sideIdx + 1)];
        next.focus();
        if (next.dataset?.section) switchSettingsSection(next.dataset.section);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = sidebarItems[Math.max(0, sideIdx - 1)];
        prev.focus();
        if (prev.dataset?.section) switchSettingsSection(prev.dataset.section);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        sidebarItems[0]?.focus();
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        const last = sidebarItems[sidebarItems.length - 1];
        last?.focus();
        if (last?.dataset?.section) switchSettingsSection(last.dataset.section);
        return;
      }
      if (e.key === 'ArrowRight' || ((e.key === 'Enter' || e.key === 'NumpadEnter' || e.key === 'Select' || e.key === 'Execute') && document.activeElement?.dataset?.section)) {
        e.preventDefault();
        const controls = getActiveSectionControls();
        controls[0]?.focus();
        return;
      }
      return;
    }

    const activeEl = document.activeElement;
    const isRangeInput = activeEl?.tagName === 'INPUT' && activeEl.type === 'range';
    const isTextInput = activeEl?.tagName === 'TEXTAREA' || (activeEl?.tagName === 'INPUT' && ['text', 'password', 'url', 'search'].includes(activeEl.type));
    const controls = getActiveSectionControls();
    const ctrlIdx = controls.indexOf(activeEl);

    if (ctrlIdx === -1) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        focusActiveSidebarNav();
      }
      return;
    }

    if (isRangeInput && (e.key === 'ArrowRight' || (e.key === 'ArrowLeft' && Number(activeEl.value) > Number(activeEl.min)))) {
      return;
    }

    if (e.key === 'ArrowLeft' && !isTextInput) {
      e.preventDefault();
      focusActiveSidebarNav();
      return;
    }

    if (activeEl?.tagName === 'TEXTAREA') {
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      controls[Math.min(controls.length - 1, ctrlIdx + 1)]?.focus();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (ctrlIdx === 0) {
        focusActiveSidebarNav();
      } else {
        controls[ctrlIdx - 1]?.focus();
      }
      return;
    }
    if (e.key === 'Enter' || e.key === 'NumpadEnter' || e.key === 'Select' || e.key === 'Execute') {
      if (activeEl?.tagName === 'INPUT' && activeEl.type === 'checkbox') {
        e.preventDefault();
        activeEl.checked = !activeEl.checked;
        activeEl.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (e.key === 'Select' || e.key === 'Execute') {
        e.preventDefault();
        activeEl?.click?.();
      }
    }
  }

  window.addEventListener('keydown', handleSettingsKeydown);

  function setFinderStatus(text, isError = false) {
    finderStatusEl.textContent = text;
    finderStatusEl.classList.toggle('error', Boolean(isError));
  }

  function renderFinderDiagnostics(report) {
    if (!finderDiagnosticPanel || !finderDiagnosticOutput) return;
    if (!report) {
      finderDiagnosticPanel.classList.add('hidden');
      finderDiagnosticOutput.textContent = '';
      return;
    }
    finderDiagnosticOutput.textContent = JSON.stringify(report, null, 2);
    finderDiagnosticPanel.classList.remove('hidden');
  }

  btnCopyFinderDiagnostics?.addEventListener('click', async () => {
    const text = finderDiagnosticOutput?.textContent || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setFinderStatus('Diagnostic report copied.');
    } catch {
      setFinderStatus('Could not copy the diagnostic report.', true);
    }
  });

  async function addSourceSite() {
    setFinderStatus('');
    const res = await api.saveSource({
      name: sourceNameEl.value.trim(),
      url: sourceUrlEl.value.trim(),
    });
    if (!res.ok) {
      setFinderStatus(res.error || 'Could not add website.', true);
      return;
    }
    state.sources = res.sources;
    sourceNameEl.value = '';
    sourceUrlEl.value = '';
    renderSources();
    setFinderStatus(`Saved ${res.saved.name}`);
  }

  btnAddSource.addEventListener('click', addSourceSite);
  btnOpenSources.addEventListener('click', async () => {
    const filePath = await api.openSourcesFile();
    setFinderStatus(`Opened ${filePath}`);
  });
  btnReloadSources.addEventListener('click', async () => {
    state.sources = await api.reloadSources();
    renderSources();
    setFinderStatus(`Reloaded ${state.sources.length} site(s) from sources.txt`);
  });
  sourceUrlEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addSourceSite();
  });

  btnSaveApi.addEventListener('click', async () => {
    apiStatusHint.textContent = '';
    const res = await api.updateApiSettings({
      enabled: chkApiEnabled.checked,
      port: apiPortEl.value.trim(),
      token: apiTokenEl.value.trim(),
      allowedOrigins: apiAllowedOriginsEl?.value.trim() || '',
    });
    if (!res.ok) {
      apiStatusHint.textContent = res.error || 'Failed to update API.';
      return;
    }
    state.settings = res.settings;
    state.apiStatus = res.apiStatus;
    renderSettings();
    apiStatusHint.textContent = res.apiStatus?.running
      ? `Listening on :${res.apiStatus.port}`
      : 'API stopped';
  });

  btnCopyApiSnippet.addEventListener('click', async () => {
    const port = (state.apiStatus && state.apiStatus.port) || apiPortEl.value.trim() || 17845;
    const token = apiTokenEl.value.trim();
    const authLine = token ? `\n    'Authorization': 'Bearer ${token}',` : '';
    const snippet = `const res = await fetch('http://127.0.0.1:${port}/api/find', {\n  method: 'POST',\n  headers: { 'Content-Type': 'application/json',${authLine} },\n  body: JSON.stringify({ keywords: 'arsenal', autoPlay: true }),\n});\nconst data = await res.json();`;
    try {
      await navigator.clipboard.writeText(snippet);
      apiStatusHint.textContent = 'Copied JS fetch snippet!';
    } catch {
      apiStatusHint.textContent = `POST http://127.0.0.1:${port}/api/find`;
    }
  });

  async function applyTvServerSettings() {
    if (!tvServerSaveHintEl) return;
    tvServerSaveHintEl.textContent = 'Applying…';
    const res = await api.updateTvServerSettings({
      enabled: Boolean(chkTvServerEnabled?.checked),
      host: tvServerHostEl?.value || '0.0.0.0',
      port: tvServerPortEl?.value.trim() || '17846',
      token: tvServerTokenEl?.value.trim() || '',
      allowWillblockClassify: Boolean(chkTvWillblock?.checked),
      autoBroadcastClutch: Boolean(chkTvClutch?.checked),
    });
    if (!res.ok) {
      tvServerSaveHintEl.textContent = res.error || 'Failed to update TV Server.';
      if (res.tvServerStatus) {
        state.tvServerStatus = res.tvServerStatus;
        renderTvServerStatus();
      }
      return;
    }
    state.settings = res.settings;
    state.tvServerStatus = res.tvServerStatus;
    renderSettings();
    if (res.tvServerStatus?.running) {
      tvServerSaveHintEl.textContent = `Running on http://${res.tvServerStatus.host}:${res.tvServerStatus.port}`;
    } else if (res.tvServerStatus?.error) {
      tvServerSaveHintEl.textContent = `Error: ${res.tvServerStatus.error}`;
    } else {
      tvServerSaveHintEl.textContent = 'TV Server stopped';
    }
  }

  if (btnSaveTvServer) {
    btnSaveTvServer.addEventListener('click', applyTvServerSettings);
  }
  if (chkTvServerEnabled) {
    chkTvServerEnabled.addEventListener('change', applyTvServerSettings);
  }
  if (btnRefreshTvServer) {
    btnRefreshTvServer.addEventListener('click', async () => {
      state.tvServerStatus = await api.getTvServerStatus();
      renderTvServerStatus();
      if (tvServerCopyHintEl) tvServerCopyHintEl.textContent = 'Status refreshed';
    });
  }
  if (btnCopyTvUrl) {
    btnCopyTvUrl.addEventListener('click', async () => {
      const urls = state.tvServerStatus?.lanUrls || [];
      const primary = urls.find((u) => u.includes('192.168.') || u.includes('10.')) || urls[0];
      if (!primary) {
        if (tvServerCopyHintEl) tvServerCopyHintEl.textContent = 'Start the TV Server first';
        return;
      }
      try {
        await navigator.clipboard.writeText(primary);
        if (tvServerCopyHintEl) tvServerCopyHintEl.textContent = `Copied ${primary}`;
      } catch {
        if (tvServerCopyHintEl) tvServerCopyHintEl.textContent = primary;
      }
    });
  }
  if (btnGenerateTvToken) {
    btnGenerateTvToken.addEventListener('click', () => {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      if (tvServerTokenEl) {
        tvServerTokenEl.value = token;
        tvServerTokenEl.type = 'text';
      }
      if (btnToggleTvToken) btnToggleTvToken.textContent = 'Hide';
      if (tvServerSaveHintEl) tvServerSaveHintEl.textContent = 'Generated token — click Save & Apply';
    });
  }
  if (btnToggleTvToken && tvServerTokenEl) {
    btnToggleTvToken.addEventListener('click', () => {
      const isHidden = tvServerTokenEl.type === 'password';
      tvServerTokenEl.type = isHidden ? 'text' : 'password';
      btnToggleTvToken.textContent = isHidden ? 'Hide' : 'Show';
    });
  }

  async function applyWebAppSettings() {
    if (!webAppSaveHintEl) return;
    webAppSaveHintEl.textContent = 'Applying…';
    const res = await api.updateWebAppSettings({
      enabled: Boolean(chkWebAppEnabled?.checked),
      host: webAppHostEl?.value || '0.0.0.0',
      port: webAppPortEl?.value.trim() || '17847',
      token: webAppTokenEl?.value.trim() || '',
      requirePairing: Boolean(chkWebAppRequirePairing?.checked),
    });
    if (!res.ok) {
      webAppSaveHintEl.textContent = res.error || 'Failed to update Web App.';
      if (res.webAppStatus) {
        state.webAppStatus = res.webAppStatus;
        renderWebAppStatus();
      }
      return;
    }
    state.settings = res.settings;
    state.webAppStatus = res.webAppStatus;
    renderSettings();
    renderStreamStatus();
    if (res.webAppStatus?.running) {
      const shareUrl = res.webAppStatus.localUrl
        || `http://${res.webAppStatus.host}:${res.webAppStatus.port}`;
      webAppSaveHintEl.textContent = `Running • ${shareUrl}`;
    } else if (res.webAppStatus?.error) {
      webAppSaveHintEl.textContent = `Error: ${res.webAppStatus.error}`;
    } else {
      webAppSaveHintEl.textContent = 'Web App stopped';
    }
  }

  if (btnSaveWebApp) {
    btnSaveWebApp.addEventListener('click', applyWebAppSettings);
  }
  if (chkWebAppEnabled) {
    chkWebAppEnabled.addEventListener('change', applyWebAppSettings);
  }
  if (chkWebAppRequirePairing) {
    chkWebAppRequirePairing.addEventListener('change', applyWebAppSettings);
  }
  if (btnCreatePairingCode) {
    btnCreatePairingCode.addEventListener('click', async () => {
      const res = await api.createWebAppPairingCode();
      if (!res?.ok) {
        if (webAppPairingHintEl) webAppPairingHintEl.textContent = res?.error || 'Could not create pairing code.';
        return;
      }
      activePairingCode = { code: res.code, expiresAt: res.expiresAt };
      pairedDevicesCache = Array.isArray(res.devices) ? res.devices : pairedDevicesCache;
      if (res.webAppStatus) state.webAppStatus = res.webAppStatus;
      renderWebAppPairingCode();
      renderPairedDevices();
      if (webAppPairingHintEl) webAppPairingHintEl.textContent = 'Enter this code in the browser Web App.';
    });
  }
  if (btnCancelPairingCode) {
    btnCancelPairingCode.addEventListener('click', async () => {
      await api.cancelWebAppPairingCode?.();
      activePairingCode = null;
      renderWebAppPairingCode();
      if (webAppPairingHintEl) webAppPairingHintEl.textContent = 'Pairing code cancelled.';
    });
  }
  if (btnRefreshWebApp) {
    btnRefreshWebApp.addEventListener('click', async () => {
      state.webAppStatus = await api.getWebAppStatus();
      await refreshPairedDevices();
      renderWebAppStatus();
      renderStreamStatus();
      if (webAppSaveHintEl) webAppSaveHintEl.textContent = 'Web App status refreshed';
    });
  }
  if (btnCopyWebAppUrl) {
    btnCopyWebAppUrl.addEventListener('click', async () => {
      const urls = state.webAppStatus?.urls || [];
      const entries = urls.map((entry) => (typeof entry === 'string' ? { url: entry, kind: 'lan' } : entry));
      const primary =
        entries.find((entry) => entry.kind === 'lan')?.url
        || entries.find((entry) => entry.kind === 'tailscale')?.url
        || entries.find((entry) => entry.kind === 'local')?.url
        || state.webAppStatus?.localUrl
        || '';
      if (!primary) {
        if (webAppCopyHintEl) webAppCopyHintEl.textContent = 'Enable the Web App first';
        return;
      }
      try {
        await navigator.clipboard.writeText(primary);
        if (webAppCopyHintEl) webAppCopyHintEl.textContent = `Copied ${primary}`;
      } catch {
        if (webAppCopyHintEl) webAppCopyHintEl.textContent = primary;
      }
    });
  }
  if (btnGenerateWebAppToken) {
    btnGenerateWebAppToken.addEventListener('click', () => {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      if (webAppTokenEl) {
        webAppTokenEl.value = token;
        webAppTokenEl.type = 'text';
      }
      if (btnToggleWebAppToken) btnToggleWebAppToken.textContent = 'Hide';
      if (webAppSaveHintEl) webAppSaveHintEl.textContent = 'Generated token — click Save & Apply';
    });
  }
  if (btnToggleWebAppToken && webAppTokenEl) {
    btnToggleWebAppToken.addEventListener('click', () => {
      const isHidden = webAppTokenEl.type === 'password';
      webAppTokenEl.type = isHidden ? 'text' : 'password';
      btnToggleWebAppToken.textContent = isHidden ? 'Hide' : 'Show';
    });
  }

  function setVpnStatus(text, variant = '') {
    vpnStatusText.textContent = text;
    vpnStatusText.classList.remove('ok', 'error');
    if (variant) {
      vpnStatusText.classList.add(variant);
    }
  }

  const builtinThemeCards = themeGridEl
    ? Array.from(themeGridEl.querySelectorAll('.theme-card[data-theme-choice]'))
    : [];
  for (const card of builtinThemeCards) {
    card.addEventListener('click', async () => {
      const chosen = card.dataset.themeChoice === 'christmas' ? 'christmas' : 'default';
      applyTheme(chosen);
      const updated = await api.updateSettings({ theme: chosen });
      state.settings = updated;
      renderSettings();
    });
  }

  for (const [key, input] of Object.entries(themeColorInputs)) {
    input?.addEventListener('input', () => {
      if (themeHexLabels[key]) themeHexLabels[key].textContent = String(input.value).toLowerCase();
      document.documentElement.dataset.theme = 'custom';
      applyCssThemeColors(readThemeBuilderColors());
    });
  }

  btnResetCustomTheme?.addEventListener('click', () => {
    syncThemeBuilderInputs(DEFAULT_CUSTOM_COLORS, customThemeNameEl?.value || '', editingCustomThemeId);
    document.documentElement.dataset.theme = 'custom';
    applyCssThemeColors(DEFAULT_CUSTOM_COLORS);
    if (customThemeHintEl) customThemeHintEl.textContent = 'Reset to default colors (previewing).';
  });

  btnCancelCustomTheme?.addEventListener('click', () => {
    syncThemeBuilderInputs(DEFAULT_CUSTOM_COLORS, '', null);
    applyTheme(state.settings?.theme);
    if (customThemeHintEl) customThemeHintEl.textContent = '';
  });

  btnSaveCustomTheme?.addEventListener('click', async () => {
    const existing = Array.isArray(state.settings?.customThemes) ? state.settings.customThemes : [];
    const name = (customThemeNameEl?.value || '').trim() || `Custom ${existing.length + 1}`;
    const colors = readThemeBuilderColors();
    const targetId = editingCustomThemeId || `custom-${Date.now()}`;
    const record = { id: targetId, name, colors };
    const nextList = editingCustomThemeId
      ? existing.map((t) => (t.id === editingCustomThemeId ? record : t))
      : [...existing, record];

    const updated = await api.updateSettings({
      customThemes: nextList,
      theme: targetId,
    });
    state.settings = updated;
    syncThemeBuilderInputs(colors, '', null);
    renderSettings();
    if (customThemeHintEl) {
      customThemeHintEl.textContent = `Saved & applied "${name}"`;
      setTimeout(() => {
        if (customThemeHintEl.textContent === `Saved & applied "${name}"`) {
          customThemeHintEl.textContent = '';
        }
      }, 2500);
    }
  });

  for (const chip of vpnChips) {
    chip.addEventListener('click', () => {
      proxyUrlEl.value = chip.dataset.proxy || '';
      chkProxyEnabled.checked = true;
      setVpnStatus('Preset filled — click Save & Apply to activate.');
    });
  }

  async function saveProxyConfig() {
    setVpnStatus('Applying...');
    const res = await api.updateProxy({
      enabled: chkProxyEnabled.checked,
      url: proxyUrlEl.value.trim(),
      username: proxyUserEl.value.trim(),
      password: proxyPassEl.value,
      blockWebRtcLeaks: chkProxyWebRtc.checked,
      bypassLocal: chkProxyBypassLocal.checked,
    });
    if (!res.ok) {
      setVpnStatus(res.error || 'Invalid proxy settings.', 'error');
      return false;
    }
    state.settings = res.settings;
    renderSettings();
    setVpnStatus(
      chkProxyEnabled.checked ? `Active (${proxyUrlEl.value.trim()})` : 'Direct connection (VPN Off)',
      'ok'
    );
    return true;
  }

  btnSaveProxy.addEventListener('click', saveProxyConfig);
  chkProxyEnabled.addEventListener('change', saveProxyConfig);
  chkProxyWebRtc.addEventListener('change', saveProxyConfig);
  chkProxyBypassLocal.addEventListener('change', saveProxyConfig);

  btnCheckIp.addEventListener('click', async () => {
    const saved = await saveProxyConfig();
    if (!saved) return;
    btnCheckIp.disabled = true;
    setVpnStatus('Checking exit IP...');
    try {
      const res = await api.checkProxyIp();
      if (!res.ok) {
        setVpnStatus(res.error || 'Exit IP check failed.', 'error');
        return;
      }
      const locationParts = [res.city, res.country].filter(Boolean).join(', ');
      const ispPart = res.isp ? ` (${res.isp})` : '';
      const modeTag = res.proxyEnabled ? 'via Proxy' : 'Direct';
      setVpnStatus(
        `${modeTag}: ${res.ip}${locationParts ? ` — ${locationParts}` : ''}${ispPart}`,
        'ok'
      );
    } finally {
      btnCheckIp.disabled = false;
    }
  });

  for (const btn of settingsNavBtns) {
    btn.addEventListener('click', () => switchSettingsSection(btn.dataset.section));
  }

  async function saveCurrentAsPreset(explicitName) {
    const payload = gatherStreamPayload();
    if (!payload.input) {
      showError('Enter a stream URL or <iframe> snippet before saving a preset.');
      return;
    }
    let defaultName = explicitName || '';
    if (!defaultName) {
      defaultName = state.stream.title || 'Saved Stream';
    }
    const res = await api.savePreset({
      name: defaultName,
      ...payload,
    });
    state.presets = res.presets;
    renderPresets();
    setSettingsScreenOpen(true, 'presets');
  }

  btnCreatePreset.addEventListener('click', () => {
    saveCurrentAsPreset(presetNameEl.value.trim());
    presetNameEl.value = '';
  });

  async function saveAdblockSettings() {
    const willblockSports = {};
    for (const input of Array.from(willblockSportsGrid?.querySelectorAll('[data-willblock-sport]') || [])) {
      if (input.dataset.willblockSport) {
        willblockSports[input.dataset.willblockSport] = Boolean(input.checked);
      }
    }
    const updated = await api.updateSettings({
      useBuiltinAdblock: chkBuiltinAdblock.checked,
      useCommunityLists: chkCommunityLists.checked,
      cosmeticShield: chkCosmeticShield.checked,
      blockPopups: chkBlockPopups.checked,
      blockTopRedirects: chkBlockRedirects.checked,
      autoBlockThirdParty: chkAutoBlockThirdParty ? chkAutoBlockThirdParty.checked : true,
      thirdPartyBlockMode: selThirdPartyMode && selThirdPartyMode.value === 'strict' ? 'strict' : 'balanced',
      willblockEnabled: chkWillblockEnabled ? chkWillblockEnabled.checked : true,
      willblockMode: selWillblockMode ? selWillblockMode.value : 'overlay',
      willblockMusicEnabled: chkWillblockMusic ? chkWillblockMusic.checked : true,
      willblockPipTransition: chkWillblockPipTransition ? chkWillblockPipTransition.checked : true,
      willblockConfidenceThreshold: selWillblockThreshold
        ? Number.parseFloat(selWillblockThreshold.value) || 0.6
        : 0.6,
      ...(Object.keys(willblockSports).length ? { willblockSports } : {}),
      customRulesText: customRulesEl.value,
    });
    if (typeof updated.willblockVideoCount === 'number' && state.willblock) {
      state.willblock.videoCount = updated.willblockVideoCount;
    }
    state.settings = updated;
    renderSettings();
    if (selThirdPartyMode) {
      selThirdPartyMode.disabled = updated.autoBlockThirdParty === false;
    }
    rulesSavedHint.textContent = 'Saved';
    setTimeout(() => {
      if (rulesSavedHint.textContent === 'Saved') {
        rulesSavedHint.textContent = '';
      }
    }, 2000);
  }

  chkBuiltinAdblock.addEventListener('change', saveAdblockSettings);
  chkCommunityLists.addEventListener('change', saveAdblockSettings);
  chkCosmeticShield.addEventListener('change', saveAdblockSettings);
  chkBlockPopups.addEventListener('change', saveAdblockSettings);
  chkBlockRedirects.addEventListener('change', saveAdblockSettings);
  chkAutoBlockThirdParty?.addEventListener('change', saveAdblockSettings);
  selThirdPartyMode?.addEventListener('change', saveAdblockSettings);
  chkWillblockEnabled?.addEventListener('change', saveAdblockSettings);
  selWillblockMode?.addEventListener('change', saveAdblockSettings);
  chkWillblockMusic?.addEventListener('change', saveAdblockSettings);
  chkWillblockPipTransition?.addEventListener('change', saveAdblockSettings);
  selWillblockThreshold?.addEventListener('change', saveAdblockSettings);
  selTrainingSport?.addEventListener('change', async () => {
    state.settings = await api.updateSettings({ trainingSport: selTrainingSport.value });
    renderSettings();
    renderStreamStatus();
  });
  btnSaveRules.addEventListener('click', saveAdblockSettings);

  btnSyncLists.addEventListener('click', async () => {
    btnSyncLists.disabled = true;
    btnSyncLists.textContent = 'Updating...';
    filterListStatusEl.textContent = 'Downloading Peter Lowe & HaGeZi lists...';
    try {
      const res = await api.syncFilterLists();
      if (!res.ok) {
        filterListStatusEl.textContent = res.error || 'Failed to update community lists.';
        return;
      }
      state.filterListStatus = res.status;
      renderFilterListStatus();
    } finally {
      btnSyncLists.disabled = false;
      btnSyncLists.textContent = 'Update Community Lists';
    }
  });

  btnClearLog.addEventListener('click', async () => {
    const res = await api.clearBlockedLog();
    state.blockedCount = res.blockedCount;
    state.blockedLog = res.blockedLog;
    renderBlockedLog();
  });

  btnDismissError.addEventListener('click', () => showError(''));

  btnSwitchStream.addEventListener('click', async () => {
    bufferingBanner.classList.add('hidden');
    syncChromeHeight();
    const res = await api.switchToNextBitrate();
    if (!res.ok) {
      showError(res.error || 'No lower-bitrate alternative streams remaining.');
      return;
    }
    if (res.switchedTo) {
      applyExtractedCandidate({ url: res.switchedTo.embedUrl }, res.switchedTo.referer);
      if (state.lastProbeResults.length > 0) {
        renderProbeResults(state.lastProbeResults, res.switchedTo);
      }
    }
    state.stream = res.stream;
    renderStreamStatus();
  });

  btnKeepWatching.addEventListener('click', async () => {
    bufferingBanner.classList.add('hidden');
    syncChromeHeight();
    await api.dismissBufferingPrompt();
  });

  async function actOnClutchAlert(append, explicitAlert = null) {
    const alert = explicitAlert || activeClutchAlert;
    if (!alert || !alert.game) return;
    const game = alert.game;
    const matchup = game.awayTeam?.tricode && game.homeTeam?.tricode
      ? `${game.awayTeam.tricode} @ ${game.homeTeam.tricode}`
      : 'game';
    const keywords = window.WillStreamScoreboard?.buildFindKeywords?.(game) || '';
    if (!keywords) {
      showError(`Missing team info for ${matchup}.`, 6500);
      return;
    }

    activeClutchAlert = null;
    renderClutchAlert();
    await api.dismissClutchAlert({ gameId: game.gameId, phase: alert.phase });
    try {
      const res = await window.WillStreamPlayer.playKeywords(keywords, game, { append });
      if (!res?.ok) {
        const reason = res?.error || `No playable stream found for ${matchup}.`;
        showError(append ? `Failed to add ${matchup} to multistream: ${reason}` : reason, 6500);
      }
    } catch (err) {
      const reason = err?.message || String(err);
      showError(append ? `Failed to add ${matchup} to multistream: ${reason}` : reason, 6500);
    }
  }

  btnClutchAdd?.addEventListener('click', () => actOnClutchAlert(true));
  btnClutchSwitch?.addEventListener('click', () => actOnClutchAlert(false));
  btnClutchDismiss?.addEventListener('click', async () => {
    const alert = activeClutchAlert;
    activeClutchAlert = null;
    renderClutchAlert();
    if (alert?.game?.gameId) {
      await api.dismissClutchAlert({ gameId: alert.game.gameId, phase: alert.phase });
    }
  });

  btnMin.addEventListener('click', () => api.minimizeWindow());
  btnMax.addEventListener('click', () => api.toggleMaximizeWindow());
  btnClose.addEventListener('click', () => api.closeWindow());

  api.onStreamStatus((stream) => {
    state.stream = stream;
    if (stream?.url && Array.isArray(state.lastProbeResults)) {
      const index = state.lastProbeResults.findIndex((item) => item.embedUrl === stream.url && item.ok);
      if (index >= 0) {
        const current = state.lastProbeResults[index];
        const higherBitrate = stream.bitrateBps > 0 && stream.bitrateBps > (current.bitrateBps || 0);
        const missingDims = stream.videoWidth > 0 && stream.videoHeight > 0 && (!current.width || !current.height);
        if (higherBitrate || missingDims) {
          const results = state.lastProbeResults.slice();
          results[index] = {
            ...current,
            ...(higherBitrate
              ? { bitrateBps: stream.bitrateBps, bitrateLabel: stream.bitrateLabel, estimated: true }
              : {}),
            width: stream.videoWidth || current.width,
            height: stream.videoHeight || current.height,
          };
          renderProbeResults(results, results[index]);
        }
      }
    }
    renderStreamStatus();
    window.WillStreamScoreboard?.syncStreamState?.();
  });

  api.onStreamDiagnostic?.((diagnostic) => {
    renderFinderDiagnostics(diagnostic);
  });

  api.onWillblockSampleSaved?.((res) => {
    flashCaptureFeedback(res);
  });

  api.onBufferingPrompt((prompt) => {
    const slots = Array.isArray(state.stream?.slots) ? state.stream.slots : [];
    const watchingStream = Boolean(state.stream?.active && slots.length > 0 && !state.stream?.isPickerOpen);
    if (!prompt || !prompt.next || watchingStream) {
      bufferingBanner.classList.add('hidden');
      bufferingText.textContent = '';
      syncChromeHeight();
      return;
    }
    const next = prompt.next;
    const resPart = next.width && next.height ? `${next.width}x${next.height}` : '';
    const bitratePart = next.bitrateBps > 0 ? next.bitrateLabel : 'lower bitrate';
    const nextDesc = [bitratePart, resPart].filter(Boolean).join(' • ');
    const label = next.shortTitle || next.title || next.embedUrl;
    bufferingText.textContent = `Buffering detected (${prompt.reason}) — switch to ${label} (${nextDesc})?`;
    bufferingBanner.classList.remove('hidden');
    syncChromeHeight();
  });

  api.onStreamBufferingSwitched?.((res) => {
    if (!res) return;
    if (!res.ok) {
      showError(res.error || 'No lower-bitrate alternative streams remaining.');
      return;
    }
    if (res.switchedTo) {
      applyExtractedCandidate({ url: res.switchedTo.embedUrl }, res.switchedTo.referer);
      if (state.lastProbeResults.length > 0) {
        renderProbeResults(state.lastProbeResults, res.switchedTo);
      }
    }
    if (res.stream) {
      state.stream = res.stream;
      renderStreamStatus();
    }
  });

  api.onClutchAlert((alert) => {
    activeClutchAlert = alert || null;
    renderClutchAlert();
  });

  api.onClutchExecuteAction?.(({ append, alert }) => {
    actOnClutchAlert(Boolean(append), alert || null);
  });

  api.onRemoteCommand?.(({ action }) => {
    if (action === 'toggle-settings') {
      setSettingsScreenOpen(!settingsOpen);
    } else if (action === 'close-settings') {
      if (settingsOpen) setSettingsScreenOpen(false);
    } else if (action === 'activate-focused') {
      if (!settingsOpen && !state.stream?.active) {
        window.WillStreamScoreboard?.activateFocused?.();
      }
    } else if (action === 'focus-home-top') {
      if (!settingsOpen && !state.stream?.active) {
        window.WillStreamScoreboard?.focusToolbarTop?.();
      }
    } else if (action === 'switch-league') {
      if (!settingsOpen && !state.stream?.active) {
        window.WillStreamScoreboard?.toggleLeague?.();
      }
    }
  });

  api.onBlockedEvent((data) => {
    state.blockedCount = data.blockedCount;
    state.blockedLog = data.blockedLog;
    renderBlockedLog();
  });

  api.onLoadedDomains((domains) => {
    state.loadedDomains = domains;
    renderLoadedDomains();
  });

  api.onProbeProgress((progress) => {
    if (progress && progress.total) {
      const msg = `Probing ${progress.completed}/${progress.total}...`;
      if (loadingScreenEl && !loadingScreenEl.classList.contains('hidden')) {
        updateLoadingMessage(msg);
      }
    }
  });

  api.onFinderProgress((progress) => {
    if (progress && progress.message) {
      updateLoadingMessage(progress.message);
    }
  });

  function buildPlayableCandidates(res) {
    const list = [];
    const seen = new Set();
    const push = (candidate) => {
      if (!candidate?.embedUrl || seen.has(candidate.embedUrl)) return;
      seen.add(candidate.embedUrl);
      list.push(candidate);
    };
    push(res?.best);
    for (const candidate of Array.isArray(res?.results) ? res.results : []) {
      if (candidate?.ok) push(candidate);
    }
    return list;
  }

  async function launchWithFailover({ res, payloadBase, loadGen, onAttempt }) {
    const candidates = buildPlayableCandidates(res);
    const maxAttempts = Math.min(3, candidates.length);
    let launchRes = null;
    let chosen = null;
    let lastError = '';
    for (let idx = 0; idx < maxAttempts; idx += 1) {
      if (!isCurrentLoading(loadGen)) return { launchRes: { ok: false, cancelled: true }, chosen: null };
      const candidate = candidates[idx];
      if (typeof onAttempt === 'function') onAttempt(idx, maxAttempts, candidate);
      applyExtractedCandidate({ url: candidate.embedUrl }, candidate.referer);
      launchRes = await launchStream({
        ...gatherStreamPayload(),
        ...payloadBase,
        sourcePageUrl: candidate.rawInput || payloadBase.sourcePageUrl || res.best?.rawInput || '',
        probeMeta: {
          manifestUrl: candidate.manifestUrl || '',
          manifestHeaders: candidate.manifestHeaders || null,
          kind: candidate.kind || '',
          bitrateBps: candidate.bitrateBps || 0,
          width: candidate.width || 0,
          height: candidate.height || 0,
        },
      });
      if (launchRes && launchRes.ok) {
        chosen = candidate;
        break;
      }
      lastError = launchRes?.error || `Stream failed to load (${candidate.siteName || candidate.embedUrl})`;
    }
    if (!launchRes) launchRes = { ok: false, error: lastError || 'No playable streams found.' };
    return { launchRes, chosen, attempts: maxAttempts };
  }

  window.WillStreamPlayer = {
    openSettings(sectionName) {
      return setSettingsScreenOpen(true, sectionName);
    },
    showNotification(msg, durationMs = 6500) {
      showError(msg, durationMs);
    },
    async closeMultistreamDrawer() {
      state.stream = await api.setMultistreamDrawer({ open: false });
      renderStreamStatus();
    },
    getStreamState() {
      return state.stream || {};
    },
    async playKeywords(keywords, game, options = {}) {
      showError('');
      extractorPanel.classList.add('hidden');
      setFinderStatus('Starting site scrape...');
      const matchup = game?.awayTeam?.tricode && game?.homeTeam?.tricode
        ? `${game.awayTeam.tricode} @ ${game.homeTeam.tricode}`
        : keywords;
      const loadGen = await showLoadingScreen(`Finding stream for ${matchup}...`);

      try {
        const matchGroups = game && !game.eventOnly ? [game.awayTeam, game.homeTeam].map(team => [team?.name, team?.city, team?.tricode].filter(Boolean)) : [];
        const res = await api.searchAndProbeSources({ keywords, matchGroups, league: game?.league || '' });
        if (!isCurrentLoading(loadGen)) return { ok: false, cancelled: true };
        renderFinderDiagnostics(res?.diagnostics);
        if (!res || !res.ok || !res.best) {
          if (res?.results && res.results.length > 0) {
            renderProbeResults(res.results, null);
          }
          setFinderStatus(res?.error || 'No playable streams found.', true);
          return res;
        }

        updateLoadingMessage(`Loading ${matchup} stream...`);
        const { launchRes, chosen } = await launchWithFailover({
          res,
          payloadBase: {
            append: Boolean(options.append),
            league: game?.league || '',
            gameId: game?.gameId || '',
            keywords,
            label: matchup,
          },
          loadGen,
          onAttempt: (idx, total) => {
            updateLoadingMessage(
              idx === 0
                ? `Loading ${matchup} stream...`
                : `Trying backup source ${idx + 1}/${total} for ${matchup}...`
            );
          },
        });
        if (!launchRes || !launchRes.ok) {
          return launchRes || { ok: false, error: 'No playable streams found.' };
        }
        renderProbeResults(res.results, chosen || res.best);
        const chosenText = (chosen || res.best).bitrateBps > 0
          ? (chosen || res.best).bitrateLabel
          : 'best available';
        setFinderStatus(
          `Searched ${res.sitesSearched} site(s), matched ${res.matchedPagesCount} link(s), probed ${res.results.length} iframe(s) — playing ${chosenText}.`
        );
        return res;
      } finally {
        hideLoadingScreen(loadGen);
      }
    },
    async playMultistreamGames(items, options = {}) {
      if (!Array.isArray(items) || items.length === 0) return { ok: false, error: 'No games selected.' };
      showError('');
      extractorPanel.classList.add('hidden');
      const loadGen = await showLoadingScreen(`Finding ${items.length} stream(s)...`);

      const failures = [];
      let loadedCount = 0;
      const previousSlotIds = new Set(
        (Array.isArray(state.stream?.slots) ? state.stream.slots : []).map((slot) => slot.id)
      );
      const createdSlotIds = [];
      const cleanupCreatedSlots = async () => {
        if (createdSlotIds.length === 0) return;
        const ids = createdSlotIds.splice(0).reverse();
        for (const slotId of ids) {
          try {
            state.stream = await api.closeStreamSlot(slotId);
          } catch {
            // Best effort rollback when a multistream search is cancelled.
          }
        }
        renderStreamStatus();
      };

      try {
        for (let i = 0; i < items.length; i += 1) {
          if (!isCurrentLoading(loadGen)) {
            await cleanupCreatedSlots();
            return { ok: false, cancelled: true };
          }
          const item = items[i];
          const matchup = item.game?.awayTeam?.tricode && item.game?.homeTeam?.tricode
            ? `${item.game.awayTeam.tricode} @ ${item.game.homeTeam.tricode}`
            : item.keywords;
          updateLoadingMessage(`(${i + 1}/${items.length}) Finding stream for ${matchup}...`);

          const matchGroups = item.game && !item.game.eventOnly ? [item.game.awayTeam, item.game.homeTeam].map(team => [team?.name, team?.city, team?.tricode].filter(Boolean)) : [];
          const res = await api.searchAndProbeSources({ keywords: item.keywords, matchGroups, league: item.game?.league || '' });
          if (!isCurrentLoading(loadGen)) {
            await cleanupCreatedSlots();
            return { ok: false, cancelled: true };
          }
          renderFinderDiagnostics(res?.diagnostics);
          if (!res || !res.ok || !res.best) {
            failures.push(`${matchup}: ${res?.error || 'no stream found'}`);
            continue;
          }

          updateLoadingMessage(`(${i + 1}/${items.length}) Loading ${matchup}...`);
          const shouldAppend = Boolean(options.append) || loadedCount > 0;
          const { launchRes } = await launchWithFailover({
            res,
            payloadBase: {
              append: shouldAppend,
              league: item.game?.league || '',
              gameId: item.game?.gameId || '',
              keywords: item.keywords || '',
              label: matchup,
              sourcePageUrl: item.game?.sourcePageUrl || res.best.rawInput || '',
            },
            loadGen,
            onAttempt: (idx, total) => {
              updateLoadingMessage(
                idx === 0
                  ? `(${i + 1}/${items.length}) Loading ${matchup}...`
                  : `(${i + 1}/${items.length}) Trying backup source ${idx + 1}/${total} for ${matchup}...`
              );
            },
          });
          if (launchRes && !launchRes.ok) {
            failures.push(`${matchup}: ${launchRes.error || 'failed to load stream'}`);
            continue;
          }
          const newSlotIds = (launchRes?.stream?.slots || [])
            .map((slot) => slot.id)
            .filter((id) => !previousSlotIds.has(id) && !createdSlotIds.includes(id));
          createdSlotIds.push(...newSlotIds);
          loadedCount += 1;
        }

        if (!isCurrentLoading(loadGen)) {
          await cleanupCreatedSlots();
          return { ok: false, cancelled: true };
        }
        if (loadedCount === 0) {
          return {
            ok: false,
            error: failures[0] || 'No playable streams found.',
          };
        }
        return {
          ok: true,
          loadedCount,
          failures,
        };
      } finally {
        hideLoadingScreen(loadGen);
      }
    },
  };

  api.onFinderExternalResults((data) => {
    if (data && data.best) {
      applyExtractedCandidate({ url: data.best.embedUrl }, data.best.referer);
      renderProbeResults(data.results || [], data.best);
    }
  });

  api.onSourcesUpdated((sources) => {
    state.sources = sources || [];
    renderSources();
  });

  api.onWindowState((ws) => {
    state.windowState = ws;
    renderWindowState();
  });

  function renderUpdateState(updateState) {
    const st = updateState && typeof updateState === 'object' ? updateState : {};
    state.updateState = st;
    const currentVersion = st.currentVersion || state.appVersion || '';
    if (updateCurrentVersionEl) {
      updateCurrentVersionEl.textContent = currentVersion ? `v${currentVersion}` : '--';
    }
    const available = Boolean(st.available);
    const updating = Boolean(st.updating);
    const progress = Math.max(0, Math.min(100, Number(st.progress) || 0));

    if (updateBannerEl) {
      updateBannerEl.classList.toggle('hidden', !available);
      updateBannerEl.classList.toggle('is-updating', updating);
      if (available) {
        if (updateBannerTitleEl) {
          updateBannerTitleEl.textContent = updating
            ? `Downloading update v${st.version || ''}...`
            : `Update available: v${st.version || 'new'}`;
        }
        if (updateBannerSubEl) {
          updateBannerSubEl.textContent = st.error
            ? `Update failed: ${st.error}`
            : updating
              ? `Downloading update... ${progress}%`
              : (st.notes || st.title || 'A new version is ready to install.');
        }
        if (updateBannerProgressEl) updateBannerProgressEl.classList.toggle('hidden', !updating);
        if (updateBannerProgressFillEl) updateBannerProgressFillEl.style.width = `${progress}%`;
        if (btnUpdateInstall) {
          btnUpdateInstall.disabled = updating || !st.canInstall;
          btnUpdateInstall.textContent = updating ? `Downloading ${progress}%` : 'Update Now';
        }
        if (btnUpdateDismiss) btnUpdateDismiss.classList.toggle('hidden', updating);
      }
    }

    if (updateStatusTextEl) {
      let text = '';
      if (updating) {
        text = `Downloading update v${st.version || ''}... ${progress}%`;
      } else if (available) {
        text = st.error
          ? `Update failed: ${st.error}`
          : `Update available: v${st.version || 'new'}${st.assetName ? ` (${st.assetName})` : ''}`;
      } else if (st.checking) {
        text = 'Checking for updates...';
      } else if (st.error) {
        text = `Update check failed: ${st.error}`;
      } else if (st.checkedAt || currentVersion) {
        text = `You're up to date (v${currentVersion || '?'}).`;
      }
      updateStatusTextEl.textContent = text;
      if (btnInstallUpdate) {
        btnInstallUpdate.classList.toggle('hidden', !available);
        btnInstallUpdate.disabled = updating || !available;
        btnInstallUpdate.textContent = updating ? `Downloading ${progress}%` : 'Update Now';
      }
    }
  }

  api.onUpdateState?.((updateState) => {
    renderUpdateState(updateState);
  });

  async function init() {
    const initial = await api.getInitialState();
    state = { ...state, ...initial };
    renderSettings();
    renderPresets();
    renderSources();
    renderStreamStatus();
    renderWindowState();
    renderBlockedLog();
    renderLoadedDomains();
    renderFilterListStatus();
    renderUpdateState(initial.updateState || null);
    if (!initial.updateState && typeof api.getUpdateState === 'function') {
      api.getUpdateState().then(renderUpdateState).catch(() => {});
    }
    syncChromeHeight();
    refreshPairedDevices();
    renderPairedDevices();
  }

  init();
})();
