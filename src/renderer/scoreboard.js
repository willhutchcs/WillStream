(function initScoreboardRenderer(global) {
  'use strict';

  const REFRESH_LIVE_MS = 15_000;
  const REFRESH_IDLE_MS = 60_000;

  const CITY_NAME_MAP = {
    la: 'los angeles',
  };

  function buildFindKeywords(game) {
    if (game?.searchKeywords) return game.searchKeywords;
    const normalizeCity = (city) => {
      const cleaned = String(city || '').trim().toLowerCase();
      return CITY_NAME_MAP[cleaned] || cleaned;
    };

    const parts = [
      normalizeCity(game?.awayTeam?.city),
      String(game?.awayTeam?.tricode || '').trim().toLowerCase(),
      normalizeCity(game?.homeTeam?.city),
      String(game?.homeTeam?.tricode || '').trim().toLowerCase(),
    ].filter(Boolean);

    return Array.from(new Set(parts)).join(', ');
  }

  function resolvePlayQueue(multistreamQueue, targetGame, maxSlots = 4) {
    const queue = Array.isArray(multistreamQueue) ? multistreamQueue : [];
    if (!targetGame || queue.length === 0) return null;
    const alreadyQueued = queue.some((item) => item.gameId === targetGame.gameId);
    if (alreadyQueued) {
      return [...queue];
    }
    if (queue.length >= maxSlots) {
      return { overflow: true, items: [...queue] };
    }
    return [
      ...queue,
      {
        gameId: targetGame.gameId,
        keywords: buildFindKeywords(targetGame),
        game: targetGame,
      },
    ];
  }

  function countActiveSlots(playerState) {
    if (!playerState?.active) return 0;
    return Array.isArray(playerState.slots) ? playerState.slots.length : 0;
  }

  function splitHomeGames(games) {
    const list = Array.isArray(games) ? games : [];
    return {
      live: list.filter((game) => game?.status === 'live'),
      others: list.filter((game) => game?.status !== 'live'),
    };
  }

  function containsWholeToken(haystack, token) {
    const clean = String(token || '').trim().toLowerCase();
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack);
  }

  function isGameWatchedInSlots(game, watchedSlots = []) {
    if (!game || !Array.isArray(watchedSlots) || watchedSlots.length === 0) return false;
    const targetId = String(game.gameId || '');
    const awayCode = String(game.awayTeam?.tricode || '');
    const homeCode = String(game.homeTeam?.tricode || '');
    const awayCity = String(game.awayTeam?.city || '');
    const homeCity = String(game.homeTeam?.city || '');

    for (const slot of watchedSlots) {
      if (!slot) continue;
      if (targetId && slot.gameId && String(slot.gameId) === targetId) {
        return true;
      }
      const text = [slot.keywords, slot.label, slot.title]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!text) continue;
      const matchesAway = containsWholeToken(text, awayCode) || containsWholeToken(text, awayCity);
      const matchesHome = containsWholeToken(text, homeCode) || containsWholeToken(text, homeCity);
      if (matchesAway && matchesHome) {
        return true;
      }
    }
    return false;
  }

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = { buildFindKeywords, resolvePlayQueue, isGameWatchedInSlots, countActiveSlots, splitHomeGames };
    }
    return;
  }

  const LEAGUE_LABELS = {
    home: 'Home',
    nba: 'NBA',
    nfl: 'NFL',
    soccer: 'Fútbol',
    ncaam: 'NCAA MBB',
    ncaaw: 'NCAA WBB',
    ncaaf: 'NCAA FB',
    nhl: 'NHL',
    mlb: 'MLB',
    golf: 'Golf',
    mma: 'UFC / MMA',
    tennis: 'Tennis',
    racing: 'F1',
    'big-events': 'Big Events',
  };

  function leagueLabel(league) {
    return LEAGUE_LABELS[String(league || '').toLowerCase()] || String(league || '').toUpperCase();
  }

  const state = {
    league: 'home',
    games: [],
    selectedGameId: null,
    heroGameId: null,
    gridFocused: true,
    multistreamQueue: [],
    drawerLeague: 'nba',
    drawerGames: [],
    refreshTimer: null,
    toastTimer: null,
    lastRenderedLeague: null,
    lastRenderedSnapshot: '',
    isLoading: false,
    isFinding: false,
  };

  const dom = {
    welcomeView: document.getElementById('welcome-view'),
    badge: document.getElementById('scoreboard-badge'),
    title: document.getElementById('scoreboard-title'),
    subtitle: document.getElementById('scoreboard-subtitle'),
    tabHome: document.getElementById('tab-home'),
    tabNba: document.getElementById('tab-nba'),
    tabNfl: document.getElementById('tab-nfl'),
    multistreamWatchBtn: document.getElementById('btn-multistream-watch'),
    menuMusicBtn: document.getElementById('btn-menu-music'),
    refreshBtn: document.getElementById('btn-scoreboard-refresh'),
    settingsBtn: document.getElementById('btn-scoreboard-settings'),
    errorBanner: document.getElementById('scoreboard-error'),
    emptyState: document.getElementById('scoreboard-empty'),
    grid: document.getElementById('games-grid'),
    heroEl: document.getElementById('scoreboard-hero'),
    heroTitle: document.getElementById('hero-title'),
    heroDesc: document.getElementById('hero-desc'),
    heroLeague: document.getElementById('hero-league'),
    heroStatus: document.getElementById('hero-status'),
    heroSeries: document.getElementById('hero-series'),
    heroArt: document.getElementById('hero-art'),
    heroLogoAway: document.getElementById('hero-logo-away'),
    heroLogoHome: document.getElementById('hero-logo-home'),
    heroFallbackAway: document.getElementById('hero-fallback-away'),
    heroFallbackHome: document.getElementById('hero-fallback-home'),
    heroVs: document.getElementById('hero-vs'),
    heroWatchBtn: document.getElementById('btn-hero-watch'),
    heroMultistreamBtn: document.getElementById('btn-hero-multistream'),
    meta: document.getElementById('scoreboard-meta'),
    toast: document.getElementById('scoreboard-toast'),
    drawerEl: document.getElementById('multistream-drawer'),
    drawerSubEl: document.getElementById('ms-drawer-sub'),
    drawerCloseBtn: document.getElementById('btn-close-ms-drawer'),
    drawerTabNba: document.getElementById('drawer-tab-nba'),
    drawerTabNfl: document.getElementById('drawer-tab-nfl'),
    drawerRefreshBtn: document.getElementById('btn-drawer-refresh'),
    drawerErrorEl: document.getElementById('drawer-error'),
    drawerEmptyEl: document.getElementById('drawer-empty'),
    drawerListEl: document.getElementById('drawer-games-list'),
  };

  function isScoreboardVisible() {
    return Boolean(dom.welcomeView && !dom.welcomeView.classList.contains('hidden'));
  }

  function showToast(message, tone = 'info', durationMs = 5000) {
    if (!message) return;
    if (!isScoreboardVisible() && typeof global.WillStreamPlayer?.showNotification === 'function') {
      global.WillStreamPlayer.showNotification(message, durationMs > 0 ? durationMs : 6500);
      return;
    }
    if (!dom.toast) return;
    clearTimeout(state.toastTimer);
    dom.toast.textContent = message;
    dom.toast.className = `scoreboard-toast tone-${tone}`;
    if (durationMs > 0) {
      state.toastTimer = setTimeout(() => {
        dom.toast.classList.add('hidden');
      }, durationMs);
    }
  }

  function formatLocalTipoff(startTimeUTC, fallbackText) {
    if (!startTimeUTC) return fallbackText || 'Scheduled';
    const dt = new Date(startTimeUTC);
    if (Number.isNaN(dt.getTime())) return fallbackText || 'Scheduled';

    const now = new Date();
    const isSameDay =
      dt.getFullYear() === now.getFullYear() &&
      dt.getMonth() === now.getMonth() &&
      dt.getDate() === now.getDate();

    const timeStr = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (isSameDay) {
      return timeStr;
    }
    const dayStr = dt.toLocaleDateString([], { weekday: 'short' });
    return `${dayStr} ${timeStr}`;
  }

  function getDisplayStatus(game) {
    if (game.status === 'upcoming') {
      return formatLocalTipoff(game.startTimeUTC, game.statusLabel);
    }
    return game.statusLabel || (game.status === 'live' ? 'Live' : 'Final');
  }

  function createLogoNode(team) {
    const wrap = document.createElement('div');
    wrap.className = 'team-logo-wrap';

    if (team.logoUrl) {
      const img = document.createElement('img');
      img.className = 'team-logo';
      img.src = team.logoUrl;
      img.alt = `${team.tricode} logo`;
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        wrap.innerHTML = '';
        const span = document.createElement('span');
        span.className = 'team-logo-fallback';
        span.textContent = teamMonogram(team);
        wrap.appendChild(span);
      });
      wrap.appendChild(img);
    } else {
      const span = document.createElement('span');
      span.className = 'team-logo-fallback';
      span.textContent = teamMonogram(team);
      wrap.appendChild(span);
    }
    return wrap;
  }

  function createTeamRow(team, opponent, game) {
    const row = document.createElement('div');
    row.className = 'team-row';

    if (game.status === 'final') {
      if (team.isWinner) row.classList.add('is-winner');
      else if (opponent.isWinner) row.classList.add('is-loser');
    } else if (game.status === 'live' && team.score > opponent.score) {
      row.classList.add('is-leading');
    }

    const info = document.createElement('div');
    info.className = 'team-info';
    info.appendChild(createLogoNode(team));

    const names = document.createElement('div');
    names.className = 'team-names';

    const tricodeEl = document.createElement('div');
    tricodeEl.className = 'team-tricode';
    tricodeEl.textContent = teamCode(team);

    if (team.standingLabel || team.divisionRank) {
      const rankEl = document.createElement('span');
      rankEl.className = `division-rank${team.divisionRank === 1 ? ' is-leader' : ''}`;
      rankEl.textContent = team.standingLabel || `#${team.divisionRank}`;
      if (team.divisionName) {
        rankEl.title = `${rankEl.textContent} in ${team.divisionName}`;
      }
      tricodeEl.appendChild(rankEl);
    }

    if (game.status === 'final' && team.isWinner) {
      const caret = document.createElement('span');
      caret.className = 'winner-caret';
      caret.textContent = '●';
      caret.title = 'Winner';
      tricodeEl.appendChild(caret);
    }

    const subEl = document.createElement('div');
    subEl.className = 'team-sub';
    const teamCity = String(team.city || '').trim();
    const teamName = String(team.name || '').trim();
    const fullName = teamCity && teamName
      ? (teamName.toLowerCase().startsWith(teamCity.toLowerCase()) ? teamName : `${teamCity} ${teamName}`)
      : (teamName || teamCity);
    subEl.textContent = [fullName, team.record].filter(Boolean).join(' • ');

    names.append(tricodeEl, subEl);
    info.appendChild(names);
    row.appendChild(info);

    if (game.status !== 'upcoming') {
      const scoreEl = document.createElement('div');
      scoreEl.className = 'team-score';
      scoreEl.textContent = String(team.score);
      row.appendChild(scoreEl);
    }

    return row;
  }

  function hashHue(text, offset = 0) {
    const value = String(text || 'WillStream');
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
      hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
    }
    return (Math.abs(hash) + offset) % 360;
  }

  function teamShortName(team) {
    if (!team) return 'TBD';
    const name = String(team.name || '').trim();
    if (name) return name;
    return [team.city, team.tricode].filter(Boolean).join(' ').trim() || 'TBD';
  }

  function teamMonogram(team) {
    const raw = String(team?.tricode || team?.name || team?.city || '?').trim();
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length > 1 && raw.length > 4) {
      return words.slice(0, 3).map((word) => word[0]).join('').toUpperCase();
    }
    return raw.slice(0, 4).toUpperCase() || '?';
  }

  function teamCode(team) {
    const raw = String(team?.tricode || team?.name || team?.city || '?').trim();
    if (raw.length <= 5) return raw.toUpperCase();
    return teamMonogram(team);
  }

  function attachTileTilt(tile) {
    let frame = 0;
    tile.addEventListener('pointermove', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const rect = tile.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        tile.style.setProperty('--ry', `${((x - 0.5) * 7).toFixed(2)}deg`);
        tile.style.setProperty('--rx', `${((0.5 - y) * 5).toFixed(2)}deg`);
        tile.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
        tile.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      });
    });
    const reset = () => {
      cancelAnimationFrame(frame);
      tile.style.setProperty('--rx', '0deg');
      tile.style.setProperty('--ry', '0deg');
    };
    tile.addEventListener('pointerleave', reset);
    tile.addEventListener('blur', reset);
  }

  function getFeaturedGame() {
    if (!state.games.length) return null;
    return (
      state.games.find((g) => g.gameId === state.selectedGameId) ||
      state.games.find((g) => g.status === 'live') ||
      state.games[0]
    );
  }

  function renderHero() {
    if (!dom.heroEl) return;
    const game = getFeaturedGame();
    if (!game) {
      dom.heroEl.classList.add('hidden');
      state.heroGameId = null;
      return;
    }

    state.heroGameId = game.gameId;
    dom.heroEl.classList.remove('hidden');
    const league = game.league || state.league;
    const away = game.awayTeam || {};
    const home = game.homeTeam || {};
    const isEvent = Boolean(game.eventOnly);
    dom.heroEl.style.setProperty('--hero-hue-a', String(hashHue(away.tricode || game.eventName || league)));
    dom.heroEl.style.setProperty('--hero-hue-b', String(hashHue(home.tricode || league, 140)));
    dom.heroEl.dataset.status = game.status || 'upcoming';
    dom.heroEl.classList.toggle('hero-event', isEvent);

    dom.heroLeague.textContent = leagueLabel(league).toUpperCase();
    dom.heroStatus.className = `status-pill ${game.status}`;
    dom.heroStatus.textContent = '';
    if (game.status === 'live') {
      const dot = document.createElement('span');
      dot.className = 'live-dot';
      dom.heroStatus.appendChild(dot);
    }
    dom.heroStatus.appendChild(document.createTextNode(getDisplayStatus(game)));
    dom.heroSeries.textContent = game.seriesText || '';

    if (isEvent) {
      dom.heroTitle.textContent = game.eventName || 'Featured Event';
      dom.heroDesc.textContent = [
        game.seriesText,
        game.arena,
        game.status === 'upcoming' && game.startTimeUTC ? getDisplayStatus(game) : '',
      ].filter(Boolean).join(' • ');
    } else {
      dom.heroTitle.textContent = `${teamShortName(away)} vs ${teamShortName(home)}`;
      const detail = [];
      if (game.status === 'live' || game.status === 'final') {
        detail.push(`${teamCode(away) || 'AWY'} ${away.score ?? 0} — ${teamCode(home) || 'HOM'} ${home.score ?? 0}`);
        if (game.statusLabel) detail.push(game.statusLabel);
      } else if (game.startTimeUTC) {
        detail.push(getDisplayStatus(game));
      }
      const records = [away.record, home.record];
      if (records[0] && records[1]) {
        detail.push(`${teamCode(away)} ${away.record} • ${teamCode(home)} ${home.record}`);
      }
      if (game.arena) detail.push(game.arena);
      dom.heroDesc.textContent = detail.join(' • ');
    }

    const showArt = !isEvent;
    dom.heroArt?.classList.toggle('hidden', !showArt);
    const setArt = (img, fallbackEl, team) => {
      const hasLogo = Boolean(team?.logoUrl);
      if (img) {
        if (hasLogo) {
          img.src = team.logoUrl;
          img.classList.remove('hidden');
        } else {
          img.removeAttribute('src');
          img.classList.add('hidden');
        }
      }
      if (fallbackEl) {
        fallbackEl.textContent = hasLogo ? '' : teamMonogram(team);
        fallbackEl.classList.toggle('hidden', hasLogo);
      }
    };
    setArt(dom.heroLogoAway, dom.heroFallbackAway, away);
    setArt(dom.heroLogoHome, dom.heroFallbackHome, home);
    if (dom.heroVs) {
      dom.heroVs.textContent = game.status === 'live' || game.status === 'final'
        ? `${away.score ?? 0}–${home.score ?? 0}`
        : 'VS';
    }

    if (dom.heroWatchBtn) dom.heroWatchBtn.disabled = state.isFinding;
    if (dom.heroMultistreamBtn) {
      const queued = state.multistreamQueue.some((item) => item.gameId === game.gameId);
      dom.heroMultistreamBtn.textContent = queued ? '✓ In Multistream' : '+ Add to Multistream';
      dom.heroMultistreamBtn.classList.toggle('is-queued', queued);
    }
  }

  function buildGameTile(game) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = `game-tile status-${game.status}`;
    tile.dataset.gameId = game.gameId;
    tile.setAttribute('role', 'gridcell');

    const isSelected = state.gridFocused && state.selectedGameId === game.gameId;
    tile.classList.toggle('is-selected', isSelected);
    tile.setAttribute('aria-selected', String(isSelected));

    const header = document.createElement('div');
    header.className = 'tile-header';

    if (state.league === 'home' || game.league) {
      const leagueTag = document.createElement('span');
      leagueTag.className = 'league-tag';
      leagueTag.textContent = leagueLabel(game.league || state.league);
      header.appendChild(leagueTag);
    }

    const pill = document.createElement('span');
    pill.className = `status-pill ${game.status}`;
    if (game.status === 'live') {
      const dot = document.createElement('span');
      dot.className = 'live-dot';
      pill.appendChild(dot);
    }
    pill.appendChild(document.createTextNode(getDisplayStatus(game)));
    header.appendChild(pill);

    if (game.seriesText) {
      const tag = document.createElement('span');
      tag.className = 'series-tag';
      tag.textContent = game.seriesText;
      header.appendChild(tag);
    }

    const queueIdx = state.multistreamQueue.findIndex((item) => item.gameId === game.gameId);
    if (queueIdx >= 0) {
      tile.classList.add('is-queued');
      const qBadge = document.createElement('span');
      qBadge.className = 'queue-badge';
      qBadge.textContent = String(queueIdx + 1);
      qBadge.title = `Multistream slot ${queueIdx + 1}`;
      header.appendChild(qBadge);
    }

    const rows = document.createElement('div');
    rows.className = 'matchup-rows';
    if (game.eventOnly) {
      const title = document.createElement('h3');
      title.textContent = game.eventName;
      rows.appendChild(title);
      if (game.startTimeUTC && game.status === 'upcoming') {
        const date = document.createElement('div');
        date.textContent = new Date(game.startTimeUTC).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        rows.appendChild(date);
      }
    } else {
      rows.appendChild(createTeamRow(game.awayTeam, game.homeTeam, game));
      rows.appendChild(createTeamRow(game.homeTeam, game.awayTeam, game));
    }

    tile.append(header, rows);

    if (game.status === 'upcoming' && game.arena) {
      const footer = document.createElement('div');
      footer.className = 'upcoming-footer';
      footer.textContent = game.arena;
      tile.appendChild(footer);
    }

    const cta = document.createElement('div');
    cta.className = 'tile-cta';
    const ctaPlay = document.createElement('span');
    ctaPlay.className = 'tile-cta-play';
    ctaPlay.setAttribute('aria-hidden', 'true');
    ctaPlay.textContent = '▶';
    const ctaLabel = document.createElement('span');
    ctaLabel.textContent = game.status === 'live' ? 'Watch Live' : (game.eventOnly ? 'Find Stream' : 'Watch Stream');
    cta.append(ctaPlay, ctaLabel);

    const shine = document.createElement('span');
    shine.className = 'tile-shine';
    shine.setAttribute('aria-hidden', 'true');

    tile.append(cta, shine);

    tile.addEventListener('click', () => {
      selectGame(game.gameId, false);
      activateGame(game, tile);
    });

    tile.addEventListener('focus', () => {
      if (state.selectedGameId !== game.gameId) {
        selectGame(game.gameId, false);
      }
    });

    attachTileTilt(tile);
    return tile;
  }

  function buildHomeSection({ key, title, games, emptyText = '', live = false }) {
    const section = document.createElement('section');
    section.className = `home-section home-section-${key}`;
    const heading = document.createElement('div');
    heading.className = 'home-section-heading';
    const titleEl = document.createElement('h2');
    titleEl.className = `home-section-title${live ? ' is-live' : ''}`;
    if (live) titleEl.appendChild(document.createElement('span')).className = 'live-dot';
    titleEl.appendChild(document.createTextNode(title));
    heading.appendChild(titleEl);
    const count = document.createElement('span');
    count.className = 'home-section-count';
    count.textContent = String(games.length);
    heading.appendChild(count);
    section.appendChild(heading);

    if (games.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'home-live-empty';
      empty.textContent = emptyText || 'Nothing here right now.';
      section.appendChild(empty);
      return section;
    }

    const grid = document.createElement('div');
    grid.className = 'home-section-grid';
    for (const game of games) {
      grid.appendChild(buildGameTile(game));
    }

    const viewport = document.createElement('div');
    viewport.className = 'shelf-viewport';
    const leftBtn = document.createElement('button');
    leftBtn.type = 'button';
    leftBtn.className = 'shelf-arrow left';
    leftBtn.setAttribute('aria-label', 'Scroll left');
    leftBtn.tabIndex = -1;
    leftBtn.textContent = '‹';
    const rightBtn = document.createElement('button');
    rightBtn.type = 'button';
    rightBtn.className = 'shelf-arrow right';
    rightBtn.setAttribute('aria-label', 'Scroll right');
    rightBtn.tabIndex = -1;
    rightBtn.textContent = '›';
    leftBtn.hidden = true;
    rightBtn.hidden = true;

    const updateArrows = () => {
      const maxScroll = grid.scrollWidth - grid.clientWidth;
      leftBtn.hidden = grid.scrollLeft <= 8;
      rightBtn.hidden = maxScroll <= 8 || grid.scrollLeft >= maxScroll - 8;
    };
    const pageStep = () => Math.max(280, grid.clientWidth * 0.82);
    leftBtn.addEventListener('click', () => grid.scrollBy({ left: -pageStep(), behavior: 'smooth' }));
    rightBtn.addEventListener('click', () => grid.scrollBy({ left: pageStep(), behavior: 'smooth' }));
    grid.addEventListener('scroll', updateArrows, { passive: true });
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(updateArrows);
      ro.observe(grid);
    }
    viewport.append(leftBtn, grid, rightBtn);
    section.appendChild(viewport);
    requestAnimationFrame(updateArrows);
    setTimeout(updateArrows, 160);
    return section;
  }

  function renderGames() {
    if (!dom.grid) return;
    dom.grid.innerHTML = '';

    if (state.games.length === 0) {
      dom.grid.classList.remove('is-home');
      dom.heroEl?.classList.add('hidden');
      dom.emptyState?.classList.remove('hidden');
      return;
    }

    dom.emptyState?.classList.add('hidden');
    if (!state.selectedGameId || !state.games.some((g) => g.gameId === state.selectedGameId)) {
      state.selectedGameId = state.games[0].gameId;
    }

    if (state.league === 'home') {
      dom.grid.classList.add('is-home');
      const { live: liveGames, others: otherGames } = splitHomeGames(state.games);
      const fragment = document.createDocumentFragment();
      fragment.appendChild(buildHomeSection({
        key: 'live',
        title: 'Live Now',
        games: liveGames,
        emptyText: 'No live events right now.',
        live: true,
      }));
      if (otherGames.length > 0) {
        fragment.appendChild(buildHomeSection({
          key: 'all',
          title: 'All Events Today',
          games: otherGames,
        }));
      }
      dom.grid.appendChild(fragment);
      renderHero();
      return;
    }

    dom.grid.classList.remove('is-home');
    const fragment = document.createDocumentFragment();
    for (const game of state.games) {
      fragment.appendChild(buildGameTile(game));
    }
    dom.grid.appendChild(fragment);
    renderHero();
  }

  function clearTileHighlight() {
    state.gridFocused = false;
    if (!dom.grid) return;
    dom.grid.querySelectorAll('.game-tile').forEach((tile) => {
      tile.classList.remove('is-selected');
      tile.setAttribute('aria-selected', 'false');
    });
  }

  function selectGame(gameId, focusTile = true) {
    state.gridFocused = true;
    state.selectedGameId = gameId;
    if (!dom.grid) return;
    const tiles = dom.grid.querySelectorAll('.game-tile');
    let targetTile = null;

    tiles.forEach((tile) => {
      const match = tile.dataset.gameId === gameId;
      tile.classList.toggle('is-selected', match);
      tile.setAttribute('aria-selected', String(match));
      if (match) targetTile = tile;
    });

    renderHero();

    if (focusTile && targetTile) {
      targetTile.focus({ preventScroll: false });
      targetTile.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function findDirectionalTile(currentTile, direction) {
    if (!dom.grid || !currentTile) return null;
    const tiles = Array.from(dom.grid.querySelectorAll('.game-tile')).filter((tile) => tile !== currentTile);
    const cur = currentTile.getBoundingClientRect();
    if (!cur.width || !cur.height) return null;
    const cx = cur.left + cur.width / 2;
    const cy = cur.top + cur.height / 2;
    const horizontal = direction === 'left' || direction === 'right';
    let best = null;
    let bestScore = Infinity;
    for (const tile of tiles) {
      const r = tile.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;
      const dx = tx - cx;
      const dy = ty - cy;
      if (direction === 'right' && dx <= 12) continue;
      if (direction === 'left' && dx >= -12) continue;
      if (direction === 'down' && dy <= 12) continue;
      if (direction === 'up' && dy >= -12) continue;
      const primary = horizontal ? Math.abs(dx) : Math.abs(dy);
      const cross = horizontal ? Math.abs(dy) : Math.abs(dx);
      if (horizontal && cross > Math.max(60, cur.height * 0.55)) continue;
      const score = primary + cross * 2.4;
      if (score < bestScore) {
        bestScore = score;
        best = tile;
      }
    }
    return best;
  }

  function getExistingActiveCount() {
    return countActiveSlots(global.WillStreamPlayer?.getStreamState?.());
  }

  let lastStreamSlotsSignature = '';

  function getStreamSlotsSignature() {
    const playerState = global.WillStreamPlayer?.getStreamState?.();
    const slots = Array.isArray(playerState?.slots) ? playerState.slots : [];
    return `${playerState?.active ? '1' : '0'}:${slots
      .map((slot) => `${slot.id}:${slot.gameId || ''}:${slot.label || ''}`)
      .join('|')}`;
  }

  function syncStreamState() {
    const signature = getStreamSlotsSignature();
    if (signature === lastStreamSlotsSignature) return;
    lastStreamSlotsSignature = signature;
    updateDrawerLeagueUI();
    if (dom.drawerEl && !dom.drawerEl.classList.contains('hidden')) {
      if (getExistingActiveCount() < 4 && (state.drawerGames || []).length === 0) {
        loadDrawerGames(false);
      } else {
        renderDrawerGames();
      }
    }
  }

  function updateMultistreamUI() {
    const existingCount = getExistingActiveCount();
    const maxSelectable = Math.max(0, 4 - existingCount);
    if (dom.multistreamWatchBtn) {
      const qLen = state.multistreamQueue.length;
      dom.multistreamWatchBtn.classList.toggle('hidden', qLen === 0);
      dom.multistreamWatchBtn.textContent = existingCount > 0 ? `Add (${qLen})` : `Watch (${qLen})`;
      dom.multistreamWatchBtn.disabled = qLen === 0 || maxSelectable === 0;
    }
  }

  function updateQueueBadgesInPlace() {
    if (!dom.grid) return;
    const tiles = dom.grid.querySelectorAll('.game-tile');
    tiles.forEach((tile) => {
      const gameId = tile.dataset.gameId;
      const queueIdx = state.multistreamQueue.findIndex((item) => item.gameId === gameId);
      const header = tile.querySelector('.tile-header');
      const existingBadge = tile.querySelector('.queue-badge');
      if (queueIdx >= 0) {
        tile.classList.add('is-queued');
        if (existingBadge) {
          existingBadge.textContent = String(queueIdx + 1);
          existingBadge.title = `Multistream slot ${queueIdx + 1}`;
        } else if (header) {
          const qBadge = document.createElement('span');
          qBadge.className = 'queue-badge';
          qBadge.textContent = String(queueIdx + 1);
          qBadge.title = `Multistream slot ${queueIdx + 1}`;
          header.appendChild(qBadge);
        }
      } else {
        tile.classList.remove('is-queued');
        if (existingBadge) existingBadge.remove();
      }
    });
  }

  function toggleGameInQueue(game) {
    if (!game) return;
    const existingIdx = state.multistreamQueue.findIndex((item) => item.gameId === game.gameId);
    if (existingIdx >= 0) {
      state.multistreamQueue.splice(existingIdx, 1);
    } else {
      const existingActive = getExistingActiveCount();
      const maxSlots = Math.max(0, 4 - existingActive);
      if (state.multistreamQueue.length >= maxSlots) {
        showToast(`You can select up to ${maxSlots} stream(s) (4 max total).`, 'error', 4000);
        return;
      }
      const keywords = buildFindKeywords(game);
      if (!keywords) {
        showToast('Missing team info for stream search.', 'error');
        return;
      }
      state.multistreamQueue.push({ gameId: game.gameId, keywords, game });
    }
    updateMultistreamUI();
    updateQueueBadgesInPlace();
    renderHero();
  }

  async function launchMultistreamQueue(explicitItems = null) {
    const items = Array.isArray(explicitItems) ? explicitItems : [...state.multistreamQueue];
    if (state.isFinding || items.length === 0) return;
    const playerBridge = global.WillStreamPlayer;
    if (!playerBridge || typeof playerBridge.playMultistreamGames !== 'function') {
      showToast('WillStream player bridge not ready.', 'error');
      return;
    }

    const append = getExistingActiveCount() > 0;
    state.isFinding = true;
    try {
      const result = await playerBridge.playMultistreamGames(items, { append });
      if (!result?.ok) {
        showToast(
          `Failed to start multistream: ${result?.error || 'No playable streams found.'}`,
          'error',
          6500
        );
        return;
      }
      if (result.failures?.length > 0) {
        showToast(
          `Loaded ${result.loadedCount} stream(s). Failed to add to multistream: ${result.failures.join('; ')}`,
          'error',
          6500
        );
      }
      state.multistreamQueue = [];
      updateMultistreamUI();
      updateQueueBadgesInPlace();
    } catch (err) {
      showToast(`Failed to launch multistream: ${err.message || String(err)}`, 'error', 6500);
    } finally {
      state.isFinding = false;
    }
  }

  async function activateGame(game, tileEl = null) {
    if (!game || state.isFinding) return;

    const existingActive = getExistingActiveCount();
    const maxSlots = Math.max(0, 4 - existingActive);
    const resolved = resolvePlayQueue(state.multistreamQueue, game, maxSlots);
    if (resolved) {
      if (resolved.overflow) {
        showToast(`Max ${maxSlots} stream(s) already selected. Press Enter on a marked card or unmark one with M.`, 'error', 4500);
        return;
      }
      await launchMultistreamQueue(resolved);
      return;
    }

    const keywords = buildFindKeywords(game);
    if (!keywords) {
      showToast('Missing team info for stream search.', 'error');
      return;
    }

    const playerBridge = global.WillStreamPlayer;
    if (!playerBridge || typeof playerBridge.playKeywords !== 'function') {
      showToast('WillStream player bridge not ready.', 'error');
      return;
    }

    const append = getExistingActiveCount() > 0;
    const targetEl = tileEl || dom.grid?.querySelector(`.game-tile[data-game-id="${CSS.escape(game.gameId)}"]`);
    state.isFinding = true;
    if (targetEl) {
      targetEl.classList.add('is-sending');
      targetEl.setAttribute('aria-busy', 'true');
    }

    try {
      const result = await playerBridge.playKeywords(keywords, game, { append });
      if (!result?.ok) {
        showToast(result?.error || 'No playable streams found.', 'error', 6500);
        return;
      }
    } catch (err) {
      showToast(`Failed to find stream: ${err.message || String(err)}`, 'error', 6500);
    } finally {
      state.isFinding = false;
      if (targetEl) {
        targetEl.classList.remove('is-sending');
        targetEl.removeAttribute('aria-busy');
      }
    }
  }

  function getGridColumnCount() {
    if (!dom.grid) return 1;
    const tiles = Array.from(dom.grid.querySelectorAll('.game-tile'));
    if (tiles.length <= 1) return 1;
    const firstTop = tiles[0].getBoundingClientRect().top;
    let cols = 0;
    for (const tile of tiles) {
      if (Math.abs(tile.getBoundingClientRect().top - firstTop) < 8) {
        cols += 1;
      } else {
        break;
      }
    }
    return Math.max(1, cols);
  }

  function getToolbarControls() {
    return [
      dom.tabNba,
      dom.tabNfl,
      document.getElementById('tab-big-events'),
      document.getElementById('other-sport'),
      dom.multistreamWatchBtn,
      dom.menuMusicBtn,
      dom.refreshBtn,
      dom.settingsBtn,
    ].filter((el) => el && !el.classList.contains('hidden') && !el.disabled);
  }

  function focusClosestToolbarControl(fromTileEl) {
    const controls = getToolbarControls();
    if (controls.length === 0) return false;
    clearTileHighlight();
    if (!fromTileEl) {
      const fallback = state.league === 'nfl' ? dom.tabNfl : dom.tabNba;
      (fallback || controls[0]).focus();
      return true;
    }

    const tileRect = fromTileEl.getBoundingClientRect();
    const tileCenterX = tileRect.left + tileRect.width / 2;
    let best = controls[0];
    let bestDist = Infinity;
    for (const ctrl of controls) {
      const r = ctrl.getBoundingClientRect();
      const center = r.left + r.width / 2;
      const dist = Math.abs(center - tileCenterX);
      if (dist < bestDist) {
        bestDist = dist;
        best = ctrl;
      }
    }
    best.focus();
    return true;
  }

  function handleKeyNavigation(e) {
    if (!isScoreboardVisible()) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === '1') {
      e.preventDefault();
      switchLeague('nba');
      return;
    }
    if (e.key === '2') {
      e.preventDefault();
      switchLeague('nfl');
      return;
    }
    if ((e.key === 'h' || e.key === 'H') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      switchLeague('home');
      return;
    }
    if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      global.WillStreamPlayer?.openSettings?.();
      return;
    }
    if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      loadScoreboard(false);
      return;
    }

    const toolbarControls = getToolbarControls();
    const toolbarIdx = toolbarControls.indexOf(document.activeElement);
    if (toolbarIdx >= 0) {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        toolbarControls[Math.min(toolbarControls.length - 1, toolbarIdx + 1)].focus();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        toolbarControls[Math.max(0, toolbarIdx - 1)].focus();
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        toolbarControls[0].focus();
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        toolbarControls[toolbarControls.length - 1].focus();
        return;
      }
      if (e.key === 'ArrowDown' && state.games.length > 0) {
        e.preventDefault();
        const targetId = state.selectedGameId || state.games[0].gameId;
        selectGame(targetId, true);
        return;
      }
      if (e.key === 'Enter' || e.key === 'NumpadEnter' || e.key === ' ') {
        return;
      }
      if (e.key === 'Select' || e.key === 'Execute') {
        e.preventDefault();
        document.activeElement?.click?.();
        return;
      }
    }

    const total = state.games.length;
    if (total === 0) {
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        focusClosestToolbarControl(null);
      }
      return;
    }

    const currentIndex = Math.max(
      0,
      state.games.findIndex((g) => g.gameId === state.selectedGameId)
    );
    if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      toggleGameInQueue(state.games[currentIndex]);
      return;
    }

    const cols = getGridColumnCount();
    let nextIndex = currentIndex;

    const currentTile = dom.grid?.querySelector(
      `.game-tile[data-game-id="${CSS.escape(state.games[currentIndex].gameId)}"]`
    );
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const direction = e.key === 'ArrowRight' ? 'right' : e.key === 'ArrowLeft' ? 'left' : e.key === 'ArrowDown' ? 'down' : 'up';
      const directional = findDirectionalTile(currentTile, direction);
      if (directional) {
        selectGame(directional.dataset.gameId, true);
      } else if (direction === 'up') {
        focusClosestToolbarControl(currentTile);
      }
      return;
    }

    switch (e.key) {
      case 'PageDown':
        nextIndex = Math.min(total - 1, currentIndex + cols * 2);
        break;
      case 'PageUp':
        nextIndex = Math.max(0, currentIndex - cols * 2);
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = total - 1;
        break;
      case 'w':
      case 'W':
        e.preventDefault();
        activateGame(state.games[currentIndex]);
        return;
      case 'Enter':
      case 'NumpadEnter':
      case 'Select':
      case 'Execute':
      case ' ':
        if (document.activeElement?.tagName !== 'BUTTON' || document.activeElement.classList.contains('game-tile')) {
          e.preventDefault();
          activateGame(state.games[currentIndex]);
        } else {
          e.preventDefault();
          document.activeElement.click();
        }
        return;
      default:
        return;
    }

    e.preventDefault();
    selectGame(state.games[nextIndex].gameId, true);
  }

  function updateSummaryText(payload) {
    const games = payload.games || [];
    const liveCount = games.filter((g) => g.status === 'live').length;
    const finalCount = games.filter((g) => g.status === 'final').length;
    const upcomingCount = games.filter((g) => g.status === 'upcoming').length;

    const parts = [`${games.length} game${games.length === 1 ? '' : 's'}`];
    if (liveCount) parts.push(`${liveCount} live`);
    if (upcomingCount) parts.push(`${upcomingCount} upcoming`);
    if (finalCount) parts.push(`${finalCount} final`);

    if (dom.subtitle) {
      dom.subtitle.textContent = `${payload.gameDate} • ${parts.join(' • ')}`;
    }

    if (dom.meta) {
      const updatedTime = new Date(payload.updatedAt).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      });
      dom.meta.textContent = `Source: ${payload.source} • Updated ${updatedTime}`;
    }
  }

  function updateLeagueUI(league) {
    const isNfl = league === 'nfl';
    const isHome = league === 'home';
    const label = {
      home: 'Home',
      ncaam: "NCAA Men's Basketball",
      ncaaw: "NCAA Women's Basketball",
      ncaaf: 'NCAA Football',
    }[league] || leagueLabel(league);
    if (dom.badge) {
      dom.badge.textContent = isHome ? 'HOME' : (league.startsWith('ncaa') ? 'NCAA' : label.toUpperCase());
      dom.badge.classList.toggle('is-nfl', isNfl);
    }
    if (dom.title) {
      dom.title.textContent = isHome ? "Today's Events" : label + ' Scoreboard';
    }
    if (dom.tabHome) {
      dom.tabHome.classList.toggle('is-active', isHome);
      dom.tabHome.setAttribute('aria-selected', String(isHome));
    }
    if (dom.tabNba) {
      dom.tabNba.classList.toggle('is-active', league === 'nba');
      dom.tabNba.setAttribute('aria-selected', String(league === 'nba'));
    }
    if (dom.tabNfl) {
      dom.tabNfl.classList.toggle('is-active', isNfl);
      dom.tabNfl.setAttribute('aria-selected', String(isNfl));
    }
    const more = document.getElementById('other-sport');
    if (more) more.value = ['home', 'nba', 'nfl', 'big-events'].includes(league) ? '' : league;
    const bigEvents = document.getElementById('tab-big-events');
    bigEvents?.classList.toggle('is-active', league === 'big-events');
    bigEvents?.setAttribute('aria-selected', String(league === 'big-events'));
  }

  function scheduleNextRefresh() {
    clearTimeout(state.refreshTimer);
    const hasLive = state.games.some((g) => g.status === 'live');
    const delay = hasLive ? REFRESH_LIVE_MS : REFRESH_IDLE_MS;
    state.refreshTimer = setTimeout(() => {
      if (isScoreboardVisible()) {
        loadScoreboard(true);
      } else {
        scheduleNextRefresh();
      }
    }, delay);
  }

  async function loadScoreboard(isAutoRefresh = false) {
    if (!global.willstream?.getScoreboard) return;
    if (state.isLoading && isAutoRefresh) return;
    state.isLoading = true;
    const requestedLeague = state.league;

    if (!isAutoRefresh && dom.refreshBtn) {
      dom.refreshBtn.textContent = 'Loading...';
      if (dom.subtitle) {
        dom.subtitle.textContent = requestedLeague === 'home'
          ? "Loading today's events..."
          : `Loading ${leagueLabel(requestedLeague)} games...`;
      }
    }

    try {
      const payload = await global.willstream.getScoreboard({
        league: requestedLeague,
        forceRefresh: !isAutoRefresh,
      });
      if (!payload?.ok) {
        throw new Error(payload?.error || 'Failed to load scoreboard.');
      }
      if (state.league !== requestedLeague) return;

      dom.errorBanner?.classList.add('hidden');
      const nextGames = (payload.games || []).map((g) => ({ ...g, league: g.league || requestedLeague }));
      const nextSnapshot = JSON.stringify(nextGames);
      const gamesUnchanged = (
        isAutoRefresh
        && state.lastRenderedLeague === requestedLeague
        && state.lastRenderedSnapshot === nextSnapshot
      );
      if (!gamesUnchanged) {
        state.games = nextGames;
        state.lastRenderedLeague = requestedLeague;
        state.lastRenderedSnapshot = nextSnapshot;
        renderGames();
        updateSummaryText(payload);
      }
    } catch (err) {
      if (state.league !== requestedLeague) return;
      if (dom.errorBanner) {
        dom.errorBanner.textContent = requestedLeague === 'home'
          ? `Could not load today's events: ${err.message}`
          : `Could not load ${leagueLabel(requestedLeague)} scores: ${err.message}`;
        dom.errorBanner.classList.remove('hidden');
      }
    } finally {
      state.isLoading = false;
      if (dom.refreshBtn) {
        dom.refreshBtn.textContent = 'Refresh';
      }
      scheduleNextRefresh();
    }
  }

  function switchLeague(league) {
    const next = league;
    if (state.league === next) return;
    state.league = next;
    state.selectedGameId = null;
    updateLeagueUI(next);
    loadScoreboard(false);
  }

  function updateDrawerLeagueUI() {
    const isNfl = state.drawerLeague === 'nfl';
    dom.drawerTabNba?.classList.toggle('is-active', state.drawerLeague === 'nba');
    dom.drawerTabNba?.setAttribute('aria-selected', String(state.drawerLeague === 'nba'));
    dom.drawerTabNfl?.classList.toggle('is-active', isNfl);
    dom.drawerTabNfl?.setAttribute('aria-selected', String(isNfl));
    const more = document.getElementById('drawer-other-sport');
    if (more) more.value = ['nba', 'nfl'].includes(state.drawerLeague) ? '' : state.drawerLeague;

    const playerState = global.WillStreamPlayer?.getStreamState?.();
    const activeCount = Array.isArray(playerState?.slots) ? playerState.slots.length : 0;
    if (dom.drawerSubEl) {
      dom.drawerSubEl.textContent = `${activeCount}/4 active — pick a game to add`;
    }
  }

  async function addGameFromDrawer(game) {
    if (!game || state.isFinding) return;
    if (getExistingActiveCount() >= 4) {
      showToast('Multistream is full (4/4). Close a stream before adding another.', 'error', 4500);
      return;
    }
    const matchup =
      game.awayTeam?.tricode && game.homeTeam?.tricode
        ? `${game.awayTeam.tricode} @ ${game.homeTeam.tricode}`
        : 'game';
    const keywords = buildFindKeywords(game);
    if (!keywords) {
      showToast(`Missing team info for ${matchup}.`, 'error', 5000);
      return;
    }
    const playerBridge = global.WillStreamPlayer;
    if (!playerBridge || typeof playerBridge.playKeywords !== 'function') {
      showToast('WillStream player bridge not ready.', 'error', 5000);
      return;
    }

    state.isFinding = true;
    try {
      const result = await playerBridge.playKeywords(keywords, game, { append: true });
      if (!result?.ok) {
        showToast(
          `Failed to add ${matchup} to multistream: ${result?.error || 'No playable streams found.'}`,
          'error',
          6500
        );
      }
    } catch (err) {
      showToast(
        `Failed to add ${matchup} to multistream: ${err.message || String(err)}`,
        'error',
        6500
      );
    } finally {
      state.isFinding = false;
    }
  }

  function renderDrawerGames() {
    if (!dom.drawerListEl) return;
    dom.drawerListEl.innerHTML = '';
    const activeSlots = global.WillStreamPlayer?.getStreamState?.()?.slots || [];
    if (activeSlots.length >= 4) {
      if (dom.drawerEmptyEl) {
        dom.drawerEmptyEl.textContent = 'Multistream is full (4/4). Close a stream to add another game.';
        dom.drawerEmptyEl.classList.remove('hidden');
      }
      return;
    }
    const games = (state.drawerGames || []).filter((g) => !isGameWatchedInSlots(g, activeSlots));
    if (games.length === 0) {
      if (dom.drawerEmptyEl) {
        dom.drawerEmptyEl.textContent =
          (state.drawerGames || []).length > 0
            ? 'All available games in this league are already playing.'
            : 'No games scheduled today.';
        dom.drawerEmptyEl.classList.remove('hidden');
      }
      return;
    }
    dom.drawerEmptyEl?.classList.add('hidden');

    const frag = document.createDocumentFragment();
    for (const game of games) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ms-drawer-card status-${game.status}`;
      btn.setAttribute('role', 'listitem');

      const top = document.createElement('div');
      top.className = 'ms-drawer-card-top';
      const status = document.createElement('span');
      status.className = `status-pill ${game.status}`;
      status.textContent = getDisplayStatus(game);
      top.appendChild(status);

      const addTag = document.createElement('span');
      addTag.className = 'ms-drawer-add';
      addTag.textContent = '+ Add';
      top.appendChild(addTag);

      const matchup = document.createElement('div');
      matchup.className = 'ms-drawer-matchup';

      const makeRow = (team) => {
        const row = document.createElement('div');
        row.className = 'ms-drawer-team';
        const left = document.createElement('div');
        left.className = 'ms-drawer-team-left';
        if (team.logoUrl) {
          const img = document.createElement('img');
          img.src = team.logoUrl;
          img.alt = team.tricode;
          img.className = 'ms-drawer-logo';
          left.appendChild(img);
        }
        const code = document.createElement('strong');
        code.textContent = teamCode(team);
        left.appendChild(code);

        if (team.standingLabel || team.divisionRank) {
          const rank = document.createElement('span');
          rank.className = `division-rank${team.divisionRank === 1 ? ' is-leader' : ''}`;
          rank.textContent = team.standingLabel || `#${team.divisionRank}`;
          left.appendChild(rank);
        }

        row.appendChild(left);
        if (game.status !== 'upcoming') {
          const sc = document.createElement('span');
          sc.className = 'ms-drawer-score';
          sc.textContent = String(team.score);
          row.appendChild(sc);
        }
        return row;
      };

      if (game.eventOnly) matchup.textContent = game.eventName;
      else matchup.append(makeRow(game.awayTeam), makeRow(game.homeTeam));
      btn.append(top, matchup);
      btn.addEventListener('click', () => addGameFromDrawer(game));
      frag.appendChild(btn);
    }
    dom.drawerListEl.appendChild(frag);
  }

  async function loadDrawerGames(forceRefresh = false) {
    if (!global.willstream?.getScoreboard) return;
    const requestedDrawerLeague = state.drawerLeague;
    if (dom.drawerRefreshBtn) {
      dom.drawerRefreshBtn.textContent = 'Loading...';
      dom.drawerRefreshBtn.disabled = true;
    }
    try {
      const payload = await global.willstream.getScoreboard({
        league: requestedDrawerLeague,
        forceRefresh,
      });
      if (!payload?.ok) {
        throw new Error(payload?.error || 'Failed to load games.');
      }
      dom.drawerErrorEl?.classList.add('hidden');
      if (requestedDrawerLeague !== state.drawerLeague) return;
      state.drawerGames = (payload.games || []).map((g) => ({ ...g, league: g.league || requestedDrawerLeague }));
      renderDrawerGames();
    } catch (err) {
      if (dom.drawerErrorEl) {
        dom.drawerErrorEl.textContent = err.message;
        dom.drawerErrorEl.classList.remove('hidden');
      }
    } finally {
      if (dom.drawerRefreshBtn) {
        dom.drawerRefreshBtn.textContent = 'Refresh';
        dom.drawerRefreshBtn.disabled = false;
      }
    }
  }

  function openMultistreamDrawer() {
    const playerState = global.WillStreamPlayer?.getStreamState?.() || {};
    const focusedSlot = (Array.isArray(playerState.slots) ? playerState.slots : []).find((slot) => slot.isFocused);
    const focusedLeague = String(focusedSlot?.league || '').toLowerCase();
    if (focusedLeague === 'nba' || focusedLeague === 'nfl') {
      state.drawerLeague = focusedLeague;
    }
    lastStreamSlotsSignature = getStreamSlotsSignature();
    updateDrawerLeagueUI();
    if (getExistingActiveCount() >= 4) {
      dom.drawerErrorEl?.classList.add('hidden');
      renderDrawerGames();
      return;
    }
    loadDrawerGames(true);
  }

  function init() {
    document.getElementById('tab-big-events')?.addEventListener('click', () => switchLeague('big-events'));
    document.getElementById('other-sport')?.addEventListener('change', e => { if (e.target.value) switchLeague(e.target.value); });
    document.getElementById('drawer-other-sport')?.addEventListener('change', e => {
      if (!e.target.value) return;
      state.drawerLeague = e.target.value;
      updateDrawerLeagueUI();
      loadDrawerGames(false);
    });
    dom.tabHome?.addEventListener('click', () => switchLeague('home'));
    dom.tabNba?.addEventListener('click', () => switchLeague('nba'));
    dom.tabNfl?.addEventListener('click', () => switchLeague('nfl'));
    dom.multistreamWatchBtn?.addEventListener('click', () => launchMultistreamQueue());
    dom.settingsBtn?.addEventListener('click', () => {
      global.WillStreamPlayer?.openSettings?.();
    });
    dom.refreshBtn?.addEventListener('click', () => loadScoreboard(false));
    dom.heroWatchBtn?.addEventListener('click', () => {
      const game = state.games.find((g) => g.gameId === state.heroGameId) || getFeaturedGame();
      if (!game) return;
      const tileEl = dom.grid?.querySelector(`.game-tile[data-game-id="${CSS.escape(game.gameId)}"]`);
      selectGame(game.gameId, false);
      activateGame(game, tileEl);
    });
    dom.heroMultistreamBtn?.addEventListener('click', () => {
      const game = state.games.find((g) => g.gameId === state.heroGameId) || getFeaturedGame();
      if (game) toggleGameInQueue(game);
    });

    dom.drawerCloseBtn?.addEventListener('click', () => {
      global.WillStreamPlayer?.closeMultistreamDrawer?.();
    });
    dom.drawerTabNba?.addEventListener('click', () => {
      state.drawerLeague = 'nba';
      updateDrawerLeagueUI();
      loadDrawerGames(false);
    });
    dom.drawerTabNfl?.addEventListener('click', () => {
      state.drawerLeague = 'nfl';
      updateDrawerLeagueUI();
      loadDrawerGames(false);
    });
    dom.drawerRefreshBtn?.addEventListener('click', () => loadDrawerGames(true));

    document.addEventListener('focusin', (e) => {
      if (isScoreboardVisible() && e.target && !e.target.closest?.('#games-grid')) {
        clearTileHighlight();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dom.drawerEl && !dom.drawerEl.classList.contains('hidden')) {
        global.WillStreamPlayer?.closeMultistreamDrawer?.();
        return;
      }
      handleKeyNavigation(e);
    });

    updateLeagueUI(state.league);
    updateMultistreamUI();
    loadScoreboard(false);
  }

  global.WillStreamScoreboard = {
    buildFindKeywords,
    resolvePlayQueue,
    isGameWatchedInSlots,
    countActiveSlots,
    showToast,
    openMultistreamDrawer,
    syncStreamState,
    activateFocused() {
      const target = state.games.find((g) => g.gameId === state.selectedGameId) || state.games[0];
      if (target) return activateGame(target);
    },
    focusToolbarTop() {
      focusClosestToolbarControl(null);
    },
    toggleLeague() {
      switchLeague(state.league === 'nba' ? 'nfl' : 'nba');
    },
    refresh() {
      return loadScoreboard(false);
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { buildFindKeywords, resolvePlayQueue, isGameWatchedInSlots, countActiveSlots, splitHomeGames };
  }

  init();
})(typeof window !== 'undefined' ? window : globalThis);
