'use strict';

const fs = require('node:fs');
const path = require('node:path');

const INPUT_SIZE = 224;
const PIXEL_COUNT = INPUT_SIZE * INPUT_SIZE;
const REQUIRED_CONSECUTIVE_ADS = 2;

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
      return { baseDir: base, modelPath, overlayPath, musicPath };
    }
  }
  return { baseDir: '', modelPath: '', overlayPath: '', musicPath: '' };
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
 * Advance per-slot ad detection streak so the overlay only turns on after
 * `requiredConsecutive` (default 2) back-to-back ad detections.
 */
function advanceAdDetectionState(state, isAd, requiredConsecutive = REQUIRED_CONSECUTIVE_ADS) {
  const prevBlocked = Boolean(state?.adBlocked);
  if (!isAd) {
    return {
      adBlocked: false,
      consecutiveAds: 0,
    };
  }
  const consecutiveAds = (Number(state?.consecutiveAds) || 0) + 1;
  return {
    adBlocked: prevBlocked || consecutiveAds >= requiredConsecutive,
    consecutiveAds,
  };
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

function buildTrainingSampleFilename(label, slotLabel = '', date = new Date()) {
  const norm = normalizeTrainingLabel(label);
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  const slug = String(slotLabel || 'stream')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'stream';
  return `${stamp}_${slug}_${norm}.jpg`;
}

function countImagesInDir(dirPath) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && IMAGE_EXT_RE.test(e.name)).length;
  } catch {
    return 0;
  }
}

function getWillblockTrainingStats(trainingRoot) {
  if (!trainingRoot) {
    return { dir: '', gameCount: 0, adCount: 0, total: 0 };
  }
  const gameCount = countImagesInDir(path.join(trainingRoot, 'game'));
  const adCount = countImagesInDir(path.join(trainingRoot, 'ad'));
  return {
    dir: trainingRoot,
    gameCount,
    adCount,
    total: gameCount + adCount,
  };
}

function saveWillblockTrainingSample(trainingRoot, label, imageBuffer, slotLabel = '', date = new Date()) {
  if (!trainingRoot) {
    throw new Error('Training screenshot directory is unavailable.');
  }
  if (!imageBuffer || imageBuffer.length === 0) {
    throw new Error('Captured screenshot image is empty.');
  }
  const norm = normalizeTrainingLabel(label);
  const classDir = path.join(trainingRoot, norm);
  fs.mkdirSync(classDir, { recursive: true });
  const filePath = path.join(classDir, buildTrainingSampleFilename(norm, slotLabel, date));
  fs.writeFileSync(filePath, imageBuffer);
  return {
    ok: true,
    label: norm,
    filePath,
    stats: getWillblockTrainingStats(trainingRoot),
  };
}

module.exports = {
  INPUT_SIZE,
  PIXEL_COUNT,
  REQUIRED_CONSECUTIVE_ADS,
  isNbaBroadcast,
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
