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

test('advanceAdDetectionState requires two consecutive ad detections to enable overlay', () => {
  const { advanceAdDetectionState } = require('../src/core/willblockClassifier');

  let st = { adBlocked: false, consecutiveAds: 0 };
  // 1st ad detection should NOT activate yet
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: false, consecutiveAds: 1 });

  // Non-ad resets streak so isolated single hits do not accumulate
  st = advanceAdDetectionState(st, false);
  assert.deepEqual(st, { adBlocked: false, consecutiveAds: 0 });

  // Two consecutive ad detections activate adBlocked
  st = advanceAdDetectionState(st, true);
  assert.equal(st.adBlocked, false);
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: true, consecutiveAds: 2 });

  // Subsequent ad stays blocked
  st = advanceAdDetectionState(st, true);
  assert.deepEqual(st, { adBlocked: true, consecutiveAds: 3 });

  // Returning to game resets both
  st = advanceAdDetectionState(st, false);
  assert.deepEqual(st, { adBlocked: false, consecutiveAds: 0 });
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
