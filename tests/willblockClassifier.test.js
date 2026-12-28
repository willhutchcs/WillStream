const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  INPUT_SIZE,
  isNbaBroadcast,
  softmax2,
  bitmapBgraToNchwRgb,
  WillblockClassifier,
  resolveWillblockAssets,
} = require('../src/core/willblockClassifier');

test('isNbaBroadcast identifies NBA games and rejects NFL broadcasts', () => {
  assert.equal(isNbaBroadcast({ league: 'nba', label: 'TOR @ CHA' }), true);
  assert.equal(isNbaBroadcast({ league: 'nfl', label: 'KC @ BUF', keywords: 'kansas city, kc, buffalo, buf' }), false);
  assert.equal(isNbaBroadcast({ gameId: '0022500314', label: 'Stream' }), true);
  assert.equal(isNbaBroadcast({ keywords: 'boston, bos, miami, mia' }), true);
  assert.equal(isNbaBroadcast({ label: 'Lakers vs Celtics Live' }), true);
  assert.equal(isNbaBroadcast({ keywords: 'kansas city, chiefs, buffalo, bills' }), false);
  assert.equal(isNbaBroadcast({ label: 'ESPN News' }), false);
});

test('detectBroadcastSport recognizes football/soccer and many other sports', () => {
  const {
    detectBroadcastSport,
    getSportLabel,
    normalizeWillblockSports,
    isWillblockSportEnabled,
  } = require('../src/core/willblockClassifier');

  assert.equal(detectBroadcastSport({ league: 'soccer', keywords: 'Barnet, Leicester' }), 'soccer');
  assert.equal(detectBroadcastSport({ label: 'Arsenal vs Chelsea Live' }), 'soccer');
  assert.equal(detectBroadcastSport({ title: 'Real Madrid vs Barcelona' }), 'soccer');
  assert.equal(detectBroadcastSport({ keywords: 'premier league, arsenal, chelsea' }), 'soccer');
  assert.equal(detectBroadcastSport({ keywords: 'futbol, liga mx' }), 'soccer');
  assert.equal(detectBroadcastSport({ league: 'nfl', label: 'KC @ BUF' }), 'american_football');
  assert.equal(detectBroadcastSport({ label: 'Chiefs vs Bills' }), 'american_football');
  assert.equal(detectBroadcastSport({ league: 'mlb', label: 'NYY @ BOS' }), 'baseball');
  assert.equal(detectBroadcastSport({ league: 'nhl' }), 'hockey');
  assert.equal(detectBroadcastSport({ league: 'tennis' }), 'tennis');
  assert.equal(detectBroadcastSport({ league: 'mma' }), 'combat_sports');
  assert.equal(detectBroadcastSport({ league: 'racing' }), 'motorsports');
  assert.equal(detectBroadcastSport({ league: 'golf' }), 'golf');
  assert.equal(detectBroadcastSport({ league: 'cricket' }), 'cricket');
  assert.equal(detectBroadcastSport({ league: 'rugby' }), 'rugby');
  assert.equal(detectBroadcastSport({ league: 'ncaam' }), 'basketball');
  assert.equal(detectBroadcastSport({ label: 'ESPN News' }), '');
  assert.equal(getSportLabel('soccer'), 'Soccer / Football (Fútbol)');

  const defaults = normalizeWillblockSports();
  assert.equal(defaults.basketball, true);
  assert.equal(defaults.soccer, true);
  const disabled = normalizeWillblockSports({ soccer: false });
  assert.equal(disabled.soccer, false);
  assert.equal(disabled.basketball, true);
  assert.equal(isWillblockSportEnabled({ willblockSports: disabled }, 'soccer'), false);
  assert.equal(isWillblockSportEnabled({ willblockSports: disabled }, 'american_football'), true);
});

test('softmax2 computes normalized probabilities', () => {
  const { adConfidence, gameConfidence } = softmax2(2.0, 0.0);
  assert.ok(adConfidence > 0.85 && adConfidence < 0.90);
  assert.ok(Math.abs(adConfidence + gameConfidence - 1) < 1e-6);
});

test('bitmapBgraToNchwRgb maps BGRA bytes to CHW float32 RGB planes in [0, 1]', () => {
  const width = 2;
  const height = 2;
  // Pixel 0: BGRA(255, 128, 0, 255) -> R=0, G=128/255, B=1
  // Pixel 1: BGRA(0, 0, 255, 255)   -> R=1, G=0, B=0
  const bmp = Buffer.from([
    255, 128, 0, 255,
    0, 0, 255, 255,
    0, 0, 0, 255,
    51, 102, 153, 255,
  ]);
  const chw = bitmapBgraToNchwRgb(bmp, width, height);
  assert.equal(chw.length, 3 * 4);
  assert.ok(Math.abs(chw[0] - 0) < 1e-6); // pixel 0 R
  assert.ok(Math.abs(chw[1] - 1) < 1e-6); // pixel 1 R
  assert.ok(Math.abs(chw[4] - 128 / 255) < 1e-6); // pixel 0 G
  assert.ok(Math.abs(chw[8] - 1) < 1e-6); // pixel 0 B
  assert.ok(Math.abs(chw[3] - 153 / 255) < 1e-6); // pixel 3 R
  assert.ok(Math.abs(chw[7] - 102 / 255) < 1e-6); // pixel 3 G
  assert.ok(Math.abs(chw[11] - 51 / 255) < 1e-6); // pixel 3 B
});

test('resolveWillblockAssets finds ONNX model, overlay.jpg, and music.mp3', () => {
  const assets = resolveWillblockAssets(path.resolve(__dirname, '..'));
  assert.ok(assets.modelPath.endsWith('nba_vs_ad.onnx'));
  assert.ok(assets.overlayPath.endsWith('overlay.jpg'));
  assert.ok(assets.musicPath.endsWith('music.mp3'));
});

test('resolveWillblockAssets maps dedicated sport models for every supported sport', () => {
  const assets = resolveWillblockAssets(path.resolve(__dirname, '..'));
  const expected = {
    soccer: 'soccer_vs_ad.onnx',
    american_football: 'american_football_vs_ad.onnx',
    baseball: 'baseball_vs_ad.onnx',
    hockey: 'hockey_vs_ad.onnx',
    tennis: 'tennis_vs_ad.onnx',
    combat_sports: 'combat_sports_vs_ad.onnx',
    motorsports: 'motorsports_vs_ad.onnx',
    golf: 'golf_vs_ad.onnx',
    cricket: 'cricket_vs_ad.onnx',
    rugby: 'rugby_vs_ad.onnx',
    volleyball: 'volleyball_vs_ad.onnx',
    darts: 'darts_vs_ad.onnx',
    snooker: 'snooker_vs_ad.onnx',
    esports: 'esports_vs_ad.onnx',
    cycling: 'cycling_vs_ad.onnx',
  };
  assert.ok(
    assets.models.basketball.endsWith('nba_vs_ad.onnx')
    || assets.models.basketball.endsWith('nba_vs_ad.int8.onnx')
  );
  for (const [sport, fileName] of Object.entries(expected)) {
    assert.ok(assets.models[sport], `missing model mapping for ${sport}`);
    const int8Name = fileName.replace(/\.onnx$/, '.int8.onnx');
    assert.ok(
      assets.models[sport].endsWith(fileName) || assets.models[sport].endsWith(int8Name),
      `${sport} -> ${assets.models[sport]}`
    );
    if (fs.existsSync(path.join(__dirname, '..', 'willblock', int8Name))) {
      assert.ok(
        assets.models[sport].endsWith(int8Name),
        `${sport} should prefer quantized ${int8Name}, got ${assets.models[sport]}`
      );
    }
  }
});

test('WillblockClassifier runs ONNX ResNet18 inference cleanly on BGRA input', async () => {
  const assets = resolveWillblockAssets(path.resolve(__dirname, '..'));
  const classifier = new WillblockClassifier({ modelPath: assets.modelPath, threshold: 0.6 });
  const greyBitmap = Buffer.alloc(INPUT_SIZE * INPUT_SIZE * 4, 128);
  const res = await classifier.classifyBitmap(greyBitmap, INPUT_SIZE, INPUT_SIZE);
  assert.ok(['ad', 'game'].includes(res.label));
  assert.ok(Number.isFinite(res.adConfidence));
  assert.ok(Number.isFinite(res.gameConfidence));
  assert.ok(Math.abs(res.adConfidence + res.gameConfidence - 1) < 1e-5);
});

test('WillblockClassifier loads quantized INT8 sport model and returns valid probabilities', async () => {
  const int8Path = path.join(__dirname, '..', 'willblock', 'soccer_vs_ad.int8.onnx');
  if (!fs.existsSync(int8Path)) return;
  const classifier = new WillblockClassifier({ modelPath: int8Path, threshold: 0.6 });
  const greyBitmap = Buffer.alloc(INPUT_SIZE * INPUT_SIZE * 4, 128);
  const res = await classifier.classifyBitmap(greyBitmap, INPUT_SIZE, INPUT_SIZE);
  assert.ok(['ad', 'game'].includes(res.label));
  assert.ok(Number.isFinite(res.adConfidence));
  assert.ok(Math.abs(res.adConfidence + res.gameConfidence - 1) < 1e-5);
  const stat = fs.statSync(int8Path);
  const original = path.join(__dirname, '..', 'willblock', 'soccer_vs_ad.onnx');
  if (fs.existsSync(original)) {
    assert.ok(stat.size < fs.statSync(original).size * 0.5, 'int8 model should be much smaller than float32 ONNX');
  }
});

test('willblock-overlay.html and willblock-overlay.js DOM IDs align', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(
    path.join(__dirname, '../src/renderer/willblock-overlay.html'),
    'utf8'
  );
  const js = fs.readFileSync(
    path.join(__dirname, '../src/renderer/willblock-overlay.js'),
    'utf8'
  );
  const ids = [...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  for (const id of ids) {
    assert.ok(html.includes(`id="${id}"`), `willblock-overlay.js references missing id "${id}"`);
  }
  const retroJs = fs.readFileSync(
    path.join(__dirname, '../src/renderer/willblock-retro.js'),
    'utf8'
  );
  assert.match(retroJs, /class WillblockRetroConsole/);
  for (const modeVal of ['overlay', 'video', 'game']) {
    assert.ok(html.includes(`id="${modeVal === 'overlay' ? 'overlay-stage' : modeVal === 'video' ? 'video-stage' : 'retro-stage'}"`));
  }
});

test('resolveMenuMusicPath finds christmas.mp3 and listWillblockVideos scans videos dir safely', () => {
  const { resolveMenuMusicPath, listWillblockVideos } = require('../src/core/willblockClassifier');
  const root = path.resolve(__dirname, '..');
  const musicPath = resolveMenuMusicPath(root);
  assert.ok(musicPath.endsWith('christmas.mp3'));
  const videos = listWillblockVideos(root);
  assert.ok(Array.isArray(videos));
});

test('manual ad toggle UI/IPC wiring and Christmas chrome border removal', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="btn-manual-ad"'));
  assert.ok(indexHtml.includes('Toggle Manual Ad Break'));

  const preloadJs = fs.readFileSync(path.join(__dirname, '../src/main/preload.js'), 'utf8');
  assert.ok(preloadJs.includes('willblock:toggle-manual-ad'));

  const overlayJs = fs.readFileSync(path.join(__dirname, '../src/renderer/willblock-overlay.js'), 'utf8');
  assert.ok(overlayJs.includes('Manual Ad Break'));

  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
  assert.ok(!css.includes(':root[data-theme="christmas"] #chrome'));
});

test('advanceAdDetectionState requires sustained ad detections to enable overlay', () => {
  const { advanceAdDetectionState } = require('../src/core/willblockClassifier');

  let st = { adBlocked: false, consecutiveAds: 0, consecutiveGames: 0 };
  // Short ad bursts should not activate the overlay yet
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: false, consecutiveAds: 1, consecutiveGames: 0 });
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: false, consecutiveAds: 2, consecutiveGames: 0 });

  // A game sample resets the ad streak
  st = advanceAdDetectionState(st, false);
  assert.deepEqual(st, { adBlocked: false, consecutiveAds: 0, consecutiveGames: 0 });

  // Three consecutive ad detections activate adBlocked
  st = advanceAdDetectionState(st, true);
  st = advanceAdDetectionState(st, true);
  assert.equal(st.adBlocked, false);
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: true, consecutiveAds: 3, consecutiveGames: 0 });

  // Subsequent ad stays blocked
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: true, consecutiveAds: 4, consecutiveGames: 0 });
});

test('advanceAdDetectionState requires sustained game detections to end an ad block', () => {
  const { advanceAdDetectionState } = require('../src/core/willblockClassifier');

  let st = { adBlocked: false, consecutiveAds: 0, consecutiveGames: 0 };
  for (let i = 0; i < 3; i += 1) st = advanceAdDetectionState(st, true);
  assert.equal(st.adBlocked, true);

  // A single game blip must not end the block
  st = advanceAdDetectionState(st, false);
  assert.deepEqual(st, { adBlocked: true, consecutiveAds: 0, consecutiveGames: 1 });
  // An ad prediction during the blip resets the game streak
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: true, consecutiveAds: 1, consecutiveGames: 0 });

  // Three game detections still keep the block; the fourth releases it
  st = advanceAdDetectionState(st, false);
  st = advanceAdDetectionState(st, false);
  st = advanceAdDetectionState(st, false);
  assert.deepEqual(st, { adBlocked: true, consecutiveAds: 0, consecutiveGames: 3 });
  st = advanceAdDetectionState(st, false);
  assert.deepEqual(st, { adBlocked: false, consecutiveAds: 0, consecutiveGames: 0 });
});

test('advanceAdDetectionState prevents halftime-show flicker from rapidly toggling the overlay', () => {
  const { advanceAdDetectionState } = require('../src/core/willblockClassifier');

  // Alternating/short-burst predictions while watching court entertainment
  // should never latch into an ad block.
  let st = { adBlocked: false, consecutiveAds: 0, consecutiveGames: 0 };
  const halftimePattern = [false, true, false, true, true, false, true, true, false, true, false, true];
  for (const isAd of halftimePattern) {
    st = advanceAdDetectionState(st, isAd);
    assert.equal(st.adBlocked, false);
  }

  // Once blocked, a typical flickering pattern (two game predictions, one ad)
  // must remain blocked instead of expanding/re-shrinking repeatedly.
  for (let i = 0; i < 3; i += 1) st = advanceAdDetectionState(st, true);
  assert.equal(st.adBlocked, true);
  for (const isAd of [false, false, true, false, false, true, false, false]) {
    st = advanceAdDetectionState(st, isAd);
    assert.equal(st.adBlocked, true);
  }
});

test('Willblock monitor passes per-slot game hysteresis state through detection transitions', () => {
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  assert.match(mainJs, /consecutiveGames: slot\.adConsecutiveGames/);
  assert.match(mainJs, /slot\.adConsecutiveGames = nextAdState\.consecutiveGames/);
  assert.match(mainJs, /adConsecutiveGames: 0/);
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.match(html, /Detection is smoothed to avoid flicker during halftime shows/);
});

test('training screenshot helpers organize game/ad samples and UI wiring aligns', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {
    resolveWillblockTrainingDir,
    saveWillblockTrainingSample,
    getWillblockTrainingStats,
  } = require('../src/core/willblockClassifier');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willblock-train-'));
  try {
    const trainRoot = resolveWillblockTrainingDir(tmpDir, tmpDir);
    assert.ok(trainRoot);
    assert.deepEqual(getWillblockTrainingStats(trainRoot), {
      dir: trainRoot,
      gameCount: 0,
      adCount: 0,
      total: 0,
    });

    const g1 = saveWillblockTrainingSample(trainRoot, 'game', Buffer.from([0xff, 0xd8, 0xff]), 'BOS @ NYK');
    const a1 = saveWillblockTrainingSample(trainRoot, 'ad', Buffer.from([0xff, 0xd8, 0xff]), 'BOS @ NYK');
    assert.ok(fs.existsSync(g1.filePath));
    assert.ok(fs.existsSync(a1.filePath));
    assert.ok(g1.filePath.includes(`${path.sep}game${path.sep}`));
    assert.ok(a1.filePath.includes(`${path.sep}ad${path.sep}`));
    assert.deepEqual(a1.stats, {
      dir: trainRoot,
      gameCount: 1,
      adCount: 1,
      total: 2,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="btn-wrong-reading"'));
  assert.ok(!indexHtml.includes('id="btn-capture-game"'));
  assert.ok(!indexHtml.includes('id="btn-capture-ad"'));
  assert.ok(indexHtml.includes('id="btn-retrain-model"'));
  assert.ok(indexHtml.includes('id="btn-open-training-dir"'));
  assert.ok(indexHtml.includes('id="willblock-training-stats"'));
  assert.ok(indexHtml.includes('id="willblock-retrain-status"'));

  const preloadJs = fs.readFileSync(path.join(__dirname, '../src/main/preload.js'), 'utf8');
  assert.ok(preloadJs.includes('willblock:report-wrong'));
  assert.ok(preloadJs.includes('willblock:retrain'));
  assert.ok(preloadJs.includes('willblock:open-training-dir'));

  const mainJs = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  assert.ok(mainJs.includes('WILLBLOCK_POLL_INTERVAL_MS = 3000;'));

  const retrainPy = path.join(__dirname, '../willblock/retrain.py');
  assert.ok(fs.existsSync(retrainPy));
});

test('per-sport training samples are stored separately while ads are shared', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {
    resolveWillblockTrainingDir,
    saveWillblockTrainingSample,
    getWillblockTrainingStats,
  } = require('../src/core/willblockClassifier');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willblock-sport-train-'));
  try {
    const root = resolveWillblockTrainingDir(tmpDir, tmpDir);
    const sGame = saveWillblockTrainingSample(root, 'game', Buffer.from([0xff, 0xd8, 0xff]), 'Arsenal vs Chelsea', new Date(), 'soccer');
    const sAd = saveWillblockTrainingSample(root, 'ad', Buffer.from([0xff, 0xd8, 0xff]), 'Arsenal vs Chelsea', new Date(), 'soccer');
    assert.ok(sGame.filePath.includes(`${path.sep}soccer${path.sep}game${path.sep}`));
    assert.ok(sAd.filePath.includes(`${path.sep}ad${path.sep}`));
    assert.equal(sGame.sport, 'soccer');
    assert.deepEqual(getWillblockTrainingStats(root, 'soccer'), {
      dir: root,
      gameCount: 1,
      adCount: 1,
      total: 2,
    });
    assert.deepEqual(getWillblockTrainingStats(root, 'basketball'), {
      dir: root,
      gameCount: 0,
      adCount: 1,
      total: 1,
    });
    assert.equal(getWillblockTrainingStats(root).total, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PresetStore persists Willblock sport coverage and training sport settings', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { PresetStore } = require('../src/core/presetStore');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willblock-sports-cfg-'));
  try {
    const store = new PresetStore(tmpDir);
    assert.equal(store.getSettings().willblockSports.soccer, true);
    assert.equal(store.getSettings().willblockSports.american_football, true);
    assert.equal(store.getSettings().trainingSport, 'basketball');
    store.updateSettings({
      willblockSports: { soccer: false },
      trainingSport: 'soccer',
    });
    const reloaded = new PresetStore(tmpDir).getSettings();
    assert.equal(reloaded.willblockSports.soccer, false);
    assert.equal(reloaded.willblockSports.basketball, true);
    assert.equal(reloaded.trainingSport, 'soccer');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('loading screen exposes a Back control wired to cancel finder work', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(__dirname, '../src/main/preload.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
  assert.match(html, /id="btn-loading-back"/);
  assert.match(appJs, /function cancelLoadingScreen/);
  assert.match(appJs, /api\.cancelFinder/);
  assert.match(preloadJs, /finder:cancel/);
  assert.match(mainJs, /ipcMain\.handle\('finder:cancel'/);
  assert.match(css, /\.loading-back-btn/);
});

test('Training tab UI, PresetStore hotkey persistence, and Electron input matching work', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {
    normalizeTrainingHotkey,
    hotkeyMatchesElectronInput,
    getCorrectedTrainingLabel,
  } = require('../src/core/willblockClassifier');
  const { PresetStore } = require('../src/core/presetStore');

  assert.equal(getCorrectedTrainingLabel('ad'), 'game');
  assert.equal(getCorrectedTrainingLabel('game'), 'ad');

  assert.equal(normalizeTrainingHotkey('ctrl+shift+k'), 'Ctrl+Shift+K');
  assert.equal(normalizeTrainingHotkey('f8'), 'F8');
  assert.equal(normalizeTrainingHotkey('Control', 'F6'), 'F6');

  assert.equal(
    hotkeyMatchesElectronInput('Ctrl+Shift+K', {
      key: 'K',
      code: 'KeyK',
      control: true,
      shift: true,
      alt: false,
      meta: false,
    }),
    true
  );
  assert.equal(
    hotkeyMatchesElectronInput('Ctrl+Shift+K', {
      key: 'k',
      code: 'KeyK',
      control: false,
      shift: false,
      alt: false,
      meta: false,
    }),
    false
  );
  assert.equal(
    hotkeyMatchesElectronInput('F8', {
      key: 'F8',
      code: 'F8',
      control: false,
      shift: false,
      alt: false,
      meta: false,
    }),
    true
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'willblock-train-cfg-'));
  try {
    const store = new PresetStore(tmpDir);
    assert.equal(store.getSettings().trainingEnabled, true);
    assert.equal(store.getSettings().trainingMistakeHotkey, 'F6');

    store.updateSettings({
      trainingEnabled: false,
      trainingMistakeHotkey: 'alt+1',
    });
    const reloaded = new PresetStore(tmpDir).getSettings();
    assert.equal(reloaded.trainingEnabled, false);
    assert.equal(reloaded.trainingMistakeHotkey, 'Alt+1');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  assert.ok(indexHtml.includes('data-section="training"'));
  assert.ok(indexHtml.includes('id="section-training"'));
  assert.ok(indexHtml.includes('id="chk-training-enabled"'));
  assert.ok(indexHtml.includes('id="btn-hotkey-mistake"'));
  assert.ok(indexHtml.includes('id="btn-reset-training-hotkeys"'));
});
