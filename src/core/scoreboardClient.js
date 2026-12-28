const NBA_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Referer': 'https://www.nba.com/',
  'Origin': 'https://www.nba.com',
  'Accept': 'application/json, text/plain, */*',
};

const NBA_TODAY_URL = 'https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json';
const NBA_SCHEDULE_URL = 'https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json';
const ESPN_SCOREBOARD_URL = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
const ESPN_NFL_SCOREBOARD_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const ESPN_NBA_STANDINGS_URL = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?level=2';
const ESPN_NFL_STANDINGS_URL = 'https://site.api.espn.com/apis/v2/sports/football/nfl/standings?level=3';
const ESPN_SUMMARY_URL = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary';

const LIVE_CACHE_TTL_MS = 12_000;
const DATE_CACHE_TTL_MS = 60_000;
const SCHEDULE_CACHE_TTL_MS = 15 * 60_000;
const STANDINGS_CACHE_TTL_MS = 5 * 60_000;

const scoreboardCache = new Map();
const standingsCache = new Map();
let scheduleCache = { data: null, expiresAt: 0 };

const ESPN_TO_NBA_TRICODE = {
  NY: 'NYK',
  WSH: 'WAS',
  UTAH: 'UTA',
  GS: 'GSW',
  SA: 'SAS',
  NO: 'NOP',
};

function nbaLogoUrl(teamId) {
  if (!teamId) return '';
  return `https://cdn.nba.com/logos/nba/${teamId}/primary/L/logo.svg`;
}

/**
 * Parse NBA CDN ISO-8601 duration clocks like "PT02M14.00S", "PT11M000.00S", or "PT00M45.20S".
 */
function parseGameClock(rawClock) {
  if (!rawClock || typeof rawClock !== 'string') return '';
  const trimmed = rawClock.trim();
  if (!trimmed) return '';

  const match = trimmed.match(/^PT(?:(\d+)M)?(\d+(?:\.\d+)?)S$/i);
  if (!match) return trimmed;

  const mins = Number.parseInt(match[1] || '0', 10);
  const secsFloat = Number.parseFloat(match[2] || '0');
  if (Number.isNaN(mins) || Number.isNaN(secsFloat)) return '';

  if (mins === 0 && secsFloat === 0) return '0:00';
  if (mins === 0 && secsFloat < 60) {
    return secsFloat.toFixed(1);
  }
  const wholeSecs = Math.floor(secsFloat);
  return `${mins}:${String(wholeSecs).padStart(2, '0')}`;
}

function formatQuarter(period) {
  const num = Number(period) || 0;
  if (num <= 0) return '';
  if (num <= 4) return `Q${num}`;
  const otNum = num - 4;
  return otNum === 1 ? 'OT' : `${otNum}OT`;
}

function formatFinalLabel(period, statusText) {
  const cleanText = (statusText || '').trim();
  if (cleanText && /final/i.test(cleanText) && cleanText.toLowerCase() !== 'final') {
    return cleanText;
  }
  const num = Number(period) || 0;
  if (num > 4) {
    const otNum = num - 4;
    return otNum === 1 ? 'Final/OT' : `Final/${otNum}OT`;
  }
  return 'Final';
}

function buildLiveStatusText(period, clock, rawStatusText) {
  const cleanText = (rawStatusText || '').trim();
  const lower = cleanText.toLowerCase();

  if (lower.includes('half')) {
    return { quarter: 'Half', clock: '', statusLabel: 'Halftime' };
  }
  if (lower.startsWith('end of')) {
    const q = formatQuarter(period) || cleanText;
    return { quarter: q, clock: '0:00', statusLabel: `End ${q}` };
  }

  const quarter = formatQuarter(period);
  const formattedClock = parseGameClock(clock);
  if (quarter && formattedClock) {
    return { quarter, clock: formattedClock, statusLabel: `${quarter} • ${formattedClock}` };
  }
  if (quarter) {
    return { quarter, clock: '', statusLabel: quarter };
  }
  return { quarter: '', clock: formattedClock, statusLabel: cleanText || 'Live' };
}

function normalizeNbaTeam(team, opponentScore, isFinishedOrLive) {
  const score = Number(team?.score ?? 0);
  const opp = Number(opponentScore ?? 0);
  const wins = team?.wins;
  const losses = team?.losses;
  const record =
    Number.isFinite(wins) && Number.isFinite(losses) ? `${wins}-${losses}` : '';

  return {
    id: String(team?.teamId || ''),
    tricode: team?.teamTricode || 'TBD',
    city: team?.teamCity || '',
    name: team?.teamName || '',
    record,
    score: Number.isFinite(score) ? score : 0,
    logoUrl: nbaLogoUrl(team?.teamId),
    isWinner: isFinishedOrLive && score > opp,
    periods: Array.isArray(team?.periods)
      ? team.periods.map((p) => ({ period: p.period, score: p.score ?? 0 }))
      : [],
  };
}

function normalizeNbaGame(game) {
  const rawStatus = Number(game?.gameStatus || 1);
  const status = rawStatus === 2 ? 'live' : rawStatus === 3 ? 'final' : 'upcoming';
  const rawStatusText = (game?.gameStatusText || '').trim();
  const period = Number(game?.period || 0);

  let quarter = '';
  let clock = '';
  let statusLabel = rawStatusText || 'Scheduled';

  if (status === 'live') {
    const liveInfo = buildLiveStatusText(period, game?.gameClock, rawStatusText);
    quarter = liveInfo.quarter;
    clock = liveInfo.clock;
    statusLabel = liveInfo.statusLabel;
  } else if (status === 'final') {
    quarter = formatQuarter(period);
    statusLabel = formatFinalLabel(period, rawStatusText);
  }

  const awayScore = Number(game?.awayTeam?.score ?? 0);
  const homeScore = Number(game?.homeTeam?.score ?? 0);
  const isFinal = status === 'final';

  return {
    gameId: String(game?.gameId || ''),
    source: 'nba-cdn',
    status,
    statusLabel,
    rawStatusText,
    quarter,
    clock,
    period,
    startTimeUTC: game?.gameTimeUTC || game?.gameDateTimeUTC || '',
    arena: game?.arenaName ? `${game.arenaName}${game.arenaCity ? `, ${game.arenaCity}` : ''}` : '',
    seriesText: (game?.seriesText || game?.gameLabel || '').trim(),
    awayTeam: normalizeNbaTeam(game?.awayTeam, homeScore, isFinal),
    homeTeam: normalizeNbaTeam(game?.homeTeam, awayScore, isFinal),
    leaders: normalizeNbaLeaders(game?.gameLeaders),
  };
}

function normalizeNbaLeaders(gameLeaders) {
  if (!gameLeaders) return null;
  const pickLeader = (leader) => {
    if (!leader || !leader.name) return null;
    return {
      name: leader.name,
      jersey: leader.jerseyNum || '',
      position: leader.position || '',
      points: leader.points ?? 0,
      rebounds: leader.rebounds ?? 0,
      assists: leader.assists ?? 0,
    };
  };
  const away = pickLeader(gameLeaders.awayLeaders);
  const home = pickLeader(gameLeaders.homeLeaders);
  if (!away && !home) return null;
  return { away, home };
}

function normalizeEspnCompetitor(competitor, opponentScore, isFinal, league = 'nba') {
  const team = competitor?.team || {};
  const score = Number.parseInt(competitor?.score ?? '0', 10) || 0;
  const opp = Number.parseInt(opponentScore ?? '0', 10) || 0;
  const record = competitor?.records?.[0]?.summary || '';
  const linescores = Array.isArray(competitor?.linescores)
    ? competitor.linescores.map((l, idx) => ({ period: idx + 1, score: Number(l.value ?? 0) }))
    : [];
  const rawAbbr = String(team.abbreviation || 'TBD').trim().toUpperCase();
  const tricode = league === 'nba' ? (ESPN_TO_NBA_TRICODE[rawAbbr] || rawAbbr) : rawAbbr;

  return {
    id: String(team.id || ''),
    tricode,
    city: team.location || '',
    name: league.startsWith('ncaa') ? (team.name || team.shortDisplayName || '') : (team.shortDisplayName || team.name || ''),
    record,
    score,
    logoUrl: team.logo || '',
    isWinner: isFinal && (competitor?.winner === true || score > opp),
    periods: linescores,
  };
}

function normalizeEspnEvent(event, league = 'nba') {
  const comp = event?.competitions?.[0] || {};
  const competitors = comp.competitors || [];
  const home = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};
  const away = competitors.find((c) => c.homeAway === 'away') || competitors[1] || {};

  const statusObj = comp.status || event?.status || {};
  const state = statusObj?.type?.state || 'pre';
  const status = state === 'in' ? 'live' : state === 'post' ? 'final' : 'upcoming';
  const period = Number(statusObj.period || 0);
  const shortDetail = (statusObj?.type?.shortDetail || statusObj?.type?.detail || '').trim();

  let quarter = '';
  let clock = '';
  let statusLabel = shortDetail || 'Scheduled';

  if (status === 'live') {
    if (/half/i.test(shortDetail)) {
      quarter = 'Half';
      statusLabel = 'Halftime';
    } else if (/end/i.test(shortDetail)) {
      quarter = formatQuarter(period);
      clock = '0:00';
      statusLabel = shortDetail;
    } else {
      quarter = formatQuarter(period);
      clock = statusObj.displayClock || '';
      statusLabel = quarter && clock ? `${quarter} • ${clock}` : shortDetail || 'Live';
    }
  } else if (status === 'final') {
    quarter = formatQuarter(period);
    statusLabel = formatFinalLabel(period, shortDetail);
  }

  const isFinal = status === 'final';
  const venue = comp.venue;
  const arena = venue?.fullName
    ? `${venue.fullName}${venue.address?.city ? `, ${venue.address.city}` : ''}`
    : '';

  return {
    gameId: String(event?.id || ''),
    source: 'espn',
    status,
    statusLabel,
    rawStatusText: shortDetail,
    quarter,
    clock,
    period,
    startTimeUTC: event?.date || comp.date || '',
    arena,
    seriesText: (comp.notes?.[0]?.headline || '').trim(),
    awayTeam: normalizeEspnCompetitor(away, home.score, isFinal, league),
    homeTeam: normalizeEspnCompetitor(home, away.score, isFinal, league),
    leaders: null,
  };
}

async function fetchJson(url, headers = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function getTodayEasternDateString(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function sortGames(games) {
  const rank = { live: 0, upcoming: 1, final: 2 };
  return [...games].sort((a, b) => {
    const rDiff = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
    if (rDiff !== 0) return rDiff;
    return (a.startTimeUTC || '').localeCompare(b.startTimeUTC || '');
  });
}

async function fetchNbaScheduleMap() {
  const now = Date.now();
  if (scheduleCache.data && scheduleCache.expiresAt > now) {
    return scheduleCache.data;
  }
  const payload = await fetchJson(NBA_SCHEDULE_URL, NBA_HEADERS, 12_000);
  const dateMap = new Map();
  const gameDates = payload?.leagueSchedule?.gameDates || [];

  for (const entry of gameDates) {
    // entry.gameDate looks like "12/13/2026 00:00:00"
    const match = String(entry.gameDate || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (!match) continue;
    const isoDate = `${match[3]}-${match[1]}-${match[2]}`;
    dateMap.set(isoDate, entry.games || []);
  }

  scheduleCache = { data: dateMap, expiresAt: now + SCHEDULE_CACHE_TTL_MS };
  return dateMap;
}

function normalizeScheduleGame(game) {
  const rawStatus = Number(game?.gameStatus || 1);
  const status = rawStatus === 2 ? 'live' : rawStatus === 3 ? 'final' : 'upcoming';
  const rawStatusText = (game?.gameStatusText || '').trim();
  const isFinal = status === 'final';
  const awayScore = Number(game?.awayTeam?.score ?? 0);
  const homeScore = Number(game?.homeTeam?.score ?? 0);

  return {
    gameId: String(game?.gameId || ''),
    source: 'nba-schedule',
    status,
    statusLabel: isFinal ? formatFinalLabel(4, rawStatusText) : rawStatusText || 'Scheduled',
    rawStatusText,
    quarter: '',
    clock: '',
    period: 0,
    startTimeUTC: game?.gameDateTimeUTC || '',
    arena: game?.arenaName ? `${game.arenaName}${game.arenaCity ? `, ${game.arenaCity}` : ''}` : '',
    seriesText: (game?.gameLabel || game?.seriesText || '').trim(),
    awayTeam: normalizeNbaTeam(game?.awayTeam, homeScore, isFinal),
    homeTeam: normalizeNbaTeam(game?.homeTeam, awayScore, isFinal),
    leaders: null,
  };
}

function filterEventsByEasternDate(events, targetEtDate) {
  return (events || []).filter((ev) => {
    const rawDate = ev?.date || ev?.competitions?.[0]?.date;
    if (!rawDate) return false;
    const parsed = new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) return false;
    return getTodayEasternDateString(parsed) === targetEtDate;
  });
}

function getEntryStatValue(entry, name) {
  return entry?.stats?.find((s) => s.name === name)?.value;
}

function parseConferenceSeeds(standingsJson, league = 'nba') {
  const rankMap = new Map();
  const conferences = standingsJson?.children || [];

  for (const conf of conferences) {
    const confName = conf?.name || '';
    const entries = [...(conf?.standings?.entries || [])].sort((a, b) => {
      const seedA = getEntryStatValue(a, 'playoffSeed') ?? 99;
      const seedB = getEntryStatValue(b, 'playoffSeed') ?? 99;
      if (seedA !== seedB) return seedA - seedB;

      const wpA = getEntryStatValue(a, 'winPercent') ?? 0;
      const wpB = getEntryStatValue(b, 'winPercent') ?? 0;
      return wpB - wpA;
    });

    entries.forEach((entry, idx) => {
      const rawAbbr = String(entry?.team?.abbreviation || '').trim().toUpperCase();
      if (!rawAbbr) return;
      const rawSeed = getEntryStatValue(entry, 'playoffSeed');
      const rank = Number.isFinite(rawSeed) && rawSeed > 0 ? Math.round(rawSeed) : idx + 1;
      const label = `#${rank}`;
      const info = { rank, label, division: confName };
      rankMap.set(rawAbbr, info);
      if (league === 'nba' && ESPN_TO_NBA_TRICODE[rawAbbr]) {
        rankMap.set(ESPN_TO_NBA_TRICODE[rawAbbr], info);
      }
    });
  }

  return rankMap;
}

function parseDivisionRankings(standingsJson, league = 'nba') {
  const rankMap = new Map();
  const conferences = standingsJson?.children || [];

  for (const conf of conferences) {
    for (const div of conf?.children || []) {
      const divName = div?.name || '';
      const entries = [...(div?.standings?.entries || [])].sort((a, b) => {
        const gbA = getEntryStatValue(a, 'gamesBehind');
        const gbB = getEntryStatValue(b, 'gamesBehind');
        const numGbA = Number.isFinite(gbA) ? gbA : 0;
        const numGbB = Number.isFinite(gbB) ? gbB : 0;
        if (numGbA !== numGbB) return numGbA - numGbB;

        const wpA = getEntryStatValue(a, 'winPercent') ?? 0;
        const wpB = getEntryStatValue(b, 'winPercent') ?? 0;
        if (wpA !== wpB) return wpB - wpA;

        const seedA = getEntryStatValue(a, 'playoffSeed') ?? 99;
        const seedB = getEntryStatValue(b, 'playoffSeed') ?? 99;
        return seedA - seedB;
      });

      entries.forEach((entry, idx) => {
        const rawAbbr = String(entry?.team?.abbreviation || '').trim().toUpperCase();
        if (!rawAbbr) return;
        const rank = idx + 1;
        const info = { rank, label: `#${rank}`, division: divName };
        rankMap.set(rawAbbr, info);
        if (league === 'nba' && ESPN_TO_NBA_TRICODE[rawAbbr]) {
          rankMap.set(ESPN_TO_NBA_TRICODE[rawAbbr], info);
        }
      });
    }
  }

  return rankMap;
}

async function getDivisionRankings(league = 'nba') {
  const now = Date.now();
  const cached = standingsCache.get(league);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const url = league === 'nfl' ? ESPN_NFL_STANDINGS_URL : ESPN_NBA_STANDINGS_URL;
  try {
    const json = await fetchJson(url);
    const rankMap = league === 'nba'
      ? parseConferenceSeeds(json, league)
      : parseDivisionRankings(json, league);
    standingsCache.set(league, { data: rankMap, expiresAt: now + STANDINGS_CACHE_TTL_MS });
    return rankMap;
  } catch {
    return cached?.data || new Map();
  }
}

function attachDivisionRanks(games, rankMap) {
  if (!rankMap || rankMap.size === 0) return games;
  const enrichTeam = (team) => {
    const code = String(team?.tricode || '').trim().toUpperCase();
    const info = rankMap.get(code);
    if (!info) return team;
    return {
      ...team,
      divisionRank: info.rank,
      standingLabel: info.label || `#${info.rank}`,
      divisionName: info.division,
    };
  };

  return games.map((game) => ({
    ...game,
    awayTeam: enrichTeam(game.awayTeam),
    homeTeam: enrichTeam(game.homeTeam),
  }));
}

async function getNflScoreboard(requestedDate, options = {}) {
  const todayEt = getTodayEasternDateString();
  const targetDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
    ? requestedDate
    : todayEt;
  const cacheKey = `nfl:${targetDate}`;
  const now = Date.now();
  const cached = scoreboardCache.get(cacheKey);
  if (!options.forceRefresh && cached && cached.expiresAt > now) {
    return cached.payload;
  }

  const compactDate = targetDate.replace(/-/g, '');
  const [data, rankMap] = await Promise.all([
    fetchJson(`${ESPN_NFL_SCOREBOARD_URL}?dates=${compactDate}`),
    getDivisionRankings('nfl'),
  ]);
  const todaysEvents = filterEventsByEasternDate(data?.events || [], targetDate);
  const games = attachDivisionRanks(
    sortGames(todaysEvents.map((ev) => ({
      ...normalizeEspnEvent(ev, 'nfl'),
      league: 'nfl',
    }))),
    rankMap
  );
  const weekNum = data?.week?.number;
  const dateLabel = weekNum ? `${targetDate} • Week ${weekNum}` : targetDate;

  const result = {
    league: 'nfl',
    gameDate: dateLabel,
    source: 'espn-nfl',
    updatedAt: new Date().toISOString(),
    games,
  };

  const hasLive = games.some((g) => g.status === 'live');
  scoreboardCache.set(cacheKey, {
    payload: result,
    expiresAt: now + (hasLive ? LIVE_CACHE_TTL_MS : DATE_CACHE_TTL_MS),
  });

  return result;
}

const SPORT_FEEDS = {
  ncaam: ['basketball/mens-college-basketball'],
  ncaaw: ['basketball/womens-college-basketball'],
  ncaaf: ['football/college-football'],
  soccer: ['soccer/all', 'soccer/fifa.world'],
  golf: ['golf/pga', 'golf/lpga', 'golf/eur'],
  mma: ['mma/ufc'],
  nhl: ['hockey/nhl'],
  mlb: ['baseball/mlb'],
  tennis: ['tennis/atp', 'tennis/wta'],
  racing: ['racing/f1'],
};

function normalizeAdditionalEvent(event, league, feed) {
  const game = normalizeEspnEvent(event, league);
  if (league === 'ncaam') {
    game.quarter = game.period > 2 ? `OT${game.period - 2 > 1 ? game.period - 2 : ''}` : game.period ? `${game.period}H` : '';
    if (game.status === 'live' && game.quarter && game.clock) game.statusLabel = `${game.quarter} • ${game.clock}`;
  }
  const title = String(event.name || event.shortName || '').trim();
  const note = (event.competitions || []).flatMap(c => c.notes || []).map(n => n.headline || '').join(' ');
  const singleEvent = ['golf', 'mma', 'tennis', 'racing'].includes(league);
  const eventState = event.status?.type?.state;
  return {
    ...game,
    gameId: league + ':' + game.gameId,
    league,
    eventName: title,
    eventOnly: singleEvent,
    searchKeywords: singleEvent ? title : [game.awayTeam.city, game.awayTeam.name, game.awayTeam.tricode, game.homeTeam.city, game.homeTeam.name, game.homeTeam.tricode].filter(Boolean).join(', '),
    seriesText: note || game.seriesText,
    featured: feed === 'soccer/fifa.world' || /world cup|super bowl|stanley cup final|world series|nba finals|championship|\bfinal\b|\bmajor\b|masters tournament|the open championship|us open|wimbledon|ufc\s+\d+/i.test(title + ' ' + note),
    ...(singleEvent ? {
      status: eventState === 'in' ? 'live' : eventState === 'post' ? 'final' : eventState === 'pre' ? 'upcoming' : game.status,
      statusLabel: event.status?.type?.shortDetail || game.rawStatusText || game.statusLabel,
      awayTeam: { ...game.awayTeam, name: title, city: '', tricode: league.toUpperCase(), logoUrl: '' },
      homeTeam: { ...game.homeTeam, name: '', city: '', tricode: '', logoUrl: '' },
    } : {}),
  };
}

const HOME_LEAGUES = ['nba', 'nfl', ...Object.keys(SPORT_FEEDS)];

async function getAdditionalScoreboard(requestedDate, league, options) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '') ? requestedDate : getTodayEasternDateString();
  const key = league + ':' + date;
  const cached = scoreboardCache.get(key);
  if (!options.forceRefresh && cached?.expiresAt > Date.now()) return cached.payload;
  let games;
  if (league === 'home' || league === 'big-events') {
    const leagues = HOME_LEAGUES;
    const results = await Promise.allSettled(leagues.map(async sport => {
      const data = await getScoreboard(date, sport, options);
      return data.games.map(game => ({ ...game, league: game.league || sport }));
    }));
    games = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
    if (league === 'big-events') {
      games = games.filter(g => g.status !== 'final' && (g.featured || /world cup|super bowl|stanley cup final|world series|nba finals|championship|\bfinals?\b/i.test((g.seriesText || '') + ' ' + (g.eventName || ''))));
    }
  } else {
    const feeds = SPORT_FEEDS[league];
    if (!feeds) throw new Error('Unknown sport: ' + league);
    const results = await Promise.allSettled(feeds.map(async feed => {
      const compact = date.replace(/-/g, '');
      let dateQuery = compact;
      if (['golf', 'mma', 'racing', 'tennis'].includes(league)) {
        const end = new Date(date + 'T12:00:00Z');
        end.setUTCDate(end.getUTCDate() + 30);
        dateQuery += '-' + end.toISOString().slice(0, 10).replace(/-/g, '');
      }
      const ncaa = league === 'ncaam' || league === 'ncaaw' || league === 'ncaaf';
      const data = await fetchJson('https://site.api.espn.com/apis/site/v2/sports/' + feed + '/scoreboard?dates=' + dateQuery + (ncaa ? '&limit=500' : ''));
      return (data.events || []).map(event => normalizeAdditionalEvent(event, league, feed));
    }));
    if (results.every(r => r.status === 'rejected')) throw results[0].reason;
    games = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  }
  const unique = [...new Map(games.map(g => [g.gameId, g])).values()];
  const payload = { league, gameDate: date, source: 'espn', updatedAt: new Date().toISOString(), games: sortGames(unique) };
  scoreboardCache.set(key, { payload, expiresAt: Date.now() + (unique.some(g => g.status === 'live') ? LIVE_CACHE_TTL_MS : DATE_CACHE_TTL_MS) });
  return payload;
}

async function getScoreboard(requestedDate, league = 'nba', options = {}) {
  const normalizedLeague = String(league || 'nba').trim().toLowerCase();
  if (normalizedLeague === 'nfl') {
    return getNflScoreboard(requestedDate, options);
  }
  if (normalizedLeague !== 'nba') return getAdditionalScoreboard(requestedDate, normalizedLeague, options);

  const todayEt = getTodayEasternDateString();
  const targetDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
    ? requestedDate
    : todayEt;
  const isToday = targetDate === todayEt;
  const cacheKey = `nba:${targetDate}`;
  const now = Date.now();

  const cached = scoreboardCache.get(cacheKey);
  if (!options.forceRefresh && cached && cached.expiresAt > now) {
    return cached.payload;
  }

  const rankPromise = getDivisionRankings('nba');
  let result = null;

  if (isToday) {
    try {
      const data = await fetchJson(NBA_TODAY_URL, NBA_HEADERS);
      const sb = data?.scoreboard || {};
      // NBA CDN todaysScoreboard_00.json can remain on yesterday's date until ~noon ET.
      if (sb.gameDate === targetDate) {
        const games = sortGames((sb.games || []).map(normalizeNbaGame));
        result = {
          gameDate: sb.gameDate,
          source: 'nba-cdn',
          updatedAt: new Date().toISOString(),
          games,
        };
      }
    } catch {
      // Fall through to ESPN scoreboard
    }
  }

  if (!result) {
    try {
      const compactDate = targetDate.replace(/-/g, '');
      const url = `${ESPN_SCOREBOARD_URL}?dates=${compactDate}`;
      const data = await fetchJson(url);
      const todaysEvents = filterEventsByEasternDate(data?.events || [], targetDate);
      const games = sortGames(todaysEvents.map((ev) => normalizeEspnEvent(ev, 'nba')));
      result = {
        gameDate: targetDate,
        source: 'espn',
        updatedAt: new Date().toISOString(),
        games,
      };
    } catch {
      // Fall through to NBA season schedule JSON
    }
  }

  if (!result) {
    const scheduleMap = await fetchNbaScheduleMap();
    const rawGames = scheduleMap.get(targetDate) || [];
    const games = sortGames(rawGames.map(normalizeScheduleGame));
    result = {
      gameDate: targetDate,
      source: 'nba-schedule',
      updatedAt: new Date().toISOString(),
      games,
    };
  }

  const rankMap = await rankPromise;
  result.games = attachDivisionRanks(result.games, rankMap);

  const ttl = isToday ? LIVE_CACHE_TTL_MS : DATE_CACHE_TTL_MS;
  scoreboardCache.set(cacheKey, {
    payload: result,
    expiresAt: now + ttl,
  });

  return result;
}

function summarizeNbaBoxscoreTeam(team) {
  if (!team) return null;
  const players = (team.players || [])
    .filter((p) => p.played === '1' || p.status === 'ACTIVE')
    .map((p) => ({
      name: p.nameI || p.name || '',
      jersey: p.jerseyNum || '',
      position: p.position || '',
      minutes: parseGameClock(p.statistics?.minutesCalculated || p.statistics?.minutes || ''),
      points: p.statistics?.points ?? 0,
      rebounds: p.statistics?.reboundsTotal ?? 0,
      assists: p.statistics?.assists ?? 0,
    }))
    .sort((a, b) => b.points - a.points)
    .slice(0, 5);

  return {
    tricode: team.teamTricode || '',
    name: `${team.teamCity || ''} ${team.teamName || ''}`.trim(),
    score: team.score ?? 0,
    fgPct: team.statistics?.fieldGoalsPercentage ?? null,
    threePct: team.statistics?.threePointersPercentage ?? null,
    rebounds: team.statistics?.reboundsTotal ?? null,
    assists: team.statistics?.assists ?? null,
    topPlayers: players,
  };
}

async function getBoxscore(gameId) {
  if (!gameId || !/^[0-9a-zA-Z_-]+$/.test(gameId)) {
    throw new Error('Invalid gameId');
  }

  // NBA gameIds are 10 digits starting with 00; ESPN ids are typically 9 digits starting with 401...
  if (/^00\d{8}$/.test(gameId)) {
    const url = `https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${gameId}.json`;
    const data = await fetchJson(url, NBA_HEADERS);
    const g = data?.game;
    if (!g) throw new Error('Boxscore unavailable');
    return {
      gameId,
      source: 'nba-cdn',
      awayTeam: summarizeNbaBoxscoreTeam(g.awayTeam),
      homeTeam: summarizeNbaBoxscoreTeam(g.homeTeam),
    };
  }

  const data = await fetchJson(`${ESPN_SUMMARY_URL}?event=${encodeURIComponent(gameId)}`);
  const boxPlayers = data?.boxscore?.players || [];
  const teams = boxPlayers.map((entry) => {
    const statBlock = entry.statistics?.[0] || {};
    const keys = statBlock.keys || [];
    const ptsIdx = keys.indexOf('points');
    const rebIdx = keys.indexOf('rebounds');
    const astIdx = keys.indexOf('assists');
    const minIdx = keys.indexOf('minutes');
    const topPlayers = (statBlock.athletes || [])
      .map((a) => ({
        name: a.athlete?.shortName || a.athlete?.displayName || '',
        jersey: a.athlete?.jersey || '',
        position: a.athlete?.position?.abbreviation || '',
        minutes: minIdx >= 0 ? a.stats?.[minIdx] || '' : '',
        points: ptsIdx >= 0 ? Number(a.stats?.[ptsIdx] || 0) : 0,
        rebounds: rebIdx >= 0 ? Number(a.stats?.[rebIdx] || 0) : 0,
        assists: astIdx >= 0 ? Number(a.stats?.[astIdx] || 0) : 0,
      }))
      .sort((a, b) => b.points - a.points)
      .slice(0, 5);

    return {
      tricode: entry.team?.abbreviation || '',
      name: entry.team?.displayName || '',
      topPlayers,
    };
  });

  return {
    gameId,
    source: 'espn',
    awayTeam: teams[0] || null,
    homeTeam: teams[1] || null,
  };
}

module.exports = {
  parseGameClock,
  formatQuarter,
  formatFinalLabel,
  normalizeNbaGame,
  normalizeEspnEvent,
  normalizeScheduleGame,
  getTodayEasternDateString,
  filterEventsByEasternDate,
  parseConferenceSeeds,
  parseDivisionRankings,
  attachDivisionRanks,
  getNflScoreboard,
  getScoreboard,
  getBoxscore,
  HOME_LEAGUES,
};
