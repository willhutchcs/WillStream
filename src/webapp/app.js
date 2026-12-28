'use strict';

(() => {
  const TOKEN_KEY = 'willstream.web.token';
  const LEAGUE_KEY = 'willstream.web.league';
  const LEAGUES = [
    { id: 'home', label: 'Home', title: "Today's Sports", description: 'Live now and all events today' },
    { id: 'nba', label: 'NBA', title: 'NBA Scoreboard', description: 'Live scores and schedules' },
    { id: 'nfl', label: 'NFL', title: 'NFL Scoreboard', description: 'Live scores and schedules' },
    { id: 'soccer', label: 'Fútbol', title: 'Soccer / Fútbol', description: 'Live matches and fixtures' },
    { id: 'ncaam', label: 'NCAA M', title: "NCAA Men's Basketball", description: 'College basketball scores' },
    { id: 'ncaaw', label: 'NCAA W', title: "NCAA Women's Basketball", description: 'College basketball scores' },
    { id: 'ncaaf', label: 'NCAA FB', title: 'NCAA Football', description: 'College football scores' },
    { id: 'nhl', label: 'NHL', title: 'NHL Scoreboard', description: 'Live scores and schedules' },
    { id: 'mlb', label: 'MLB', title: 'MLB Scoreboard', description: 'Live scores and schedules' },
    { id: 'golf', label: 'Golf', title: 'Golf', description: 'PGA, LPGA, and European tours' },
    { id: 'mma', label: 'UFC / MMA', title: 'UFC / MMA', description: 'Fight cards and live events' },
    { id: 'tennis', label: 'Tennis', title: 'Tennis', description: 'ATP and WTA matches' },
    { id: 'racing', label: 'F1', title: 'Formula 1', description: 'Race weekends and live sessions' },
    { id: 'big-events', label: 'Big Events', title: 'Big Events', description: 'Featured championship and major events' },
  ];

  class AuthError extends Error {}

  const els = {
    connection: document.getElementById('connection'),
    connectionDot: document.getElementById('connection-dot'),
    serverStatus: document.getElementById('server-status'),
    btnToken: document.getElementById('btn-token'),
    btnRefresh: document.getElementById('btn-refresh'),
    leagueTitle: document.getElementById('league-title'),
    leagueSubtitle: document.getElementById('league-subtitle'),
    scoreboardDate: document.getElementById('scoreboard-date'),
    scoreboardUpdated: document.getElementById('scoreboard-updated'),
    leagueTabs: document.getElementById('league-tabs'),
    searchForm: document.getElementById('search-form'),
    searchInput: document.getElementById('search-input'),
    errorBanner: document.getElementById('error-banner'),
    loadingState: document.getElementById('loading-state'),
    loadingText: document.getElementById('loading-text'),
    emptyState: document.getElementById('empty-state'),
    gamesGrid: document.getElementById('games-grid'),
    toast: document.getElementById('toast'),
    playerOverlay: document.getElementById('player-overlay'),
    playerTitle: document.getElementById('player-title'),
    playerStatus: document.getElementById('player-status'),
    qualitySelect: document.getElementById('quality-select'),
    btnPlayerRetry: document.getElementById('btn-player-retry'),
    btnPlayerClose: document.getElementById('btn-player-close'),
    playerVideo: document.getElementById('player-video'),
    playerMessage: document.getElementById('player-message'),
    playerSpinner: document.getElementById('player-spinner'),
    playerMessageText: document.getElementById('player-message-text'),
    candidateList: document.getElementById('candidate-list'),
    tokenModal: document.getElementById('token-modal'),
    tokenForm: document.getElementById('token-form'),
    tokenMessage: document.getElementById('token-message'),
    tokenInput: document.getElementById('token-input'),
    pairingFields: document.getElementById('pairing-fields'),
    tokenFields: document.getElementById('token-fields'),
    pairingCodeInput: document.getElementById('pairing-code-input'),
    deviceNameInput: document.getElementById('device-name-input'),
    btnAuthPrimary: document.getElementById('btn-auth-primary'),
    btnAuthModeToggle: document.getElementById('btn-auth-mode-toggle'),
    btnTokenClear: document.getElementById('btn-token-clear'),
    btnTokenCancel: document.getElementById('btn-token-cancel'),
    featureHero: document.getElementById('feature-hero'),
    featureLeague: document.getElementById('feature-league'),
    featureStatus: document.getElementById('feature-status'),
    featureSeries: document.getElementById('feature-series'),
    featureTitle: document.getElementById('feature-title'),
    featureDetail: document.getElementById('feature-detail'),
    featureArt: document.getElementById('feature-art'),
    featureAwayLogo: document.getElementById('feature-away-logo'),
    featureAwayFallback: document.getElementById('feature-away-fallback'),
    featureVs: document.getElementById('feature-vs'),
    featureHomeLogo: document.getElementById('feature-home-logo'),
    featureHomeFallback: document.getElementById('feature-home-fallback'),
    btnFeatureWatch: document.getElementById('btn-feature-watch'),
  };

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }

  function storageSet(key, value) {
    try {
      if (value) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    } catch {
      // Ignore private-mode storage failures
    }
  }

  function consumeTokenFromUrl() {
    try {
      const url = new URL(window.location.href);
      const token = url.searchParams.get('token');
      if (!token) return '';
      storageSet(TOKEN_KEY, token);
      url.searchParams.delete('token');
      const query = url.searchParams.toString();
      window.history.replaceState({}, '', `${url.pathname}${query ? `?${query}` : ''}${url.hash}`);
      return token;
    } catch {
      return '';
    }
  }

  const initialStoredLeague = storageGet(LEAGUE_KEY);
  const state = {
    token: consumeTokenFromUrl() || storageGet(TOKEN_KEY),
    league: LEAGUES.some((league) => league.id === initialStoredLeague) ? initialStoredLeague : 'home',
    games: [],
    selectedGameId: '',
    loading: false,
    scoreSeq: 0,
    scoreError: '',
    authLocked: false,
    health: null,
    refreshTimer: null,
    toastTimer: null,
    events: null,
    eventSeq: 0,
    lastClutchKey: '',
    authOptions: { pairingRequired: false, tokenRequired: false },
    authMode: 'token',
    authMessage: '',
    player: {
      resolveSeq: 0,
      attempt: 0,
      candidates: [],
      currentCandidate: null,
      hls: null,
      dash: null,
      sessions: [],
      lastRequest: null,
      failedCandidates: new Set(),
    },
  };

  function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function showToast(message, tone = 'info', durationMs = 4500) {
    if (!message || !els.toast) return;
    clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.className = `toast${tone && tone !== 'info' ? ` tone-${tone}` : ''}`;
    els.toast.classList.remove('hidden');
    if (durationMs > 0) {
      state.toastTimer = setTimeout(() => els.toast.classList.add('hidden'), durationMs);
    }
  }

  function showErrorBanner(message) {
    state.scoreError = message || '';
    if (!els.errorBanner) return;
    if (!message) {
      els.errorBanner.classList.add('hidden');
      els.errorBanner.textContent = '';
      return;
    }
    els.errorBanner.textContent = message;
    els.errorBanner.classList.remove('hidden');
  }

  function setConnection(mode, text) {
    if (!els.connection) return;
    els.connection.classList.remove('is-online', 'is-offline');
    if (mode === 'online') els.connection.classList.add('is-online');
    if (mode === 'offline') els.connection.classList.add('is-offline');
    els.serverStatus.textContent = text;
    els.connection.title = text;
  }

  function updateTokenButton() {
    if (!els.btnToken) return;
    els.btnToken.classList.toggle('is-active', Boolean(state.token));
    els.btnToken.textContent = state.token ? 'Device Paired' : 'Connect';
    els.btnToken.title = state.token
      ? 'This browser is paired/authenticated. Click to manage credentials.'
      : 'Pair this browser or enter an access token';
  }

  function renderAuthModal() {
    if (!els.tokenModal) return;
    const options = state.authOptions || {};
    const mode = state.authMode === 'pairing' && options.pairingRequired ? 'pairing' : 'token';
    state.authMode = mode;
    const pairing = mode === 'pairing';
    els.pairingFields?.classList.toggle('hidden', !pairing);
    els.tokenFields?.classList.toggle('hidden', pairing);
    if (els.btnAuthPrimary) els.btnAuthPrimary.textContent = pairing ? 'Pair & Connect' : 'Connect';
    const canToggle = Boolean(options.pairingRequired && options.tokenRequired);
    els.btnAuthModeToggle?.classList.toggle('hidden', !canToggle);
    if (els.btnAuthModeToggle) {
      els.btnAuthModeToggle.textContent = pairing ? 'Use access token instead' : 'Use pairing code instead';
    }
    const defaultMessage = pairing
      ? 'Enter a pairing code from WillStream Settings → Server → Device Pairing.'
      : 'Enter the access token configured in WillStream Settings → Server → Web App.';
    els.tokenMessage.textContent = state.authMessage || defaultMessage;
    if (pairing && els.pairingCodeInput) {
      els.pairingCodeInput.value = els.pairingCodeInput.value || '';
    }
    if (!pairing && els.tokenInput) {
      els.tokenInput.value = state.token || '';
    }
  }

  async function loadAuthOptionsPublic() {
    try {
      const res = await fetch('/api/auth/options', { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok) return data;
      }
    } catch {
      // Fall back to generic token mode when the server is unreachable.
    }
    return { pairingRequired: false, tokenRequired: true };
  }

  function showTokenModal(message) {
    if (!els.tokenModal) return;
    els.tokenModal.classList.remove('hidden');
    state.authMessage = message && !/Unauthorized/i.test(message) ? message : '';
    renderAuthModal();
    loadAuthOptionsPublic().then((options) => {
      state.authOptions = options;
      state.authMode = options.pairingRequired ? 'pairing' : 'token';
      if (!els.tokenModal || els.tokenModal.classList.contains('hidden')) return;
      renderAuthModal();
      setTimeout(() => {
        try {
          const field = state.authMode === 'pairing' ? els.pairingCodeInput : els.tokenInput;
          field?.focus();
          field?.select?.();
        } catch {
          // Ignore focus failures
        }
      }, 20);
    });
  }

  function hideTokenModal() {
    els.tokenModal?.classList.add('hidden');
  }

  function closeEvents() {
    state.eventSeq += 1;
    if (state.events) {
      try {
        state.events.close();
      } catch {
        // Ignore close failures
      }
      state.events = null;
    }
  }

  function handleAuthRequired(message) {
    state.authLocked = true;
    updateTokenButton();
    setConnection('offline', 'Pairing or token required');
    closeEvents();
    showTokenModal(message || 'Connect this browser to continue.');
  }

  async function apiRequest(path, options = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    let body = options.body;
    if (body && typeof body === 'object' && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, { ...options, headers, body });
    } catch {
      throw new Error('Cannot reach the WillStream server. Check that the Web App is still running.');
    }
    let data = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { ok: false, error: text.slice(0, 300) };
      }
    }
    if (res.status === 401) {
      const message = data?.error || 'Access token required.';
      handleAuthRequired(message);
      throw new AuthError(message);
    }
    if (!res.ok || data?.ok === false) {
      const error = new Error(data?.error || `Request failed (HTTP ${res.status})`);
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data || {};
  }

  function leagueById(id) {
    return LEAGUES.find((league) => league.id === id) || LEAGUES[0];
  }

  function leagueLabel(id) {
    return leagueById(id).label;
  }

  function applyServerUiPreferences(health) {
    const showPictures = health?.loadingSpinnerPicturesEnabled !== false;
    document.documentElement.dataset.spinnerPictures = showPictures ? 'on' : 'off';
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

  function teamShortName(team) {
    const name = String(team?.name || '').trim();
    if (name) return name;
    return [team?.city, team?.tricode].filter(Boolean).join(' ').trim() || 'TBD';
  }

  function hueFor(text, offset = 0) {
    const value = String(text || 'WillStream');
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
      hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
    }
    return (Math.abs(hash) + offset) % 360;
  }

  function getFeaturedGame() {
    if (!state.games.length) return null;
    return (
      state.games.find((game) => game.gameId === state.selectedGameId)
      || state.games.find((game) => game.status === 'live')
      || state.games[0]
    );
  }

  function renderFeatureHero() {
    if (!els.featureHero) return;
    const game = getFeaturedGame();
    if (!game) {
      els.featureHero.classList.add('hidden');
      return;
    }
    els.featureHero.classList.remove('hidden');
    const away = game.awayTeam || {};
    const home = game.homeTeam || {};
    const isEvent = Boolean(game.eventOnly);
    const league = game.league || state.league;
    els.featureHero.style.setProperty('--hero-hue-a', String(hueFor(away.tricode || game.eventName || league)));
    els.featureHero.style.setProperty('--hero-hue-b', String(hueFor(home.tricode || league, 140)));
    els.featureHero.dataset.status = game.status || 'upcoming';
    els.featureHero.classList.toggle('hero-event', isEvent);

    els.featureLeague.textContent = leagueLabel(league).toUpperCase();
    const statusLabel = displayStatus(game);
    els.featureStatus.className = `status-pill ${game.status || 'upcoming'}`;
    els.featureStatus.textContent = '';
    if (game.status === 'live') els.featureStatus.appendChild(el('span', 'live-dot'));
    els.featureStatus.appendChild(document.createTextNode(statusLabel));
    if (game.seriesText) {
      els.featureSeries.textContent = game.seriesText;
      els.featureSeries.classList.remove('hidden');
    } else {
      els.featureSeries.classList.add('hidden');
    }

    if (isEvent) {
      els.featureTitle.textContent = game.eventName || 'Featured Event';
      els.featureDetail.textContent = [
        game.seriesText,
        game.arena,
        game.status === 'upcoming' ? statusLabel : '',
      ].filter(Boolean).join(' • ');
      els.featureArt?.classList.add('hidden');
    } else {
      els.featureTitle.textContent = `${teamShortName(away)} vs ${teamShortName(home)}`;
      const parts = [];
      if (game.status === 'live' || game.status === 'final') {
        parts.push(`${teamCode(away)} ${away.score ?? 0} — ${teamCode(home)} ${home.score ?? 0}`);
      }
      if (away.record && home.record) {
        parts.push(`${teamCode(away)} ${away.record} • ${teamCode(home)} ${home.record}`);
      }
      if (game.arena) parts.push(game.arena);
      if (game.status === 'upcoming') parts.push(statusLabel);
      els.featureDetail.textContent = parts.join(' • ');
      els.featureArt?.classList.remove('hidden');
      if (els.featureVs) {
        els.featureVs.textContent = game.status === 'live' || game.status === 'final'
          ? `${away.score ?? 0}-${home.score ?? 0}`
          : 'VS';
      }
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
      setArt(els.featureAwayLogo, els.featureAwayFallback, away);
      setArt(els.featureHomeLogo, els.featureHomeFallback, home);
    }
  }

  function updateLeagueCopy() {
    const league = leagueById(state.league);
    els.leagueTitle.textContent = league.title;
    els.leagueSubtitle.textContent = league.description;
    document.title = `${league.label} • WillStream Web`;
  }

  function renderLeagueTabs() {
    if (!els.leagueTabs) return;
    els.leagueTabs.innerHTML = '';
    for (const league of LEAGUES) {
      const btn = el('button', `league-tab${league.id === state.league ? ' is-active' : ''}`, league.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(league.id === state.league));
      btn.addEventListener('click', () => switchLeague(league.id));
      els.leagueTabs.appendChild(btn);
    }
  }

  async function loadHealth() {
    try {
      const health = await apiRequest('/api/tv/health');
      state.health = health;
      applyServerUiPreferences(health);
      state.authLocked = false;
      const sources = Number(health.sourcesCount || 0);
      const finder = health.hasBrowserExtractor ? 'Stream finder ready' : 'Static finder';
      setConnection('online', `Ready • ${sources} source${sources === 1 ? '' : 's'}`);
      if (els.connection) els.connection.title = `${finder} • ${sources} source${sources === 1 ? '' : 's'}`;
      return true;
    } catch (err) {
      if (err instanceof AuthError) return false;
      setConnection('offline', 'Server offline');
      return false;
    }
  }

  function scheduleRefresh() {
    clearTimeout(state.refreshTimer);
    if (state.authLocked) return;
    const hasLive = state.games.some((game) => game.status === 'live');
    const delay = hasLive ? 15_000 : 60_000;
    state.refreshTimer = setTimeout(() => {
      if (document.hidden) {
        scheduleRefresh();
        return;
      }
      loadScoreboard(false);
    }, delay);
  }

  function updateEmptyState() {
    if (!els.emptyState) return;
    const show = !state.loading && !state.authLocked && !state.scoreError && state.games.length === 0;
    els.emptyState.classList.toggle('hidden', !show);
  }

  function formatTipoff(startTimeUTC, fallbackText) {
    if (!startTimeUTC) return fallbackText || 'Scheduled';
    const dt = new Date(startTimeUTC);
    if (Number.isNaN(dt.getTime())) return fallbackText || 'Scheduled';
    const now = new Date();
    const sameDay =
      dt.getFullYear() === now.getFullYear()
      && dt.getMonth() === now.getMonth()
      && dt.getDate() === now.getDate();
    const timeStr = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (sameDay) return timeStr;
    return `${dt.toLocaleDateString([], { weekday: 'short' })} ${timeStr}`;
  }

  function displayStatus(game) {
    if (game.status === 'upcoming') return formatTipoff(game.startTimeUTC, game.statusLabel);
    return game.statusLabel || (game.status === 'live' ? 'Live' : 'Final');
  }

  function gameMatchup(game) {
    if (game.eventOnly) return game.eventName || game.awayTeam?.name || 'Event';
    const away = game.awayTeam?.tricode || game.awayTeam?.name || 'Away';
    const home = game.homeTeam?.tricode || game.homeTeam?.name || 'Home';
    return `${away} @ ${home}`;
  }

  function gameKeywords(game) {
    if (game.searchKeywords) return game.searchKeywords;
    if (game.eventOnly) {
      return [game.eventName, game.awayTeam?.name, game.homeTeam?.name]
        .map((part) => String(part || '').trim())
        .filter(Boolean)
        .filter((part, index, arr) => arr.indexOf(part) === index)
        .join(', ');
    }
    const parts = [];
    for (const team of [game.awayTeam, game.homeTeam]) {
      const city = String(team?.city || '').trim().toLowerCase();
      const code = String(team?.tricode || '').trim().toLowerCase();
      const name = String(team?.name || '').trim().toLowerCase();
      if (city) parts.push(city);
      if (code) parts.push(code);
      if (!city && !code && name) parts.push(name);
    }
    return Array.from(new Set(parts)).join(', ');
  }

  function createTeamLogo(team) {
    const wrap = el('div', 'team-logo-wrap');
    const fallback = () => {
      wrap.innerHTML = '';
      wrap.appendChild(el('span', 'team-logo-fallback', teamMonogram(team)));
    };
    if (team?.logoUrl) {
      const img = document.createElement('img');
      img.className = 'team-logo';
      img.src = team.logoUrl;
      img.alt = `${team.tricode || 'Team'} logo`;
      img.loading = 'lazy';
      img.addEventListener('error', fallback, { once: true });
      wrap.appendChild(img);
    } else {
      fallback();
    }
    return wrap;
  }

  function createTeamRow(team, opponent, game) {
    const row = el('div', 'team-row');
    if (game.status === 'final') {
      if (team?.isWinner) row.classList.add('is-winner');
      else if (opponent?.isWinner) row.classList.add('is-loser');
    } else if (game.status === 'live' && Number(team?.score || 0) > Number(opponent?.score || 0)) {
      row.classList.add('is-winner');
    }
    const left = el('div', 'team-left');
    left.appendChild(createTeamLogo(team));
    const names = el('div', 'team-names');
    const code = el('div', 'team-code');
    code.appendChild(el('span', '', teamCode(team)));
    if (team?.standingLabel || team?.divisionRank) {
      const rank = el(
        'span',
        `division-rank${team.divisionRank === 1 ? ' is-leader' : ''}`,
        team.standingLabel || `#${team.divisionRank}`
      );
      code.appendChild(rank);
    }
    names.appendChild(code);
    const city = String(team?.city || '').trim();
    const name = String(team?.name || '').trim();
    const fullName = city && name
      ? (name.toLowerCase().startsWith(city.toLowerCase()) ? name : `${city} ${name}`)
      : (name || city);
    const sub = [fullName, team?.record].filter(Boolean).join(' • ');
    names.appendChild(el('div', 'team-sub', sub || team?.tricode || ''));
    left.appendChild(names);
    row.appendChild(left);
    if (game.status !== 'upcoming') {
      row.appendChild(el('div', 'team-score', String(team?.score ?? 0)));
    }
    return row;
  }

  function selectGame(gameId) {
    state.selectedGameId = state.selectedGameId === gameId ? '' : gameId;
    renderGames();
  }

  function buildGameCard(game) {
    const card = el('article', `game-card status-${game.status || 'upcoming'}`);
    if (game.gameId === state.selectedGameId) card.classList.add('is-selected');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `Watch ${gameMatchup(game)}`);

    const top = el('div', 'game-card-top');
    const badges = el('div', 'game-card-badges');
    if (state.league === 'home' && game.league) {
      badges.appendChild(el('span', 'league-tag', leagueLabel(game.league)));
    }
    const pill = el('span', `status-pill ${game.status || 'upcoming'}`);
    if (game.status === 'live') pill.appendChild(el('span', 'live-dot'));
    pill.appendChild(document.createTextNode(displayStatus(game)));
    badges.appendChild(pill);
    top.appendChild(badges);
    if (game.seriesText) {
      const series = el('span', 'series-tag', game.seriesText);
      series.title = game.seriesText;
      top.appendChild(series);
    }
    card.appendChild(top);

    if (game.eventOnly) {
      const block = el('div', 'matchup-rows');
      block.appendChild(el('h3', 'event-title', game.eventName || game.awayTeam?.name || 'Event'));
      const detail = [game.arena, game.startTimeUTC && game.status === 'upcoming'
        ? formatTipoff(game.startTimeUTC, '')
        : ''].filter(Boolean).join(' • ');
      if (detail) block.appendChild(el('p', 'event-sub', detail));
      card.appendChild(block);
    } else {
      const rows = el('div', 'matchup-rows');
      rows.appendChild(createTeamRow(game.awayTeam, game.homeTeam, game));
      rows.appendChild(createTeamRow(game.homeTeam, game.awayTeam, game));
      card.appendChild(rows);
    }

    const footer = el('div', 'game-card-footer');
    footer.appendChild(el('span', 'game-arena', game.arena || ''));
    const watchBtn = el('button', 'btn btn-primary watch-btn', game.status === 'live' ? 'Watch Live' : 'Watch');
    watchBtn.type = 'button';
    watchBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      state.selectedGameId = game.gameId;
      renderGames();
      watchGame(game);
    });
    footer.appendChild(watchBtn);
    card.appendChild(footer);

    const shine = el('span', 'tile-shine');
    shine.setAttribute('aria-hidden', 'true');
    card.appendChild(shine);

    card.addEventListener('click', () => selectGame(game.gameId));
    card.addEventListener('dblclick', () => watchGame(game));
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        watchGame(game);
      }
    });
    let frame = 0;
    card.addEventListener('pointermove', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        card.style.setProperty('--ry', `${((x - 0.5) * 6).toFixed(2)}deg`);
        card.style.setProperty('--rx', `${((0.5 - y) * 4).toFixed(2)}deg`);
        card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
        card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      });
    });
    const resetTilt = () => {
      cancelAnimationFrame(frame);
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    };
    card.addEventListener('pointerleave', resetTilt);
    card.addEventListener('blur', resetTilt);
    return card;
  }

  function buildHomeSection({ key, title, games, emptyText = '', live = false }) {
    const section = el('section', `home-section home-section-${key}`);
    const heading = el('div', 'home-section-heading');
    const titleEl = el('h2', `home-section-title${live ? ' is-live' : ''}`);
    if (live) titleEl.appendChild(el('span', 'live-dot'));
    titleEl.appendChild(document.createTextNode(title));
    heading.appendChild(titleEl);
    heading.appendChild(el('span', 'home-section-count', String(games.length)));
    section.appendChild(heading);
    if (games.length === 0) {
      section.appendChild(el('div', 'home-live-empty', emptyText || 'Nothing here right now.'));
      return section;
    }
    const grid = el('div', 'home-section-grid');
    for (const game of games) grid.appendChild(buildGameCard(game));

    const viewport = el('div', 'shelf-viewport');
    const leftBtn = el('button', 'shelf-arrow left', '‹');
    leftBtn.type = 'button';
    leftBtn.setAttribute('aria-label', 'Scroll left');
    leftBtn.tabIndex = -1;
    leftBtn.hidden = true;
    const rightBtn = el('button', 'shelf-arrow right', '›');
    rightBtn.type = 'button';
    rightBtn.setAttribute('aria-label', 'Scroll right');
    rightBtn.tabIndex = -1;
    rightBtn.hidden = true;
    const updateArrows = () => {
      const maxScroll = grid.scrollWidth - grid.clientWidth;
      leftBtn.hidden = grid.scrollLeft <= 8;
      rightBtn.hidden = maxScroll <= 8 || grid.scrollLeft >= maxScroll - 8;
    };
    const pageStep = () => Math.max(260, grid.clientWidth * 0.82);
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
    if (!els.gamesGrid) return;
    els.gamesGrid.innerHTML = '';
    if (state.games.length === 0) {
      els.gamesGrid.classList.remove('is-home');
      renderFeatureHero();
      updateEmptyState();
      return;
    }
    els.emptyState?.classList.add('hidden');
    const fragment = document.createDocumentFragment();
    if (state.league === 'home') {
      els.gamesGrid.classList.add('is-home');
      const liveGames = state.games.filter((game) => game.status === 'live');
      const otherGames = state.games.filter((game) => game.status !== 'live');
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
      els.gamesGrid.appendChild(fragment);
      renderFeatureHero();
      return;
    }
    els.gamesGrid.classList.remove('is-home');
    for (const game of state.games) {
      fragment.appendChild(buildGameCard(game));
    }
    els.gamesGrid.appendChild(fragment);
    renderFeatureHero();
  }

  function updateScoreboardMeta(data) {
    if (els.scoreboardDate) els.scoreboardDate.textContent = data?.gameDate || '';
    if (els.scoreboardUpdated) {
      const updated = data?.updatedAt ? new Date(data.updatedAt) : null;
      els.scoreboardUpdated.textContent = updated && !Number.isNaN(updated.getTime())
        ? `Updated ${updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`
        : '';
    }
  }

  async function loadScoreboard(forceRefresh = false) {
    const league = state.league;
    const seq = ++state.scoreSeq;
    state.loading = true;
    showErrorBanner('');
    els.loadingState?.classList.remove('hidden');
    if (els.loadingText) els.loadingText.textContent = `Loading ${leagueById(league).label} scoreboard...`;
    els.emptyState?.classList.add('hidden');
    if (state.games.length === 0) {
      els.gamesGrid.innerHTML = '';
      renderFeatureHero();
    }

    try {
      const query = `league=${encodeURIComponent(league)}${forceRefresh ? '&refresh=1' : ''}`;
      const data = await apiRequest(`/api/tv/scoreboard?${query}`);
      if (seq !== state.scoreSeq) return;
      state.games = Array.isArray(data.games) ? data.games : [];
      state.scoreError = '';
      updateScoreboardMeta(data);
      renderGames();
    } catch (err) {
      if (seq !== state.scoreSeq) return;
      if (err instanceof AuthError) {
        state.games = [];
      } else {
        state.games = [];
        showErrorBanner(`Could not load ${leagueById(league).label} scores: ${err.message || String(err)}`);
      }
    } finally {
      if (seq === state.scoreSeq) {
        state.loading = false;
        els.loadingState?.classList.add('hidden');
        renderGames();
        updateEmptyState();
        scheduleRefresh();
      }
    }
  }

  function switchLeague(leagueId) {
    if (!LEAGUES.some((league) => league.id === leagueId)) return;
    if (state.league === leagueId) {
      loadScoreboard(true);
      return;
    }
    state.league = leagueId;
    storageSet(LEAGUE_KEY, leagueId);
    state.games = [];
    state.selectedGameId = '';
    state.scoreError = '';
    renderLeagueTabs();
    updateLeagueCopy();
    loadScoreboard(true);
  }

  function resolveCandidateUrl(candidate) {
    if (!candidate) return '';
    if (candidate.proxyUrl) return String(candidate.proxyUrl);
    if (candidate.proxyPath) {
      try {
        return new URL(candidate.proxyPath, window.location.origin).href;
      } catch {
        return String(candidate.proxyPath);
      }
    }
    return '';
  }

  function isDashCandidate(candidate) {
    const kind = String(candidate?.kind || '').toLowerCase();
    const manifest = String(candidate?.manifestUrl || '').toLowerCase();
    return kind.includes('dash') || /\.mpd(?:\?|$)/.test(manifest);
  }

  function isDirectMediaCandidate(candidate) {
    const manifest = String(candidate?.manifestUrl || '').toLowerCase();
    return /\.(?:mp4|webm|m4v)(?:\?|$)/.test(manifest);
  }

  function setPlayerStatus(text) {
    if (els.playerStatus) els.playerStatus.textContent = text || '';
  }

  function showPlayerMessage(text, showSpinner = false) {
    if (!els.playerMessage) return;
    els.playerMessageText.textContent = text || '';
    els.playerSpinner?.classList.toggle('hidden', !showSpinner);
    els.playerMessage.classList.remove('hidden');
  }

  function hidePlayerMessage() {
    els.playerMessage?.classList.add('hidden');
    els.playerSpinner?.classList.add('hidden');
  }

  function openPlayerOverlay() {
    els.playerOverlay?.classList.remove('hidden');
    els.playerOverlay?.setAttribute('aria-hidden', 'false');
    document.body.classList.add('player-open');
  }

  function releaseSessionIds(ids) {
    const unique = Array.from(new Set((ids || []).filter(Boolean)));
    for (const id of unique) {
      const headers = state.token ? { Authorization: `Bearer ${state.token}` } : {};
      fetch(`/api/tv/sessions/${encodeURIComponent(id)}`, { method: 'DELETE', headers }).catch(() => {});
    }
  }

  function releasePlayerSessions() {
    const ids = state.player.sessions;
    state.player.sessions = [];
    releaseSessionIds(ids);
  }

  function destroyHls() {
    if (!state.player.hls) return;
    try {
      state.player.hls.destroy();
    } catch {
      // Ignore HLS destroy errors
    }
    state.player.hls = null;
  }

  function destroyDash() {
    if (!state.player.dash) return;
    try {
      state.player.dash.reset();
    } catch {
      // Ignore DASH destroy errors
    }
    state.player.dash = null;
  }

  function stopPlaybackInternal({ releaseSessions = false } = {}) {
    state.player.attempt += 1;
    state.player.currentCandidate = null;
    destroyHls();
    destroyDash();
    try {
      els.playerVideo.pause();
    } catch {
      // Ignore pause errors
    }
    els.playerVideo.removeAttribute('src');
    try {
      els.playerVideo.load();
    } catch {
      // Ignore media reset errors
    }
    if (releaseSessions) releasePlayerSessions();
  }

  function updateQualitySelect(candidates = []) {
    if (!els.qualitySelect) return;
    els.qualitySelect.innerHTML = '';
    if (!candidates.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No sources';
      els.qualitySelect.appendChild(option);
      els.qualitySelect.disabled = true;
      return;
    }
    candidates.forEach((candidate, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      const res = candidate.width && candidate.height ? ` • ${candidate.width}x${candidate.height}` : '';
      const site = candidate.siteName ? ` • ${candidate.siteName}` : '';
      option.textContent = `${index === 0 ? 'Best • ' : ''}${candidate.bitrateLabel || 'Auto'}${res}${site}`;
      els.qualitySelect.appendChild(option);
    });
    els.qualitySelect.disabled = false;
    els.qualitySelect.value = '0';
  }

  function syncQualitySelectValue() {
    if (!els.qualitySelect || !state.player.currentCandidate) return;
    const idx = state.player.candidates.indexOf(state.player.currentCandidate);
    if (idx >= 0) els.qualitySelect.value = String(idx);
  }

  function renderCandidateList() {
    if (!els.candidateList) return;
    els.candidateList.innerHTML = '';
    const candidates = state.player.candidates;
    candidates.forEach((candidate, index) => {
      const btn = el('button', `candidate-btn${candidate === state.player.currentCandidate ? ' is-active' : ''}`);
      btn.type = 'button';
      const title = candidate.title || candidate.siteName || `Source ${index + 1}`;
      btn.appendChild(el('strong', '', title));
      const res = candidate.width && candidate.height ? `${candidate.width}x${candidate.height}` : '';
      const meta = [
        index === 0 ? 'Best' : `Source ${index + 1}`,
        candidate.bitrateLabel || '',
        res,
        candidate.siteName || '',
      ].filter(Boolean).join(' • ');
      btn.appendChild(el('span', '', meta));
      btn.addEventListener('click', () => playCandidate(candidate));
      els.candidateList.appendChild(btn);
    });
  }

  function handleCandidateFailure(candidate, attempt, message) {
    if (state.player.attempt !== attempt) return;
    state.player.failedCandidates.add(candidate);
    const next = state.player.candidates.find((item) => !state.player.failedCandidates.has(item));
    if (next) {
      setPlayerStatus('Switching to backup source...');
      showPlayerMessage(
        `${message}\nTrying backup source: ${next.siteName || next.title || 'alternate stream'}...`,
        true
      );
      setTimeout(() => {
        if (state.player.attempt !== attempt) return;
        if (!state.player.candidates.includes(next)) return;
        playCandidate(next, { preserveFailures: true });
      }, 700);
      return;
    }
    showPlayerMessage(message, false);
    setPlayerStatus('Playback failed');
  }

  function playCandidate(candidate, { preserveFailures = false } = {}) {
    if (!candidate) return;
    if (!preserveFailures) state.player.failedCandidates = new Set();
    stopPlaybackInternal({ releaseSessions: false });
    const attempt = state.player.attempt;
    const url = resolveCandidateUrl(candidate);
    state.player.currentCandidate = candidate;
    renderCandidateList();
    syncQualitySelectValue();
    hidePlayerMessage();
    if (!url) {
      handleCandidateFailure(candidate, attempt, 'This source did not include a playable proxy URL.');
      return;
    }

    const descriptor = [
      candidate.bitrateLabel || '',
      candidate.width && candidate.height ? `${candidate.width}x${candidate.height}` : '',
      candidate.siteName || '',
    ].filter(Boolean).join(' • ');
    setPlayerStatus(`Connecting${descriptor ? ` • ${descriptor}` : ''}...`);
    showPlayerMessage(`Connecting to ${candidate.title || candidate.siteName || 'stream'}...`, true);

    const fail = (message) => handleCandidateFailure(candidate, attempt, message);

    const onVideoError = () => {
      if (state.player.attempt !== attempt) return;
      fail('Playback failed in this browser. Try another source or press Retry.');
    };
    els.playerVideo.addEventListener('error', onVideoError, { once: true });

    const dash = isDashCandidate(candidate);
    if (dash) {
      const dashFactory = window.dashjs?.MediaPlayer;
      if (!dashFactory) {
        fail('DASH playback library is unavailable in this browser.');
        return;
      }
      try {
        const dashPlayer = dashFactory().create();
        state.player.dash = dashPlayer;
        dashPlayer.on(dashFactory.events.ERROR, (event) => {
          if (state.player.attempt !== attempt) return;
          const detail = event?.error?.message || event?.message || 'DASH stream error';
          fail(`DASH playback failed: ${detail}.`);
        });
        dashPlayer.initialize(els.playerVideo, url, true);
      } catch (err) {
        fail(`DASH playback failed: ${err?.message || String(err)}.`);
      }
      return;
    }

    const direct = isDirectMediaCandidate(candidate);
    if (!direct && window.Hls && typeof window.Hls.isSupported === 'function' && window.Hls.isSupported()) {
      let networkRetries = 0;
      let mediaRetries = 0;
      const hls = new window.Hls({ enableWorker: true, backBufferLength: 30 });
      state.player.hls = hls;
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (state.player.attempt !== attempt) return;
        els.playerVideo.play().catch(() => {});
      });
      hls.on(window.Hls.Events.ERROR, (_event, data) => {
        if (!data?.fatal || state.player.attempt !== attempt) return;
        const details = String(data.details || '');
        const isManifestError = details === 'manifestLoadError'
          || details === 'manifestLoadTimeOut'
          || details === 'manifestParsingError';
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && !isManifestError && networkRetries < 2) {
          networkRetries += 1;
          setPlayerStatus('Reconnecting...');
          hls.startLoad();
          return;
        }
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          hls.recoverMediaError();
          return;
        }
        const code = data.response?.code;
        fail(`Stream playback failed${code ? ` (HTTP ${code})` : ''}.`);
      });
      hls.loadSource(url);
      hls.attachMedia(els.playerVideo);
      return;
    }

    if (els.playerVideo.canPlayType('application/vnd.apple.mpegurl')) {
      els.playerVideo.src = url;
      els.playerVideo.play().catch(() => {});
      return;
    }

    els.playerVideo.src = url;
    els.playerVideo.play().catch(() => {});
  }

  function releaseCandidateSessions(candidates) {
    releaseSessionIds((candidates || []).map((candidate) => candidate?.proxySessionId).filter(Boolean));
  }

  async function startResolve(request) {
    const payload = {
      keywords: String(request.keywords || '').trim(),
      league: String(request.league || state.league || ''),
      gameId: String(request.gameId || ''),
      title: String(request.title || request.keywords || 'Stream').trim(),
    };
    if (!payload.keywords) {
      showToast('Enter a team, event, or keyword to search for.', 'error');
      return;
    }

    const seq = ++state.player.resolveSeq;
    stopPlaybackInternal({ releaseSessions: true });
    state.player.candidates = [];
    state.player.failedCandidates = new Set();
    state.player.lastRequest = payload;
    updateQualitySelect([]);
    renderCandidateList();
    els.playerTitle.textContent = payload.title;
    els.btnPlayerRetry.disabled = true;
    setPlayerStatus('Searching sources...');
    showPlayerMessage(`Searching configured sites for ${payload.title}...`, true);
    openPlayerOverlay();

    try {
      const data = await apiRequest('/api/tv/resolve', {
        method: 'POST',
        body: {
          keywords: payload.keywords,
          league: payload.league,
          gameId: payload.gameId,
          maxResults: 5,
        },
      });
      if (seq !== state.player.resolveSeq) {
        releaseCandidateSessions(data?.candidates || []);
        return;
      }
      const rawCandidates = Array.isArray(data.candidates) && data.candidates.length > 0
        ? data.candidates
        : (data.best ? [data.best] : []);
      state.player.sessions = Array.from(new Set(
        rawCandidates.map((candidate) => candidate?.proxySessionId).filter(Boolean)
      ));
      const playable = rawCandidates.filter((candidate) => (
        candidate
        && candidate.playable !== false
        && resolveCandidateUrl(candidate)
      ));
      if (playable.length === 0) {
        throw new Error('No browser-playable stream candidates were found.');
      }
      state.player.candidates = playable;
      updateQualitySelect(playable);
      renderCandidateList();
      els.btnPlayerRetry.disabled = false;
      setPlayerStatus(`Found ${playable.length} source${playable.length === 1 ? '' : 's'}`);
      playCandidate(playable[0]);
    } catch (err) {
      if (seq !== state.player.resolveSeq) return;
      els.btnPlayerRetry.disabled = false;
      if (err instanceof AuthError) {
        setPlayerStatus('Access token required');
        showPlayerMessage('Enter the Web App access token to search for streams.', false);
        return;
      }
      const siteWarnings = Array.isArray(err?.data?.siteErrors) ? err.data.siteErrors.length : 0;
      const detail = siteWarnings > 0 ? ` (${siteWarnings} site warning${siteWarnings === 1 ? '' : 's'})` : '';
      setPlayerStatus('No stream available');
      showPlayerMessage(`${err.message || String(err)}${detail}`, false);
    }
  }

  function watchGame(game) {
    if (!game) return;
    const keywords = gameKeywords(game);
    if (!keywords) {
      showToast('Missing team or event info for stream search.', 'error');
      return;
    }
    startResolve({
      keywords,
      league: game.league || state.league,
      gameId: game.gameId || '',
      title: gameMatchup(game),
    });
  }

  function closePlayer() {
    state.player.resolveSeq += 1;
    stopPlaybackInternal({ releaseSessions: true });
    state.player.candidates = [];
    state.player.failedCandidates = new Set();
    state.player.lastRequest = null;
    updateQualitySelect([]);
    renderCandidateList();
    hidePlayerMessage();
    els.playerOverlay?.classList.add('hidden');
    els.playerOverlay?.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('player-open');
    els.playerTitle.textContent = 'Stream';
    setPlayerStatus('Idle');
    els.btnPlayerRetry.disabled = false;
  }

  function showClutchToast(alert) {
    const game = alert?.game;
    if (!game) return;
    const key = `${game.gameId || ''}:${alert.phase || ''}:${game.awayTeam?.score ?? 0}-${game.homeTeam?.score ?? 0}`;
    if (key === state.lastClutchKey) return;
    state.lastClutchKey = key;
    const away = game.awayTeam?.tricode || 'Away';
    const home = game.homeTeam?.tricode || 'Home';
    const label = alert.phase === 'ot' ? 'OT CLUTCH' : 'CLUTCH';
    const score = `${away} ${game.awayTeam?.score ?? 0} @ ${home} ${game.homeTeam?.score ?? 0}`;
    showToast(`${label}: ${score}${game.statusLabel ? ` • ${game.statusLabel}` : ''}`, 'clutch', 9000);
  }

  async function connectEvents() {
    closeEvents();
    if (!('EventSource' in window) || state.authLocked) return;
    const seq = state.eventSeq;
    let ticket = '';
    try {
      const tickets = await apiRequest('/api/tv/stream-tickets');
      ticket = tickets?.eventsToken || '';
    } catch (err) {
      if (err instanceof AuthError) return;
      setTimeout(() => {
        if (state.eventSeq === seq && !state.events && !state.authLocked) connectEvents();
      }, 15_000);
      return;
    }
    if (state.eventSeq !== seq || state.authLocked) return;
    const tokenQuery = ticket ? `?token=${encodeURIComponent(ticket)}` : '';
    const open = () => {
      if (state.eventSeq !== seq || state.authLocked) return;
      const source = new EventSource(`/api/tv/events${tokenQuery}`);
      state.events = source;
      source.addEventListener('clutch', (event) => {
        if (state.eventSeq !== seq) return;
        try {
          const data = JSON.parse(event.data);
          if (Object.prototype.hasOwnProperty.call(data, 'alert') && !data.alert) {
            state.lastClutchKey = '';
            return;
          }
          const alerts = Array.isArray(data.alerts) ? data.alerts : (data.alert ? [data.alert] : []);
          if (alerts.length === 0) {
            state.lastClutchKey = '';
            return;
          }
          showClutchToast(data.alert || alerts[0]);
        } catch {
          // Ignore malformed events
        }
      });
      source.onerror = () => {
        if (state.eventSeq !== seq) return;
        try {
          source.close();
        } catch {
          // Ignore close errors
        }
        if (state.events === source) state.events = null;
        if (state.authLocked) return;
        setTimeout(() => {
          if (state.eventSeq === seq && !state.events && !state.authLocked) connectEvents();
        }, 15_000);
      };
    };
    open();
  }

  async function applyToken(rawToken) {
    state.token = String(rawToken || '').trim();
    storageSet(TOKEN_KEY, state.token);
    state.authLocked = false;
    state.authMessage = '';
    state.lastClutchKey = '';
    hideTokenModal();
    updateTokenButton();
    const healthy = await loadHealth();
    if (!healthy && state.authLocked) return;
    connectEvents();
    loadScoreboard(true);
  }

  async function pairWithCode() {
    const code = String(els.pairingCodeInput?.value || '').trim();
    const deviceName = String(els.deviceNameInput?.value || '').trim();
    if (!code) {
      state.authMessage = 'Enter the pairing code shown in WillStream Settings → Server → Device Pairing.';
      renderAuthModal();
      return;
    }
    try {
      const result = await apiRequest('/api/auth/pair', {
        method: 'POST',
        body: { code, deviceName },
      });
      if (!result?.token) throw new Error('Pairing response did not include a device token.');
      els.pairingCodeInput.value = '';
      await applyToken(result.token);
      showToast(`Browser paired${result.device?.name ? ` as ${result.device.name}` : ''}.`, 'success', 3500);
    } catch (err) {
      if (err instanceof AuthError) return;
      state.authMessage = err.message || String(err);
      renderAuthModal();
      els.tokenModal?.classList.remove('hidden');
    }
  }

  function bindEvents() {
    els.btnFeatureWatch?.addEventListener('click', () => {
      const game = getFeaturedGame();
      if (game) watchGame(game);
    });
    els.searchForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const query = els.searchInput.value.trim();
      if (!query) {
        showToast('Enter a team, event, or keyword to search for.', 'error');
        return;
      }
      startResolve({ keywords: query, league: state.league, title: query });
    });
    els.btnRefresh?.addEventListener('click', () => {
      loadHealth();
      loadScoreboard(true);
      showToast('Refreshing...', 'info', 1500);
    });
    els.btnToken?.addEventListener('click', () => {
      showTokenModal('');
    });
    els.tokenForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (state.authMode === 'pairing') pairWithCode();
      else applyToken(els.tokenInput.value);
    });
    els.btnAuthModeToggle?.addEventListener('click', () => {
      state.authMode = state.authMode === 'pairing' ? 'token' : 'pairing';
      state.authMessage = '';
      renderAuthModal();
      const field = state.authMode === 'pairing' ? els.pairingCodeInput : els.tokenInput;
      field?.focus();
    });
    els.btnTokenClear?.addEventListener('click', () => applyToken(''));
    els.btnTokenCancel?.addEventListener('click', hideTokenModal);

    els.btnPlayerClose?.addEventListener('click', closePlayer);
    els.btnPlayerRetry?.addEventListener('click', () => {
      if (state.player.currentCandidate) {
        playCandidate(state.player.currentCandidate);
      } else if (state.player.lastRequest) {
        startResolve(state.player.lastRequest);
      }
    });
    els.qualitySelect?.addEventListener('change', () => {
      const index = Number.parseInt(els.qualitySelect.value, 10);
      const candidate = state.player.candidates[index];
      if (candidate) playCandidate(candidate);
    });

    els.playerVideo?.addEventListener('playing', () => {
      if (!state.player.currentCandidate) return;
      hidePlayerMessage();
      const candidate = state.player.currentCandidate;
      const meta = [
        candidate.bitrateLabel || '',
        candidate.width && candidate.height ? `${candidate.width}x${candidate.height}` : '',
        candidate.siteName || '',
      ].filter(Boolean).join(' • ');
      setPlayerStatus(meta ? `Playing • ${meta}` : 'Playing');
    });
    els.playerVideo?.addEventListener('waiting', () => {
      if (state.player.currentCandidate) setPlayerStatus('Buffering...');
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!els.tokenModal.classList.contains('hidden')) {
        hideTokenModal();
        return;
      }
      if (!els.playerOverlay.classList.contains('hidden')) {
        closePlayer();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !state.authLocked && state.games.length === 0 && !state.loading) {
        loadScoreboard(false);
      }
    });
  }

  async function init() {
    renderLeagueTabs();
    updateLeagueCopy();
    updateTokenButton();
    bindEvents();
    const healthy = await loadHealth();
    if (!healthy && state.authLocked) {
      updateEmptyState();
      return;
    }
    connectEvents();
    await loadScoreboard(true);
  }

  init();
})();
