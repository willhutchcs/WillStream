'use strict';

function isConfirmKey(key) {
  return key === 'Enter' || key === 'NumpadEnter' || key === 'Select' || key === 'Execute';
}

function isBackKey(key) {
  return key === 'BrowserBack' || key === 'GoBack' || key === 'AppSwitch';
}

function isHomeKey(key) {
  return key === 'BrowserHome' || key === 'LaunchWebBrowser';
}

function isMenuKey(key) {
  return key === 'ContextMenu' || key === 'Menu';
}

function mapRemoteKeyAction(input, ctx = {}) {
  if (!input || input.type === 'keyUp') return null;
  const key = String(input.key || '');
  const mod = Boolean(input.control || input.meta || input.alt);

  if (isMenuKey(key) && !mod) {
    return { action: 'toggle-settings', preventDefault: true };
  }

  if (isHomeKey(key) && !mod) {
    return { action: 'go-home', preventDefault: true };
  }

  if (isBackKey(key) || (input.alt && key === 'ArrowLeft')) {
    return { action: 'back', preventDefault: true };
  }

  if (key === 'MediaPlayPause' && !mod) {
    return { action: 'play-pause', preventDefault: true };
  }

  if (key === 'MediaStop' && !mod) {
    return { action: 'stop', preventDefault: true };
  }

  if ((key === 'MediaTrackNext' || key === 'ChannelUp') && !mod) {
    return { action: 'next', preventDefault: true };
  }

  if ((key === 'MediaTrackPrevious' || key === 'ChannelDown') && !mod) {
    return { action: 'prev', preventDefault: true };
  }

  if (ctx.hasStream && !ctx.settingsOpen && !ctx.pickerOpen && !ctx.inRetroGame && !mod) {
    if (key === 'PageDown' || key === 'PageUp') {
      if (Number(ctx.slotsCount) > 1) {
        return { action: key === 'PageDown' ? 'focus-next-slot' : 'focus-prev-slot', preventDefault: true };
      }
      if (key === 'PageUp') {
        return { action: 'toggle-chat', preventDefault: true };
      }
      if (key === 'PageDown') {
        return { action: 'toggle-manual-ad', preventDefault: true };
      }
    }
    if (key === 'Home' && !ctx.hasFloatingNotif) {
      return { action: 'go-home', preventDefault: true };
    }
  }

  if (isConfirmKey(key)) {
    return { action: 'confirm', key };
  }

  return null;
}

module.exports = {
  isConfirmKey,
  isBackKey,
  isHomeKey,
  isMenuKey,
  mapRemoteKeyAction,
};
