'use strict';

(() => {
  const params = new URLSearchParams(window.location.search);
  const slotId = params.get('slotId') || '';
  const imgUrl = params.get('img') || '';

  const overlayStageEl = document.getElementById('overlay-stage');
  const imgEl = document.getElementById('overlay-img');
  const fallbackEl = document.getElementById('overlay-fallback');

  const videoStageEl = document.getElementById('video-stage');
  const videoEl = document.getElementById('overlay-video');
  const videoEmptyEl = document.getElementById('video-empty');

  const retroStageEl = document.getElementById('retro-stage');
  const retroCanvasEl = document.getElementById('retro-canvas');
  const retroScoreEl = document.getElementById('retro-score');
  const retroHintEl = document.getElementById('retro-hint');
  const retroBtns = Array.from(document.querySelectorAll('.retro-tab-btn'));

  const hudEl = document.getElementById('overlay-hud');
  const hudTextEl = document.getElementById('hud-text');
  const hudWrongBtn = document.getElementById('btn-hud-wrong-reading');
  const overrideBtn = document.getElementById('btn-override');

  let retroConsole = null;
  let currentPipActive = false;
  let currentManualAd = false;

  if (imgUrl && imgEl) {
    imgEl.src = imgUrl;
    imgEl.classList.remove('hidden');
    imgEl.addEventListener('error', () => {
      imgEl.classList.add('hidden');
      fallbackEl?.classList.remove('hidden');
    });
  } else {
    fallbackEl?.classList.remove('hidden');
  }

  function ensureRetroConsole() {
    if (!retroConsole && retroCanvasEl && typeof window.WillblockRetroConsole === 'function') {
      retroConsole = new window.WillblockRetroConsole(retroCanvasEl, {
        scoreEl: retroScoreEl,
        hintEl: retroHintEl,
        buttons: retroBtns,
      });
    }
    return retroConsole;
  }

  for (const btn of retroBtns) {
    btn.addEventListener('click', () => {
      const consoleInst = ensureRetroConsole();
      if (consoleInst && btn.dataset.game) {
        consoleInst.switchGame(btn.dataset.game);
        retroCanvasEl?.focus?.();
      }
    });
  }

  function stopVideo() {
    if (videoEl && !videoEl.paused) {
      videoEl.pause();
    }
  }

  function applyOverlayState(data) {
    if (!data) return;
    const isActive = data.active !== false;
    const pipActive = Boolean(data.pipActive);
    currentManualAd = Boolean(isActive && data.manualAd);
    currentPipActive = isActive && (pipActive || currentManualAd);
    const mode = data.mode === 'video' || data.mode === 'game' ? data.mode : 'overlay';
    const trainingOn = data.trainingEnabled !== false;
    const mistakeKey = data.trainingMistakeHotkey || 'F6';
    const hasReading = Boolean(data.lastReadingLabel);
    const alreadyCorrected = Boolean(data.lastReadingCorrected);

    if (hudWrongBtn) {
      hudWrongBtn.classList.toggle('hidden', !trainingOn || !hasReading);
      hudWrongBtn.disabled = alreadyCorrected;
      hudWrongBtn.title = alreadyCorrected
        ? 'Already logged for this scan'
        : `Wrong reading (was ${data.lastReadingLabel === 'ad' ? 'Ad' : 'NBA'}) — click to save & correct (${mistakeKey})`;
    }

    if (hudEl) {
      hudEl.classList.toggle('is-pip', currentPipActive);
    }
    if (hudTextEl) {
      const label = data.label ? `${data.label} • ` : '';
      if (currentManualAd) {
        hudTextEl.textContent = `${label}Manual Ad Break (Stream in Corner)`;
      } else if (currentPipActive) {
        hudTextEl.textContent = `${label}Game is Back!`;
      } else {
        const pct = typeof data.adConfidence === 'number' && data.adConfidence > 0
          ? ` (${Math.round(data.adConfidence * 100)}%)`
          : '';
        hudTextEl.textContent = `Willblock • ${label}Ad Muted${pct}`;
      }
    }
    if (overrideBtn) {
      overrideBtn.classList.toggle('is-return', currentPipActive);
      if (currentManualAd) {
        overrideBtn.textContent = 'Back to Stream (P / Esc)';
      } else {
        overrideBtn.textContent = currentPipActive ? 'Back to Stream (Esc / G)' : 'Show Stream';
      }
    }

    if (!isActive) {
      stopVideo();
      retroConsole?.pause();
      return;
    }

    overlayStageEl?.classList.toggle('hidden', mode !== 'overlay');
    videoStageEl?.classList.toggle('hidden', mode !== 'video');
    retroStageEl?.classList.toggle('hidden', mode !== 'game');

    if (mode === 'video') {
      retroConsole?.pause();
      const videoUrl = data.videoUrl || '';
      if (videoUrl && videoEl) {
        videoEl.classList.remove('hidden');
        videoEmptyEl?.classList.add('hidden');
        if (videoEl.src !== videoUrl) {
          videoEl.src = videoUrl;
          videoEl.currentTime = 0;
        }
        videoEl.muted = Boolean(data.muted);
        videoEl.volume = 0.85;
        videoEl.play().catch(() => {});
      } else {
        stopVideo();
        videoEl?.classList.add('hidden');
        videoEmptyEl?.classList.remove('hidden');
      }
      return;
    }

    stopVideo();

    if (mode === 'game') {
      const consoleInst = ensureRetroConsole();
      if (consoleInst) {
        consoleInst.setMuted(Boolean(data.muted || (currentPipActive && !currentManualAd)));
        consoleInst.resume();
      }
      return;
    }

    retroConsole?.pause();
  }

  let wrongTimer = null;

  hudWrongBtn?.addEventListener('click', () => {
    window.willblockOverlay?.reportWrong?.(slotId);
  });

  window.willblockOverlay?.onSampleSaved?.((res) => {
    if (!res?.ok || !hudWrongBtn) return;
    clearTimeout(wrongTimer);
    hudWrongBtn.textContent = `Saved ${res.label === 'ad' ? 'Ad' : 'NBA'}`;
    wrongTimer = setTimeout(() => {
      hudWrongBtn.textContent = 'Wrong Read';
    }, 1600);
  });

  overrideBtn?.addEventListener('click', () => {
    if (currentPipActive) {
      window.willblockOverlay?.returnToStream?.(slotId);
    } else {
      window.willblockOverlay?.toggleOverride?.(slotId);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (!currentPipActive && !currentManualAd) return;
    if (e.key === 'Escape' || e.key === 'g' || e.key === 'G') {
      e.preventDefault();
      window.willblockOverlay?.returnToStream?.(slotId);
    }
  });

  window.willblockOverlay?.onState?.((data) => {
    applyOverlayState(data);
  });
})();
