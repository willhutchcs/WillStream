'use strict';

const fs = require('node:fs');
const path = require('node:path');

const INPUT_SIZE = 224;
const PIXEL_COUNT = INPUT_SIZE * INPUT_SIZE;
const REQUIRED_CONSECUTIVE_ADS = 3;
const REQUIRED_CONSECUTIVE_GAMES = 4;

const NBA_TEAM_NAMES = new Set([
  'hawks', 'celtics', 'nets', 'hornets', 'bulls', 'cavaliers', 'cavs', 'mavericks', 'mavs',
  'nuggets', 'pistons', 'warriors', 'rockets', 'pacers', 'clippers', 'lakers', 'grizzlies',
  'heat', 'bucks', 'timberwolves', 'wolves', 'pelicans', 'knicks', 'thunder', 'magic',
  '76ers', 'sixers', 'suns', 'trail blazers', 'blazers', 'kings', 'spurs', 'raptors',
  'jazz', 'wizards',
]);

const NBA_ONLY_CITIES = [
  'toronto', 'charlotte', 'milwaukee', 'orlando', 'oklahoma city', 'portland',
  'sacramento', 'san antonio', 'golden state', 'memphis', 'brooklyn', 'utah',
];

const NBA_TRICODES = new Set([
  'atl', 'bos', 'bkn', 'cha', 'chi', 'cle', 'dal', 'den', 'det', 'gsw',
  'hou', 'ind', 'lac', 'lal', 'mem', 'mia', 'mil', 'min', 'nop', 'nyk',
  'okc', 'orl', 'phi', 'phx', 'por', 'sac', 'sas', 'tor', 'uta', 'was',
]);

const NFL_MARKERS = new Set([
  'nfl', 'football', 'touchdown', 'chiefs', 'bills', 'ravens', 'bengals', 'browns',
  'steelers', 'texans', 'colts', 'jaguars', 'titans', 'broncos', 'raiders', 'chargers',
  'cowboys', 'giants', 'eagles', 'commanders', 'bears', 'lions', 'packers', 'vikings',
  'falcons', 'panthers', 'saints', 'buccaneers', 'bucs', 'cardinals', 'rams', '49ers', 'seahawks',
  'ari', 'bal', 'buf', 'car', 'cin', 'gb', 'jax', 'kc', 'lv', 'lar', 'ne', 'nyg', 'nyj',
  'no', 'pit', 'sea', 'sf', 'tb', 'ten',
]);

const SPORT_DEFINITIONS = [
  { id: 'basketball', label: 'Basketball', modelAliases: ['nba', 'basketball'] },
  { id: 'soccer', label: 'Soccer / Football (Fútbol)', modelAliases: ['soccer', 'football', 'futbol'] },
  { id: 'american_football', label: 'American Football', modelAliases: ['american_football', 'nfl'] },
  { id: 'baseball', label: 'Baseball', modelAliases: ['baseball', 'mlb'] },
  { id: 'hockey', label: 'Ice Hockey', modelAliases: ['hockey', 'nhl'] },
  { id: 'tennis', label: 'Tennis', modelAliases: ['tennis'] },
  { id: 'combat_sports', label: 'MMA / Boxing / Wrestling', modelAliases: ['combat_sports', 'mma', 'boxing'] },
  { id: 'motorsports', label: 'Motorsports (F1, MotoGP, NASCAR)', modelAliases: ['motorsports', 'f1', 'racing'] },
  { id: 'golf', label: 'Golf', modelAliases: ['golf'] },
  { id: 'cricket', label: 'Cricket', modelAliases: ['cricket'] },
  { id: 'rugby', label: 'Rugby', modelAliases: ['rugby'] },
  { id: 'volleyball', label: 'Volleyball', modelAliases: ['volleyball'] },
  { id: 'darts', label: 'Darts', modelAliases: ['darts'] },
  { id: 'snooker', label: 'Snooker / Pool', modelAliases: ['snooker', 'billards', 'pool'] },
  { id: 'esports', label: 'Esports', modelAliases: ['esports', 'gaming'] },
  { id: 'cycling', label: 'Cycling', modelAliases: ['cycling'] },
];

const BROADCAST_SPORTS = SPORT_DEFINITIONS.map(({ id, label }) => ({ id, label }));
const SPORT_IDS = new Set(SPORT_DEFINITIONS.map((sport) => sport.id));

const LEAGUE_SPORT_RULES = [
  ['american_football', /\b(nfl|ncaaf|american football|college football)\b/],
  ['basketball', /\b(nba|wnba|ncaam|ncaaw|basketball|euroleague|eurobasket|nbl)\b/],
  ['baseball', /\b(mlb|baseball)\b/],
  ['hockey', /\b(nhl|ahl|khl|hockey)\b/],
  ['tennis', /\b(tennis|atp|wta)\b/],
  ['combat_sports', /\b(mma|ufc|boxing|wrestling|wwe|aew|bellator|one championship|kickboxing)\b/],
  ['motorsports', /\b(f1|formula 1|formula one|motogp|nascar|indycar|racing|motorsport)\b/],
  ['golf', /\b(golf|pga|lpga)\b/],
  ['cricket', /\b(cricket|ipl|t20)\b/],
  ['rugby', /\b(rugby|nrl|six nations)\b/],
  ['volleyball', /\b(volleyball|fivb|cev)\b/],
  ['darts', /\b(darts|pdc)\b/],
  ['snooker', /\b(snooker|billiards)\b/],
  ['esports', /\b(esports|valorant|league of legends|dota|cs2|counter strike)\b/],
  ['cycling', /\b(cycling|tour de france|giro d italia|vuelta|uci)\b/],
  ['soccer', /\b(soccer|f[uú]tbol|football|fifa|uefa|premier league|la liga|serie a|bundesliga|ligue 1|mls|efl|fa cup|champions league|europa league|copa|libertadores|carabao)\b/],
];

const TEXT_SPORT_RULES = [
  ['american_football', /\b(nfl|ncaaf|super bowl|american football|college football|touchdown|quarterback)\b/i],
  ['basketball', /\b(nba|wnba|ncaam|ncaaw|basketball|euroleague|eurobasket|march madness)\b/i],
  ['hockey', /\b(nhl|hockey|stanley cup)\b/i],
  ['baseball', /\b(mlb|baseball|world series|home run)\b/i],
  ['tennis', /\b(tennis|atp|wta|wimbledon|roland garros|australian open|french open)\b/i],
  ['combat_sports', /\b(ufc|mma|boxing|wwe|aew|wrestling|bellator|kickboxing|fight night)\b/i],
  ['motorsports', /\b(f1|formula 1|formula one|motogp|nascar|indycar|grand prix)\b/i],
  ['golf', /\b(golf|pga|lpga|ryder cup|masters tournament)\b/i],
  ['cricket', /\b(cricket|ipl|t20|ashes|test match)\b/i],
  ['rugby', /\b(rugby|nrl|six nations|super rugby)\b/i],
  ['volleyball', /\b(volleyball|fivb|cev)\b/i],
  ['darts', /\b(darts|pdc)\b/i],
  ['snooker', /\b(snooker|billiards)\b/i],
  ['esports', /\b(esports|e sports|valorant|league of legends|dota 2|cs2|counter strike|lcs|lec)\b/i],
  ['cycling', /\b(cycling|tour de france|giro d italia|vuelta a espana)\b/i],
  ['soccer', /\b(soccer|f[uú]tbol|fifa|uefa|premier league|la liga|serie a|bundesliga|ligue 1|mls|efl|fa cup|champions league|europa league|copa libertadores|copa america|world cup|football)\b/i],
];

const SOCCER_TEAM_MARKERS = [
  'arsenal', 'aston villa', 'barcelona', 'bayern', 'bayern munich', 'bayer leverkusen',
  'benfica', 'betis', 'boca juniors', 'borussia dortmund', 'bournemouth', 'brentford',
  'brighton', 'burnley', 'celtic', 'chelsea', 'crystal palace', 'everton', 'fiorentina',
  'flamengo', 'frankfurt', 'fulham', 'inter milan', 'juventus', 'lazio', 'leeds', 'leicester',
  'liverpool', 'lyon', 'manchester city', 'manchester united', 'marseille', 'milan', 'monaco',
  'napoli', 'newcastle', 'nottingham forest', 'psg', 'paris saint germain', 'porto', 'real madrid',
  'real sociedad', 'roma', 'sevilla', 'sporting cp', 'tottenham', 'valencia',
  'villarreal', 'west ham', 'wolves', 'atalanta', 'athletic bilbao', 'ajax', 'psv', 'feyenoord',
  'river plate', 'barnet', 'norwich', 'watford', 'sheffield', 'sunderland', 'middlesbrough',
  'stoke', 'swansea', 'cardiff', 'leicester city', 'notts county', 'blackpool',
];

const BASEBALL_TEAM_MARKERS = [
  'yankees', 'dodgers', 'red sox', 'cubs', 'mets', 'braves', 'astros', 'phillies', 'padres',
  'cardinals', 'brewers', 'mariners', 'orioles', 'rays', 'blue jays', 'twins', 'guardians',
  'white sox', 'tigers', 'royals', 'angels', 'athletics', 'rangers', 'rockies', 'diamondbacks',
];

const HOCKEY_TEAM_MARKERS = [
  'maple leafs', 'canadiens', 'bruins', 'oilers', 'penguins', 'blackhawks', 'red wings',
  'avalanche', 'lightning', 'golden knights', 'kraken', 'flames', 'canucks', 'senators',
  'sabres', 'devils', 'islanders', 'predators', 'wild', 'stars', 'blues', 'jets', 'ducks',
  'sharks', 'coyotes', 'blue jackets', 'hurricanes', 'panthers', 'flyers', 'capitals',
];

const AMERICAN_FOOTBALL_MARKERS = new Set([
  'nfl', 'ncaaf', 'touchdown', 'quarterback', 'chiefs', 'bills', 'ravens', 'bengals', 'browns',
  'steelers', 'texans', 'colts', 'jaguars', 'titans', 'broncos', 'raiders', 'chargers',
  'cowboys', 'commanders', 'bears', 'lions', 'packers', 'vikings', 'falcons', 'panthers',
  'saints', 'buccaneers', 'bucs', 'cardinals', 'rams', '49ers', 'seahawks', 'patriots',
]);

function normalizeLeagueToken(rawLeague) {
  return String(rawLeague || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function haystackIncludesPhrase(haystack, phrase) {
  if (!haystack || !phrase) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?:$|[^a-z0-9])`, 'i').test(haystack);
}

function sportFromLeague(rawLeague) {
  const league = normalizeLeagueToken(rawLeague);
  if (!league) return '';
  for (const [sport, pattern] of LEAGUE_SPORT_RULES) {
    if (pattern.test(league)) return sport;
  }
  return '';
}

/**
 * Detect the sport for a stream/slot from league, game ID, keywords, label, or title.
 * Returns a sport ID from BROADCAST_SPORTS or '' when unknown.
 */
function detectBroadcastSport(meta) {
  if (!meta || typeof meta !== 'object') return '';
  const byLeague = sportFromLeague(meta.league);
  if (byLeague) return byLeague;

  const gameId = String(meta.gameId || '').trim().toLowerCase();
  if (/^00\d{8}$/.test(gameId)) return 'basketball';
  const gameIdPrefix = gameId.includes(':') ? gameId.slice(0, gameId.indexOf(':')) : '';
  if (gameIdPrefix) {
    const byPrefix = sportFromLeague(gameIdPrefix) || (gameIdPrefix === 'ncaam' || gameIdPrefix === 'ncaaw' ? 'basketball' : gameIdPrefix === 'ncaaf' ? 'american_football' : '');
    if (byPrefix) return byPrefix;
  }

  const haystack = [meta.keywords, meta.label, meta.title]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!haystack) return '';
  const tokens = new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean));

  for (const [sport, pattern] of TEXT_SPORT_RULES) {
    if (pattern.test(haystack)) return sport;
  }

  // Team-based fallbacks when no explicit league/sport text was present.
  if (SOCCER_TEAM_MARKERS.some((team) => haystackIncludesPhrase(haystack, team))) {
    // Do not misclassify "Leicester City" or similar when an American/other
    // sport marker was already matched above.
    return 'soccer';
  }
  if (BASEBALL_TEAM_MARKERS.some((team) => haystackIncludesPhrase(haystack, team))) return 'baseball';
  if (HOCKEY_TEAM_MARKERS.some((team) => haystackIncludesPhrase(haystack, team))) return 'hockey';

  for (const name of NBA_TEAM_NAMES) {
    if (haystackIncludesPhrase(haystack, name)) return 'basketball';
  }
  let nbaTricodes = 0;
  for (const code of NBA_TRICODES) {
    if (tokens.has(code)) {
      nbaTricodes += 1;
      if (nbaTricodes >= 2) return 'basketball';
    }
  }
  for (const city of NBA_ONLY_CITIES) {
    if (haystackIncludesPhrase(haystack, city)) return 'basketball';
  }
  if (nbaTricodes === 1 && /\b(boston|miami|chicago|cleveland|dallas|denver|detroit|houston|indiana|los angeles|minnesota|new orleans|new york|philadelphia|phoenix|washington|atlanta)\b/.test(haystack)) {
    return 'basketball';
  }
  for (const marker of AMERICAN_FOOTBALL_MARKERS) {
    if (tokens.has(marker)) return 'american_football';
  }
  return '';
}

function normalizeSportId(sportId, fallback = 'basketball') {
  const raw = String(sportId || '').trim().toLowerCase().replace(/[-\s]+/g, '_');
  if (SPORT_IDS.has(raw)) return raw;
  const aliases = {
    nba: 'basketball',
    football: 'soccer',
    futbol: 'soccer',
    fútbol: 'soccer',
    nfl: 'american_football',
    mma: 'combat_sports',
    boxing: 'combat_sports',
    racing: 'motorsports',
    f1: 'motorsports',
    billiards: 'snooker',
    gaming: 'esports',
  };
  return aliases[raw] || fallback;
}

function getSportDefinition(sportId) {
  const id = normalizeSportId(sportId, '');
  return SPORT_DEFINITIONS.find((sport) => sport.id === id) || null;
}

function getSportLabel(sportId) {
  const def = getSportDefinition(sportId);
  return def ? def.label : '';
}

function getDefaultWillblockSports() {
  const out = {};
  for (const sport of SPORT_DEFINITIONS) out[sport.id] = true;
  return out;
}

function normalizeWillblockSports(raw) {
  const out = getDefaultWillblockSports();
  if (Array.isArray(raw)) {
    for (const id of Object.keys(out)) out[id] = raw.includes(id);
    return out;
  }
  if (raw && typeof raw === 'object') {
    for (const id of Object.keys(out)) {
      if (typeof raw[id] === 'boolean') out[id] = raw[id];
    }
  }
  return out;
}

function isWillblockSportEnabled(settings, sportId) {
  const id = normalizeSportId(sportId, '');
  if (!id) return false;
  const map = normalizeWillblockSports(settings?.willblockSports);
  return map[id] !== false;
}

function getWillblockSportModelCandidates(sportId) {
  const def = getSportDefinition(sportId);
  if (!def) return [];
  const files = [];
  for (const alias of def.modelAliases) {
    files.push(`${alias}_vs_ad.int8.onnx`);
    files.push(`${alias}_vs_ad.onnx`);
  }
  files.push(`${def.id}_vs_ad.int8.onnx`);
  files.push(`${def.id}_vs_ad.onnx`);
  return [...new Set(files)];
}

/**
 * Determine whether a stream slot or payload represents an NBA broadcast.
 * Rejects explicit NFL streams and conservatively checks league, NBA game IDs,
 * team nicknames, NBA cities, and NBA tricodes.
 */
function isNbaBroadcast(meta) {
  if (!meta || typeof meta !== 'object') return false;
  if (meta.league === 'nfl') return false;
  if (meta.league === 'nba') return true;
  if (/^00\d{8}$/.test(String(meta.gameId || '').trim())) return true;

  const haystack = [meta.keywords, meta.label, meta.title]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!haystack) return false;

  const tokens = new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean));
  if (tokens.has('nba') || tokens.has('basketball')) return true;

  for (const name of NBA_TEAM_NAMES) {
    if (haystack.includes(name)) return true;
  }

  for (const nflWord of NFL_MARKERS) {
    if (tokens.has(nflWord)) return false;
  }

  for (const city of NBA_ONLY_CITIES) {
    if (haystack.includes(city)) return true;
  }

  let matchedTricodes = 0;
  for (const code of NBA_TRICODES) {
    if (tokens.has(code)) {
      matchedTricodes += 1;
      if (matchedTricodes >= 2) return true;
    }
  }

  // Pair of city+tricode from typical WillStream keyword string like "boston, bos"
  if (matchedTricodes === 1 && /\b(boston|miami|chicago|cleveland|dallas|denver|detroit|houston|indiana|los angeles|minnesota|new orleans|new york|philadelphia|phoenix|washington|atlanta)\b/.test(haystack)) {
    return true;
  }

  return false;
}

function softmax2(adLogit, gameLogit) {
  const max = Math.max(adLogit, gameLogit);
  const expAd = Math.exp(adLogit - max);
  const expGame = Math.exp(gameLogit - max);
  const sum = expAd + expGame || 1;
  return {
    adConfidence: expAd / sum,
    gameConfidence: expGame / sum,
  };
}

/**
 * Convert an Electron NativeImage BGRA bitmap (224x224x4) into a Float32Array
 * tensor in NCHW [1, 3, 224, 224] RGB [0..1] layout matching PyTorch ToTensor().
 */
function bitmapBgraToNchwRgb(bitmapBuffer, width = INPUT_SIZE, height = INPUT_SIZE) {
  if (!bitmapBuffer || bitmapBuffer.length < width * height * 4) {
    throw new Error(`Expected at least ${width * height * 4} bitmap bytes, got ${bitmapBuffer ? bitmapBuffer.length : 0}`);
  }
  const planeSize = width * height;
  const chw = new Float32Array(3 * planeSize);
  for (let i = 0; i < planeSize; i += 1) {
    const off = i * 4;
    chw[i] = bitmapBuffer[off + 2] / 255;
    chw[planeSize + i] = bitmapBuffer[off + 1] / 255;
    chw[planeSize * 2 + i] = bitmapBuffer[off] / 255;
  }
  return chw;
}

class WillblockClassifier {
  constructor(options = {}) {
    this.modelPath = options.modelPath || '';
    this.threshold = typeof options.threshold === 'number' ? options.threshold : 0.6;
    this.session = null;
    this._loadPromise = null;
    this._ort = null;
  }

  setThreshold(threshold) {
    if (typeof threshold === 'number' && threshold >= 0.5 && threshold <= 0.99) {
      this.threshold = threshold;
    }
  }

  async load(forceReload = false) {
    if (forceReload) {
      if (this.session && typeof this.session.release === 'function') {
        try {
          await this.session.release();
        } catch {
          // Ignore session cleanup errors
        }
      }
      this.session = null;
      this._loadPromise = null;
    }
    if (this.session) return this.session;
    if (this._loadPromise) return this._loadPromise;

    this._loadPromise = (async () => {
      if (!this.modelPath || !fs.existsSync(this.modelPath)) {
        throw new Error(`Willblock ONNX model not found at ${this.modelPath}`);
      }
      const ort = require('onnxruntime-web');
      if (ort?.env?.wasm) {
        ort.env.wasm.numThreads = 1;
      }
      this._ort = ort;
      this.session = await ort.InferenceSession.create(this.modelPath);
      return this.session;
    })();

    try {
      return await this._loadPromise;
    } catch (err) {
      this._loadPromise = null;
      throw err;
    }
  }

  async reloadModel() {
    return this.load(true);
  }

  async classifyBitmap(bitmapBuffer, width = INPUT_SIZE, height = INPUT_SIZE) {
    const session = await this.load();
    const chw = bitmapBgraToNchwRgb(bitmapBuffer, width, height);
    const inputName = session.inputNames?.[0] || 'input';
    const outputName = session.outputNames?.[0] || 'logits';
    const tensor = new this._ort.Tensor('float32', chw, [1, 3, height, width]);
    const outputs = await session.run({ [inputName]: tensor });
    const logits = outputs[outputName]?.data;
    if (!logits || logits.length < 2) {
      throw new Error('Unexpected Willblock model output shape.');
    }

    const adLogit = Number(logits[0]);
    const gameLogit = Number(logits[1]);
    const { adConfidence, gameConfidence } = softmax2(adLogit, gameLogit);
    const isAd = adConfidence > gameConfidence && adConfidence >= this.threshold;
    return {
      isAd,
      label: isAd ? 'ad' : 'game',
      adConfidence,
      gameConfidence,
      adLogit,
      gameLogit,
      threshold: this.threshold,
    };
  }

  async classifyNativeImage(nativeImg) {
    if (!nativeImg || nativeImg.isEmpty()) return null;
    const resized = nativeImg.resize({ width: INPUT_SIZE, height: INPUT_SIZE, quality: 'good' });
    const size = resized.getSize();
    if (!size.width || !size.height) return null;
    return this.classifyBitmap(resized.toBitmap(), size.width, size.height);
  }
}

function resolveSportModelPath(baseDir, fallbackModelPath, sportId) {
  const fileNames = getWillblockSportModelCandidates(sportId);
  for (const dir of [baseDir, path.join(baseDir, 'models')]) {
    for (const fileName of fileNames) {
      const candidate = path.join(dir, fileName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return fallbackModelPath || '';
}

function resolveWillblockAssets(appRoot) {
  const candidates = [
    path.join(appRoot, 'willblock'),
    process.resourcesPath ? path.join(process.resourcesPath, 'willblock') : '',
  ].filter(Boolean);

  for (const base of candidates) {
    const modelPath = path.join(base, 'nba_vs_ad.onnx');
    const overlayCandidates = [
      path.join(base, 'overlay.jpg'),
      path.join(base, 'Willblock-main', 'overlay.jpg'),
    ];
    const musicCandidates = [
      path.join(base, 'music.mp3'),
      path.join(base, 'Willblock-main', 'music.mp3'),
    ];
    const overlayPath = overlayCandidates.find((p) => fs.existsSync(p)) || '';
    const musicPath = musicCandidates.find((p) => fs.existsSync(p)) || '';
    if (fs.existsSync(modelPath) || overlayPath || musicPath) {
      const models = {};
      for (const sport of SPORT_DEFINITIONS) {
        models[sport.id] = resolveSportModelPath(base, modelPath, sport.id);
      }
      return { baseDir: base, modelPath, overlayPath, musicPath, models };
    }
  }
  return { baseDir: '', modelPath: '', overlayPath: '', musicPath: '', models: {} };
}

function resolveMenuMusicPath(appRoot) {
  const dirs = [
    path.join(appRoot, 'music'),
    process.resourcesPath ? path.join(process.resourcesPath, 'music') : '',
  ].filter(Boolean);

  for (const dir of dirs) {
    const preferred = path.join(dir, 'christmas.mp3');
    if (fs.existsSync(preferred)) return preferred;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const firstAudio = entries.find((e) => e.isFile() && /\.(mp3|ogg|wav|m4a|flac)$/i.test(e.name));
      if (firstAudio) return path.join(dir, firstAudio.name);
    } catch {
      // Ignore missing dir
    }
  }
  return '';
}

function listWillblockVideos(appRoot) {
  const dirs = [
    path.join(appRoot, 'videos'),
    process.resourcesPath ? path.join(process.resourcesPath, 'videos') : '',
  ].filter(Boolean);

  for (const dir of dirs) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const vids = entries
        .filter((e) => e.isFile() && /\.(mp4|webm|mkv|mov|m4v|ogv|avi)$/i.test(e.name))
        .map((e) => path.join(dir, e.name))
        .sort();
      if (vids.length > 0) return vids;
    } catch {
      // Ignore missing dir
    }
  }
  return [];
}

/**
 * Advance per-slot ad detection state with hysteresis so fluctuating model
 * predictions (e.g. halftime shows or court entertainment) do not rapidly
 * toggle the overlay. Entering a block requires `requiredConsecutiveAds`
 * back-to-back ad detections; leaving a block requires
 * `requiredConsecutiveGames` back-to-back game detections.
 */
function advanceAdDetectionState(state, isAd, options = {}) {
  const opts = typeof options === 'number'
    ? { requiredConsecutiveAds: options }
    : (options || {});
  const requiredAds = Math.max(1, Math.floor(Number(opts.requiredConsecutiveAds) || REQUIRED_CONSECUTIVE_ADS));
  const requiredGames = Math.max(1, Math.floor(Number(opts.requiredConsecutiveGames) || REQUIRED_CONSECUTIVE_GAMES));
  const prevBlocked = Boolean(state?.adBlocked);
  const prevAds = Math.max(0, Number(state?.consecutiveAds) || 0);
  const prevGames = Math.max(0, Number(state?.consecutiveGames) || 0);

  if (isAd) {
    const consecutiveAds = prevAds + 1;
    if (prevBlocked) {
      return { adBlocked: true, consecutiveAds, consecutiveGames: 0 };
    }
    return {
      adBlocked: consecutiveAds >= requiredAds,
      consecutiveAds,
      consecutiveGames: 0,
    };
  }

  if (!prevBlocked) {
    return { adBlocked: false, consecutiveAds: 0, consecutiveGames: 0 };
  }
  const consecutiveGames = prevGames + 1;
  if (consecutiveGames >= requiredGames) {
    return { adBlocked: false, consecutiveAds: 0, consecutiveGames: 0 };
  }
  return { adBlocked: true, consecutiveAds: 0, consecutiveGames };
}

const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
const MODIFIER_ONLY_KEYS = new Set(['control', 'shift', 'alt', 'meta']);

function normalizeHotkeyKeyToken(keyRaw, codeRaw = '') {
  const code = String(codeRaw || '');
  if (/^Key[A-Z]$/i.test(code)) return code.slice(3).toUpperCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `Num${code.slice(6)}`;
  if (code === 'Space') return 'Space';

  const key = String(keyRaw || '').trim();
  if (!key) return '';
  if (MODIFIER_ONLY_KEYS.has(key.toLowerCase())) return '';
  if (key === ' ') return 'Space';
  if (/^f([1-9]|1[0-2])$/i.test(key)) return key.toUpperCase();
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function normalizeTrainingHotkey(hotkeyStr, fallback = '') {
  if (!hotkeyStr || typeof hotkeyStr !== 'string') return fallback;
  const parts = hotkeyStr
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return fallback;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let mainKey = '';

  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === 'ctrl' || low === 'control') ctrl = true;
    else if (low === 'alt' || low === 'option') alt = true;
    else if (low === 'shift') shift = true;
    else if (low === 'meta' || low === 'cmd' || low === 'command' || low === 'super') meta = true;
    else mainKey = normalizeHotkeyKeyToken(part);
  }

  if (!mainKey) return fallback;
  const out = [];
  if (ctrl) out.push('Ctrl');
  if (alt) out.push('Alt');
  if (shift) out.push('Shift');
  if (meta) out.push('Meta');
  out.push(mainKey);
  return out.join('+');
}

function hotkeyMatchesElectronInput(hotkeyStr, input) {
  const norm = normalizeTrainingHotkey(hotkeyStr, '');
  if (!norm || !input) return false;
  const parts = norm.split('+');
  const expectedKey = parts[parts.length - 1];
  const wantCtrl = parts.includes('Ctrl');
  const wantAlt = parts.includes('Alt');
  const wantShift = parts.includes('Shift');
  const wantMeta = parts.includes('Meta');

  if (
    Boolean(input.control) !== wantCtrl ||
    Boolean(input.alt) !== wantAlt ||
    Boolean(input.shift) !== wantShift ||
    Boolean(input.meta) !== wantMeta
  ) {
    return false;
  }

  const actualKey = normalizeHotkeyKeyToken(input.key, input.code);
  return Boolean(actualKey && actualKey === expectedKey);
}

function normalizeTrainingLabel(label) {
  return String(label || '').toLowerCase() === 'ad' ? 'ad' : 'game';
}

function getCorrectedTrainingLabel(predictedLabel) {
  return normalizeTrainingLabel(predictedLabel) === 'ad' ? 'game' : 'ad';
}

function resolveWillblockTrainingDir(appRoot, userDataDir = '') {
  const candidates = [];
  if (appRoot && fs.existsSync(path.join(appRoot, 'willblock'))) {
    candidates.push(path.join(appRoot, 'willblock', 'training_data'));
  }
  if (userDataDir) {
    candidates.push(path.join(userDataDir, 'willblock-training-data'));
  }
  if (appRoot) {
    candidates.push(path.join(appRoot, 'willblock', 'training_data'));
  }
  for (const dir of candidates) {
    if (!dir) continue;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Try next writable location
    }
  }
  return candidates[0] || '';
}

function buildTrainingSampleFilename(label, slotLabel = '', date = new Date(), sport = '') {
  const norm = normalizeTrainingLabel(label);
  const sportId = sport ? normalizeSportId(sport, 'basketball') : 'basketball';
  const sportPart = sportId !== 'basketball' ? `${sportId}-` : '';
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  const slug = String(slotLabel || 'stream')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'stream';
  return `${stamp}_${sportPart}${slug}_${norm}.jpg`;
}

function countImagesInDir(dirPath) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && IMAGE_EXT_RE.test(e.name)).length;
  } catch {
    return 0;
  }
}

function getWillblockTrainingStats(trainingRoot, sport = '') {
  if (!trainingRoot) {
    return { dir: '', gameCount: 0, adCount: 0, total: 0 };
  }
  const sportId = sport ? normalizeSportId(sport, 'basketball') : '';
  let gameCount = 0;
  let adCount = 0;
  if (!sportId || sportId === 'basketball') {
    gameCount += countImagesInDir(path.join(trainingRoot, 'game'));
    adCount += countImagesInDir(path.join(trainingRoot, 'ad'));
  }
  if (sportId && sportId !== 'basketball') {
    gameCount += countImagesInDir(path.join(trainingRoot, sportId, 'game'));
    adCount += countImagesInDir(path.join(trainingRoot, 'ad'));
    adCount += countImagesInDir(path.join(trainingRoot, sportId, 'ad'));
  } else if (!sportId) {
    try {
      for (const entry of fs.readdirSync(trainingRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !SPORT_IDS.has(entry.name) || entry.name === 'basketball') continue;
        gameCount += countImagesInDir(path.join(trainingRoot, entry.name, 'game'));
        adCount += countImagesInDir(path.join(trainingRoot, entry.name, 'ad'));
      }
    } catch {
      // Ignore unreadable training root
    }
  }
  return {
    dir: trainingRoot,
    gameCount,
    adCount,
    total: gameCount + adCount,
  };
}

function saveWillblockTrainingSample(trainingRoot, label, imageBuffer, slotLabel = '', date = new Date(), sport = '') {
  if (!trainingRoot) {
    throw new Error('Training screenshot directory is unavailable.');
  }
  if (!imageBuffer || imageBuffer.length === 0) {
    throw new Error('Captured screenshot image is empty.');
  }
  const norm = normalizeTrainingLabel(label);
  const sportId = sport ? normalizeSportId(sport, 'basketball') : 'basketball';
  const classDir = norm === 'ad' || sportId === 'basketball'
    ? path.join(trainingRoot, norm)
    : path.join(trainingRoot, sportId, 'game');
  fs.mkdirSync(classDir, { recursive: true });
  const filePath = path.join(classDir, buildTrainingSampleFilename(norm, slotLabel, date, sportId));
  fs.writeFileSync(filePath, imageBuffer);
  return {
    ok: true,
    label: norm,
    sport: sportId,
    filePath,
    stats: getWillblockTrainingStats(trainingRoot, sport || ''),
  };
}

module.exports = {
  INPUT_SIZE,
  PIXEL_COUNT,
  REQUIRED_CONSECUTIVE_ADS,
  REQUIRED_CONSECUTIVE_GAMES,
  BROADCAST_SPORTS,
  SPORT_DEFINITIONS,
  isNbaBroadcast,
  detectBroadcastSport,
  normalizeSportId,
  getSportDefinition,
  getSportLabel,
  getDefaultWillblockSports,
  normalizeWillblockSports,
  isWillblockSportEnabled,
  getWillblockSportModelCandidates,
  softmax2,
  bitmapBgraToNchwRgb,
  advanceAdDetectionState,
  WillblockClassifier,
  resolveWillblockAssets,
  resolveMenuMusicPath,
  listWillblockVideos,
  normalizeTrainingLabel,
  getCorrectedTrainingLabel,
  normalizeHotkeyKeyToken,
  normalizeTrainingHotkey,
  hotkeyMatchesElectronInput,
  resolveWillblockTrainingDir,
  buildTrainingSampleFilename,
  getWillblockTrainingStats,
  saveWillblockTrainingSample,
};
