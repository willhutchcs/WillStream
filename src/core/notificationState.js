'use strict';

function buildFloatingNotifications({
  bufferingPrompt = null,
  clutchAlert = null,
  updateAlert = null,
  slotsCount = 1,
} = {}) {
  const items = [];

  if (updateAlert && updateAlert.hasUpdate) {
    const behind = Number(updateAlert.behindCount) || 1;
    const signed = updateAlert.kind === 'signed';
    const release = updateAlert.kind === 'github-release' || updateAlert.kind === 'release';
    const versionLabel = updateAlert.version || updateAlert.tagName || 'new';
    const progress = Math.max(0, Math.min(100, Number(updateAlert.progress) || 0));
    const commitSuffix = updateAlert.latestMessage ? ` • ${updateAlert.latestMessage}` : '';
    const releaseSubtitle = String(updateAlert.releaseNotes || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 110);
    const title = updateAlert.updating
      ? (release
        ? (progress > 0 ? `Downloading update v${versionLabel} (${progress}%)...` : `Downloading update v${versionLabel}...`)
        : signed ? 'Downloading verified update...' : 'Updating WillStream...')
      : release
        ? `Update Available (v${versionLabel})`
        : signed
          ? `Update Available (v${versionLabel})`
          : `Update Available (${behind} new ${behind === 1 ? 'commit' : 'commits'})`;
    const subtitle = updateAlert.error
      ? `Update failed: ${updateAlert.error}`
      : updateAlert.updating
        ? (release
          ? (progress > 0 ? `Downloading from GitHub Releases... ${progress}%` : 'Downloading from GitHub Releases...')
          : signed ? 'Verifying signature and checksum...' : 'Pulling latest changes from GitHub and restarting...')
        : release
          ? (releaseSubtitle || `New version v${versionLabel} is available from GitHub Releases.`)
          : signed
            ? `Signed release (${updateAlert.branch || 'stable'})${commitSuffix}`
            : `GitHub (${updateAlert.branch || 'main'})${commitSuffix}`;

    const buttons = updateAlert.updating
      ? [{ id: 'busy', label: release && progress > 0 ? `Downloading ${progress}%` : 'Updating...', tone: 'primary', disabled: true }]
      : [
          { id: 'update', label: 'Update Now', tone: 'primary' },
          { id: 'dismiss', label: 'Later', tone: 'muted' },
        ];

    items.push({
      kind: 'update',
      badge: release ? 'APP UPDATE' : signed ? 'SIGNED UPDATE' : 'GITHUB UPDATE',
      isHot: false,
      isUpdate: true,
      icon: 'update',
      branch: updateAlert.branch || (signed || release ? 'stable' : 'main'),
      remoteSha: updateAlert.remoteSha || '',
      title,
      subtitle,
      buttons,
    });
  }

  if (bufferingPrompt && bufferingPrompt.next) {
    const next = bufferingPrompt.next;
    const resPart = next.width && next.height ? `${next.width}x${next.height}` : '';
    const bitratePart = next.bitrateBps > 0 ? next.bitrateLabel : 'lower bitrate';
    const nextDesc = [bitratePart, resPart].filter(Boolean).join(' • ');
    const label = next.shortTitle || next.title || next.embedUrl || 'backup stream';
    const reason = bufferingPrompt.reason || 'stalled';

    items.push({
      kind: 'buffering',
      badge: 'BUFFERING',
      isHot: false,
      icon: 'buffering',
      title: `Stream Buffering (${reason})`,
      subtitle: `Switch to ${label} (${nextDesc})?`,
      buttons: [
        { id: 'switch', label: 'Switch Stream', tone: 'primary' },
        { id: 'keep', label: 'Keep Watching', tone: 'secondary' },
      ],
    });
  }

  if (clutchAlert && clutchAlert.game) {
    const g = clutchAlert.game;
    const leagueLabel = (clutchAlert.league || 'nba').toUpperCase();
    const isOt = clutchAlert.phase === 'ot';
    const badge = isOt ? `${leagueLabel} OVERTIME` : `${leagueLabel} CLUTCH`;
    const matchup = `${g.awayTeam?.tricode || 'AWAY'} ${g.awayTeam?.score ?? 0} @ ${g.homeTeam?.tricode || 'HOME'} ${g.homeTeam?.score ?? 0}`;
    const timeText = g.statusLabel || (g.quarter && g.clock ? `${g.quarter} • ${g.clock}` : 'Live');
    const canMultistream = Number(slotsCount) < 4;

    const buttons = [];
    if (canMultistream) {
      buttons.push({ id: 'add', label: 'Add to Multistream', tone: 'primary' });
    }
    buttons.push({
      id: 'switch',
      label: Number(slotsCount) > 0 ? 'Switch Stream' : 'Watch Game',
      tone: canMultistream ? 'secondary' : 'primary',
    });
    buttons.push({ id: 'dismiss', label: 'Dismiss', tone: 'muted' });

    items.push({
      kind: 'clutch',
      badge,
      isHot: true,
      icon: isOt ? 'ot' : 'clutch',
      gameId: g.gameId || '',
      phase: clutchAlert.phase || 'q4',
      title: matchup,
      subtitle: timeText,
      buttons,
    });
  }

  return items;
}

function reconcileNotificationFocus(items, prevState = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return { focusedKind: '', focusedButtonIndex: 0 };
  }
  const matchedItem = items.find((it) => it.kind === prevState?.focusedKind) || items[0];
  const maxIdx = Math.max(0, (matchedItem.buttons?.length || 1) - 1);
  const rawIdx = Number(prevState?.focusedButtonIndex);
  const focusedButtonIndex = Number.isFinite(rawIdx) ? Math.min(maxIdx, Math.max(0, Math.floor(rawIdx))) : 0;
  return {
    focusedKind: matchedItem.kind,
    focusedButtonIndex,
  };
}

function stepNotificationFocus(items, prevState, key) {
  const current = reconcileNotificationFocus(items, prevState);
  if (!Array.isArray(items) || items.length === 0) return current;

  const itemIdx = Math.max(0, items.findIndex((it) => it.kind === current.focusedKind));
  const activeItem = items[itemIdx];
  const btnCount = Math.max(1, activeItem?.buttons?.length || 1);

  if (key === 'ArrowLeft') {
    return {
      focusedKind: activeItem.kind,
      focusedButtonIndex: (current.focusedButtonIndex - 1 + btnCount) % btnCount,
    };
  }
  if (key === 'ArrowRight') {
    return {
      focusedKind: activeItem.kind,
      focusedButtonIndex: (current.focusedButtonIndex + 1) % btnCount,
    };
  }
  if ((key === 'ArrowUp' || key === 'ArrowDown') && items.length > 1) {
    const delta = key === 'ArrowUp' ? -1 : 1;
    const nextItemIdx = (itemIdx + delta + items.length) % items.length;
    const nextItem = items[nextItemIdx];
    const nextMaxIdx = Math.max(0, (nextItem.buttons?.length || 1) - 1);
    return {
      focusedKind: nextItem.kind,
      focusedButtonIndex: Math.min(current.focusedButtonIndex, nextMaxIdx),
    };
  }

  return current;
}

function computeFloatingNotificationBounds({
  contentWidth = 1120,
  contentHeight = 680,
  availWidth = contentWidth,
  topOffset = 0,
  measuredHeight = 110,
} = {}) {
  const safeAvailW = Math.max(0, Math.round(availWidth));
  const maxW = Math.min(520, Math.max(0, safeAvailW - 24));
  const width = Math.max(Math.min(280, maxW), maxW);
  const x = Math.max(0, Math.round((safeAvailW - width) / 2));
  const y = Math.max(0, Math.round(topOffset) + 8);
  const maxH = Math.max(0, Math.round(contentHeight) - y - 12);
  const height = Math.min(maxH, Math.max(76, Math.round(measuredHeight || 110)));
  return { x, y, width, height };
}

module.exports = {
  buildFloatingNotifications,
  reconcileNotificationFocus,
  stepNotificationFocus,
  computeFloatingNotificationBounds,
};
