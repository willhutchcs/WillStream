const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseGameClock,
  formatQuarter,
  formatFinalLabel,
  normalizeNbaGame,
  normalizeEspnEvent,
  filterEventsByEasternDate,
  parseConferenceSeeds,
  parseDivisionRankings,
  attachDivisionRanks,
} = require('../src/core/scoreboardClient');
const { buildFindKeywords, resolvePlayQueue, isGameWatchedInSlots, countActiveSlots, splitHomeGames } = require('../src/renderer/scoreboard');
const { HOME_LEAGUES } = require('../src/core/scoreboardClient');

test('parseGameClock formats NBA CDN ISO durations cleanly', () => {
  assert.equal(parseGameClock('PT02M14.00S'), '2:14');
  assert.equal(parseGameClock('PT11M000.00S'), '11:00');
  assert.equal(parseGameClock('PT00M45.20S'), '45.2');
  assert.equal(parseGameClock('PT00M00.00S'), '0:00');
  assert.equal(parseGameClock(''), '');
  assert.equal(parseGameClock(null), '');
});

test('formatQuarter handles regulation and overtime periods', () => {
  assert.equal(formatQuarter(1), 'Q1');
  assert.equal(formatQuarter(4), 'Q4');
  assert.equal(formatQuarter(5), 'OT');
  assert.equal(formatQuarter(6), '2OT');
  assert.equal(formatQuarter(0), '');
});

test('formatFinalLabel reflects overtime when period > 4', () => {
  assert.equal(formatFinalLabel(4, 'Final'), 'Final');
  assert.equal(formatFinalLabel(5, 'Final'), 'Final/OT');
  assert.equal(formatFinalLabel(6, 'Final'), 'Final/2OT');
});

test('normalizeNbaGame handles upcoming, live, halftime, and final games', () => {
  const upcoming = normalizeNbaGame({
    gameId: '0022600354',
    gameStatus: 1,
    gameStatusText: '9:00 pm ET',
    period: 0,
    gameClock: '',
    gameTimeUTC: '2026-12-14T02:00:00Z',
    awayTeam: { teamId: 1610612740, teamTricode: 'NOP', teamCity: 'New Orleans', teamName: 'Pelicans', wins: 10, losses: 15, score: 0 },
    homeTeam: { teamId: 1610612758, teamTricode: 'SAC', teamCity: 'Sacramento', teamName: 'Kings', wins: 14, losses: 11, score: 0 },
  });
  assert.equal(upcoming.status, 'upcoming');
  assert.equal(upcoming.statusLabel, '9:00 pm ET');
  assert.equal(upcoming.awayTeam.isWinner, false);
  assert.equal(upcoming.homeTeam.logoUrl, 'https://cdn.nba.com/logos/nba/1610612758/primary/L/logo.svg');

  const live = normalizeNbaGame({
    gameId: '0022600352',
    gameStatus: 2,
    gameStatusText: '3rd Qtr   ',
    period: 3,
    gameClock: 'PT02M14.00S',
    awayTeam: { teamId: 1610612745, teamTricode: 'HOU', score: 85 },
    homeTeam: { teamId: 1610612741, teamTricode: 'CHI', score: 80 },
  });
  assert.equal(live.status, 'live');
  assert.equal(live.quarter, 'Q3');
  assert.equal(live.clock, '2:14');
  assert.equal(live.statusLabel, 'Q3 • 2:14');

  const halftime = normalizeNbaGame({
    gameId: '0022600353',
    gameStatus: 2,
    gameStatusText: 'Halftime',
    period: 2,
    gameClock: '',
    awayTeam: { teamId: 1610612746, teamTricode: 'LAC', score: 54 },
    homeTeam: { teamId: 1610612759, teamTricode: 'SAS', score: 51 },
  });
  assert.equal(halftime.statusLabel, 'Halftime');
  assert.equal(halftime.quarter, 'Half');

  const finalGame = normalizeNbaGame({
    gameId: '0022600349',
    gameStatus: 3,
    gameStatusText: 'Final',
    period: 5,
    awayTeam: { teamId: 1610612738, teamTricode: 'BOS', score: 115 },
    homeTeam: { teamId: 1610612751, teamTricode: 'BKN', score: 110 },
  });
  assert.equal(finalGame.status, 'final');
  assert.equal(finalGame.statusLabel, 'Final/OT');
  assert.equal(finalGame.awayTeam.isWinner, true);
  assert.equal(finalGame.homeTeam.isWinner, false);
});

test('normalizeEspnEvent maps ESPN scoreboard structure cleanly', () => {
  const normalized = normalizeEspnEvent({
    id: '401704900',
    date: '2026-12-14T00:00:00Z',
    competitions: [
      {
        status: {
          period: 4,
          displayClock: '1:05',
          type: { state: 'in', shortDetail: '1:05 - 4th' },
        },
        competitors: [
          { homeAway: 'home', score: '101', team: { id: '2', abbreviation: 'BOS', location: 'Boston', shortDisplayName: 'Celtics', logo: 'https://example.com/bos.png' } },
          { homeAway: 'away', score: '99', team: { id: '13', abbreviation: 'LAL', location: 'Los Angeles', shortDisplayName: 'Lakers', logo: 'https://example.com/lal.png' } },
        ],
      },
    ],
  });

  assert.equal(normalized.status, 'live');
  assert.equal(normalized.statusLabel, 'Q4 • 1:05');
  assert.equal(normalized.awayTeam.tricode, 'LAL');
  assert.equal(normalized.homeTeam.tricode, 'BOS');

  const espnNbaShortAbbr = normalizeEspnEvent({
    id: '401810000',
    date: '2026-12-16T01:00Z',
    competitions: [
      {
        status: { type: { state: 'pre', shortDetail: '8:00 PM EST' } },
        competitors: [
          { homeAway: 'home', score: '0', team: { id: '5', abbreviation: 'CLE', location: 'Cleveland', shortDisplayName: 'Cavaliers' } },
          { homeAway: 'away', score: '0', team: { id: '24', abbreviation: 'SA', location: 'San Antonio', shortDisplayName: 'Spurs' } },
        ],
      },
    ],
  }, 'nba');
  assert.equal(espnNbaShortAbbr.awayTeam.tricode, 'SAS');
  assert.equal(espnNbaShortAbbr.homeTeam.tricode, 'CLE');

  const nflFinal = normalizeEspnEvent({
    id: '401873109',
    date: '2026-12-11T01:15Z',
    competitions: [
      {
        status: {
          period: 4,
          displayClock: '0:00',
          type: { state: 'post', shortDetail: 'Final' },
        },
        competitors: [
          { homeAway: 'home', score: '9', team: { id: '17', abbreviation: 'NE', location: 'New England', shortDisplayName: 'Patriots', logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/ne.png' } },
          { homeAway: 'away', score: '10', team: { id: '16', abbreviation: 'MIN', location: 'Minnesota', shortDisplayName: 'Vikings', logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/min.png' } },
        ],
      },
    ],
  });

  assert.equal(nflFinal.status, 'final');
  assert.equal(nflFinal.statusLabel, 'Final');
  assert.equal(nflFinal.awayTeam.isWinner, true);
  assert.equal(nflFinal.homeTeam.isWinner, false);
});

test('filterEventsByEasternDate keeps only games occurring on the target Eastern date', () => {
  const events = [
    { id: 'mnf-tonight', date: '2026-12-15T01:15Z' }, // 8:15 PM ET on 2026-12-14
    { id: 'tnf-past', date: '2026-12-11T01:15Z' },    // 8:15 PM ET on 2026-12-10
    { id: 'sun-past', date: '2026-12-13T18:00Z' },    // 1:00 PM ET on 2026-12-13
  ];
  const filtered = filterEventsByEasternDate(events, '2026-12-14');
  assert.deepEqual(filtered.map((e) => e.id), ['mnf-tonight']);
});

test('parseDivisionRankings sorts division entries and maps ESPN NBA tricodes', () => {
  const sampleStandings = {
    children: [
      {
        name: 'Eastern Conference',
        children: [
          {
            name: 'Atlantic',
            standings: {
              entries: [
                {
                  team: { abbreviation: 'NY' },
                  stats: [
                    { name: 'gamesBehind', value: 4.5 },
                    { name: 'winPercent', value: 0.52 },
                    { name: 'playoffSeed', value: 7 },
                  ],
                },
                {
                  team: { abbreviation: 'PHI' },
                  stats: [
                    { name: 'gamesBehind', value: undefined },
                    { name: 'winPercent', value: 0.692 },
                    { name: 'playoffSeed', value: 1 },
                  ],
                },
                {
                  team: { abbreviation: 'BOS' },
                  stats: [
                    { name: 'gamesBehind', value: 0.5 },
                    { name: 'winPercent', value: 0.68 },
                    { name: 'playoffSeed', value: 2 },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const rankMap = parseDivisionRankings(sampleStandings, 'nba');
  assert.deepEqual(rankMap.get('PHI'), { rank: 1, label: '#1', division: 'Atlantic' });
  assert.deepEqual(rankMap.get('BOS'), { rank: 2, label: '#2', division: 'Atlantic' });
  assert.deepEqual(rankMap.get('NYK'), { rank: 3, label: '#3', division: 'Atlantic' });
  assert.deepEqual(rankMap.get('NY'), { rank: 3, label: '#3', division: 'Atlantic' });

  const enriched = attachDivisionRanks(
    [{ awayTeam: { tricode: 'NYK' }, homeTeam: { tricode: 'BOS' } }],
    rankMap
  );
  assert.equal(enriched[0].awayTeam.divisionRank, 3);
  assert.equal(enriched[0].awayTeam.standingLabel, '#3');
  assert.equal(enriched[0].awayTeam.divisionName, 'Atlantic');
  assert.equal(enriched[0].homeTeam.divisionRank, 2);
});

test('parseConferenceSeeds assigns East and West conference seeds for NBA', () => {
  const sampleConferenceStandings = {
    children: [
      {
        name: 'Eastern Conference',
        standings: {
          entries: [
            { team: { abbreviation: 'CLE' }, stats: [{ name: 'playoffSeed', value: 9 }] },
            { team: { abbreviation: 'BOS' }, stats: [{ name: 'playoffSeed', value: 1 }] },
          ],
        },
      },
      {
        name: 'Western Conference',
        standings: {
          entries: [
            { team: { abbreviation: 'SA' }, stats: [{ name: 'playoffSeed', value: 1 }] },
            { team: { abbreviation: 'DEN' }, stats: [{ name: 'playoffSeed', value: 8 }] },
          ],
        },
      },
    ],
  };

  const seedMap = parseConferenceSeeds(sampleConferenceStandings, 'nba');
  assert.deepEqual(seedMap.get('BOS'), { rank: 1, label: '#1', division: 'Eastern Conference' });
  assert.deepEqual(seedMap.get('CLE'), { rank: 9, label: '#9', division: 'Eastern Conference' });
  assert.deepEqual(seedMap.get('SAS'), { rank: 1, label: '#1', division: 'Western Conference' });
  assert.deepEqual(seedMap.get('DEN'), { rank: 8, label: '#8', division: 'Western Conference' });

  const enriched = attachDivisionRanks(
    [{ awayTeam: { tricode: 'SAS' }, homeTeam: { tricode: 'CLE' } }],
    seedMap
  );
  assert.equal(enriched[0].awayTeam.standingLabel, '#1');
  assert.equal(enriched[0].awayTeam.divisionName, 'Western Conference');
  assert.equal(enriched[0].homeTeam.standingLabel, '#9');
  assert.equal(enriched[0].homeTeam.divisionName, 'Eastern Conference');
});

test('buildFindKeywords formats NBA and NFL city names and tricodes cleanly', () => {
  assert.equal(
    buildFindKeywords({
      awayTeam: { city: 'Toronto', tricode: 'TOR' },
      homeTeam: { city: 'Charlotte', tricode: 'CHA' },
    }),
    'toronto, tor, charlotte, cha'
  );
  assert.equal(
    buildFindKeywords({
      awayTeam: { city: 'LA', tricode: 'LAC' },
      homeTeam: { city: 'Boston', tricode: 'BOS' },
    }),
    'los angeles, lac, boston, bos'
  );
  assert.equal(
    buildFindKeywords({
      awayTeam: { city: 'Pittsburgh', tricode: 'PIT' },
      homeTeam: { city: 'Jacksonville', tricode: 'JAX' },
    }),
    'pittsburgh, pit, jacksonville, jax'
  );
});

test('countActiveSlots counts active streams regardless of picker state', () => {
  assert.equal(countActiveSlots(null), 0);
  assert.equal(countActiveSlots({ active: false, slots: [{ id: 'slot-1' }, { id: 'slot-2' }] }), 0);
  assert.equal(countActiveSlots({ active: true, isPickerOpen: false, slots: [] }), 0);
  assert.equal(
    countActiveSlots({ active: true, isPickerOpen: false, slots: [{ id: 'slot-1' }, { id: 'slot-2' }] }),
    2
  );
});

test('home feed aggregates every supported league and splits live events from the rest of the day', () => {
  for (const league of ['nba', 'nfl', 'soccer', 'ncaam', 'ncaaw', 'ncaaf', 'golf', 'mma', 'nhl', 'mlb', 'tennis', 'racing']) {
    assert.ok(HOME_LEAGUES.includes(league), `home feed missing ${league}`);
  }
  const split = splitHomeGames([
    { gameId: 'a', status: 'live' },
    { gameId: 'b', status: 'upcoming' },
    { gameId: 'c', status: 'live' },
    { gameId: 'd', status: 'final' },
  ]);
  assert.deepEqual(split.live.map((g) => g.gameId), ['a', 'c']);
  assert.deepEqual(split.others.map((g) => g.gameId), ['b', 'd']);
  assert.deepEqual(splitHomeGames(null), { live: [], others: [] });
});

test('resolvePlayQueue starts multistream with marked cards plus target card, or only marked cards if already selected', () => {
  const g1 = { gameId: 'g1', awayTeam: { city: 'Boston', tricode: 'BOS' }, homeTeam: { city: 'Miami', tricode: 'MIA' } };
  const g2 = { gameId: 'g2', awayTeam: { city: 'San Antonio', tricode: 'SAS' }, homeTeam: { city: 'Cleveland', tricode: 'CLE' } };
  const g3 = { gameId: 'g3', awayTeam: { city: 'Denver', tricode: 'DEN' }, homeTeam: { city: 'Portland', tricode: 'POR' } };

  assert.equal(resolvePlayQueue([], g1), null);

  const marked = [{ gameId: 'g1', keywords: 'boston, bos, miami, mia', game: g1 }];
  const withOther = resolvePlayQueue(marked, g2);
  assert.deepEqual(withOther.map((x) => x.gameId), ['g1', 'g2']);

  const markedTwo = [...marked, { gameId: 'g2', keywords: 'san antonio, sas, cleveland, cle', game: g2 }];
  const whileOnMarked = resolvePlayQueue(markedTwo, g1);
  assert.deepEqual(whileOnMarked.map((x) => x.gameId), ['g1', 'g2']);

  const markedFour = [
    ...markedTwo,
    { gameId: 'g3', keywords: 'denver, den, portland, por', game: g3 },
    { gameId: 'g4', keywords: 'a, b', game: { gameId: 'g4' } },
  ];
  const overflow = resolvePlayQueue(markedFour, { gameId: 'g5', awayTeam: { city: 'X', tricode: 'XXX' }, homeTeam: { city: 'Y', tricode: 'YYY' } });
  assert.equal(overflow.overflow, true);
});

test('isGameWatchedInSlots excludes games already playing in single or multistream', () => {
  const sasCle = {
    gameId: '401810000',
    awayTeam: { city: 'San Antonio', tricode: 'SAS' },
    homeTeam: { city: 'Cleveland', tricode: 'CLE' },
  };
  const denPor = {
    gameId: '401810001',
    awayTeam: { city: 'Denver', tricode: 'DEN' },
    homeTeam: { city: 'Portland', tricode: 'POR' },
  };

  assert.equal(isGameWatchedInSlots(sasCle, [{ gameId: '401810000', label: 'Stream 1' }]), true);
  assert.equal(isGameWatchedInSlots(sasCle, [{ gameId: '', label: 'SAS @ CLE' }]), true);
  assert.equal(isGameWatchedInSlots(denPor, [{ gameId: '401810000', label: 'SAS @ CLE' }]), false);
});

test('renderer index.html integrates NBA/NFL tabs, separate Settings button, multistream drawer, and no top multistream/launchbar', () => {
  const html = fs.readFileSync(
    path.join(__dirname, '../src/renderer/index.html'),
    'utf8'
  );
  assert.match(html, /id="tab-home"/);
  assert.match(html, /id="tab-home"[^>]*is-active[^>]*data-league="home"/);
  assert.match(html, /id="tab-nba"/);
  assert.match(html, /id="tab-nfl"/);
  assert.match(html, /id="btn-scoreboard-settings"/);
  assert.match(html, /id="multistream-drawer"/);
  assert.match(html, /id="drawer-games-list"/);
  assert.match(html, /id="error-banner"/);
  assert.match(html, /id="stream-strip"/);
  assert.match(html, /id="clutch-banner"/);
  assert.match(html, /id="btn-clutch-add"/);
  assert.match(html, /id="btn-clutch-switch"/);
  assert.match(html, /id="btn-clutch-dismiss"/);
  assert.match(html, /id="loading-screen"/);
  assert.match(html, /id="loading-icon-img"/);
  assert.match(html, /id="loading-message"/);
  assert.match(html, /src="scoreboard\.js"/);
  assert.match(html, /https:\/\/cdn\.nba\.com https:\/\/a\.espncdn\.com/);
  assert.doesNotMatch(html, /datePicker/);
  assert.doesNotMatch(html, /id="quick-input"/);
  assert.doesNotMatch(html, /class="launchbar"/);
  assert.doesNotMatch(html, /id="btn-multistream-toggle"/);

  const leagueTabsMatch = html.match(/<div class="league-tabs"[\s\S]*?<\/div>/);
  assert.ok(leagueTabsMatch);
  assert.doesNotMatch(leagueTabsMatch[0], /Settings/i);

  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const scoreboardJs = fs.readFileSync(path.join(__dirname, '../src/renderer/scoreboard.js'), 'utf8');
  assert.match(appJs, /showNotification\s*\(/);
  assert.match(scoreboardJs, /WillStreamPlayer\?\.showNotification/);
  assert.match(scoreboardJs, /Failed to add .* to multistream/);

  for (const [scriptName, js] of [['app.js', appJs], ['scoreboard.js', scoreboardJs]]) {
    assert.doesNotMatch(js, /\bquickInput\b/);
    assert.doesNotMatch(js, /\bbtnWatch\b/);
    assert.doesNotMatch(js, /\bbtnSavePreset\b/);
    const ids = [...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
    for (const id of ids) {
      assert.ok(html.includes(`id="${id}"`), `${scriptName} references missing DOM id "${id}"`);
    }
  }

  for (const section of [
    'section-general',
    'section-headers',
    'section-finder',
    'section-presets',
    'section-adblock',
    'section-willblock',
    'section-themes',
    'section-vpn',
    'section-api',
  ]) {
    assert.match(html, new RegExp(`id="${section}"`));
  }
  assert.doesNotMatch(html, /Willblock AI/);
  assert.doesNotMatch(html, /id="finder-keywords"/);
  assert.doesNotMatch(html, /id="btn-finder-run"/);
  assert.doesNotMatch(html, /id="welcome-preset-grid"/);
  assert.match(html, /id="sel-willblock-mode"/);
  assert.match(html, /id="btn-menu-music"/);
  assert.match(html, /data-theme-choice="christmas"/);
  assert.match(html, /xmas-lights-row/);
  assert.match(html, /xmas-snowman-mascot/);
  assert.match(html, /xmas-snow/);
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
  assert.match(html, /B borderless/);
  assert.match(css, /#loading-screen\s*\{[^}]*top:\s*var\(--chrome-height/);
  assert.match(css, /\.scoreboard-footer\s*\{[^}]*margin-top:\s*auto/);
  assert.match(appJs, /willblockNavPill/);
  assert.match(appJs, /applyTheme/);
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  assert.match(mainJs, /key === 'b' && !isSettingsOpen/);
  assert.match(mainJs, /input\.key === 'F11'/);
  const ipcSection = mainJs.slice(mainJs.indexOf('function registerIpc()'));
  assert.ok(ipcSection.length > 1000);
  assert.doesNotMatch(ipcSection, /sendChatOverlayData\(target\)/);
  assert.match(mainJs, /ipcMain\.handle\('ui:set-stream-loading'/);
  assert.match(appJs, /setStreamLoading\?\.\(true\)/);
  assert.match(appJs, /setStreamLoading\?\.\(false\)/);
  assert.match(appJs, /syncStreamState\?\.\(\)/);
  assert.match(scoreboardJs, /function countActiveSlots/);
  assert.match(scoreboardJs, /function syncStreamState/);
});
