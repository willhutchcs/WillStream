'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MODEL_MANIFEST_VERSION = 1;
const MAX_BACKUPS_PER_SPORT = 5;

function manifestPath(appRoot) {
  return path.join(appRoot, 'willblock', 'model_manifest.json');
}

function backupDir(appRoot) {
  return path.join(appRoot, 'willblock', 'models', 'backups');
}

function fileHash(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let read = 0;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function loadModelManifest(appRoot) {
  const file = manifestPath(appRoot);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      return {
        schemaVersion: parsed.schemaVersion || MODEL_MANIFEST_VERSION,
        updatedAt: parsed.updatedAt || '',
        models: parsed.models && typeof parsed.models === 'object' ? parsed.models : {},
        backups: parsed.backups && typeof parsed.backups === 'object' ? parsed.backups : {},
        history: Array.isArray(parsed.history) ? parsed.history : [],
      };
    }
  } catch {
    // Missing/corrupt manifest falls back to an empty registry.
  }
  return {
    schemaVersion: MODEL_MANIFEST_VERSION,
    updatedAt: '',
    models: {},
    backups: {},
    history: [],
  };
}

function saveModelManifest(appRoot, manifest) {
  const file = manifestPath(appRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return manifest;
}

function relativeOrAbsolute(appRoot, filePath) {
  if (!filePath) return '';
  const resolved = path.resolve(filePath);
  const rel = path.relative(path.resolve(appRoot), resolved);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
  return resolved;
}

function resolveStoredPath(appRoot, storedPath) {
  if (!storedPath) return '';
  return path.isAbsolute(storedPath) ? storedPath : path.resolve(appRoot, storedPath);
}

function backupModelFiles({ appRoot, sport = 'basketball', onnxPath = '', weightsPath = '', reason = 'retrain', metrics = null, now = new Date() }) {
  const cleanSport = String(sport || 'basketball').trim() || 'basketball';
  const manifest = loadModelManifest(appRoot);
  const id = `${cleanSport}-${now.getTime()}-${crypto.randomBytes(3).toString('hex')}`;
  const dir = backupDir(appRoot);
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    id,
    sport: cleanSport,
    reason: String(reason || 'retrain'),
    createdAt: now.toISOString(),
    onnxPath: relativeOrAbsolute(appRoot, onnxPath),
    weightsPath: relativeOrAbsolute(appRoot, weightsPath),
    onnxBackup: '',
    weightsBackup: '',
    onnxSha256: '',
    weightsSha256: '',
    metrics: metrics || null,
  };
  if (onnxPath && fs.existsSync(onnxPath)) {
    const dest = path.join(dir, `${id}.onnx`);
    fs.copyFileSync(onnxPath, dest);
    record.onnxBackup = relativeOrAbsolute(appRoot, dest);
    record.onnxSha256 = fileHash(dest);
  }
  if (weightsPath && fs.existsSync(weightsPath)) {
    const dest = path.join(dir, `${id}.pth`);
    fs.copyFileSync(weightsPath, dest);
    record.weightsBackup = relativeOrAbsolute(appRoot, dest);
    record.weightsSha256 = fileHash(dest);
  }
  if (!record.onnxBackup && !record.weightsBackup) {
    throw new Error('No existing model files were available to back up.');
  }
  const list = Array.isArray(manifest.backups[cleanSport]) ? manifest.backups[cleanSport] : [];
  list.unshift(record);
  while (list.length > MAX_BACKUPS_PER_SPORT) {
    const removed = list.pop();
    for (const key of ['onnxBackup', 'weightsBackup']) {
      if (!removed?.[key]) continue;
      try {
        fs.rmSync(resolveStoredPath(appRoot, removed[key]), { force: true });
      } catch {
        // Ignore backup cleanup failures
      }
    }
  }
  manifest.backups[cleanSport] = list;
  manifest.updatedAt = now.toISOString();
  saveModelManifest(appRoot, manifest);
  return record;
}

function recordModelVersion({ appRoot, sport = 'basketball', onnxPath = '', weightsPath = '', metrics = null, source = 'retrain', now = new Date() }) {
  const cleanSport = String(sport || 'basketball').trim() || 'basketball';
  const manifest = loadModelManifest(appRoot);
  const entry = {
    sport: cleanSport,
    version: now.toISOString().replace(/[:.]/g, '-'),
    updatedAt: now.toISOString(),
    source: String(source || 'retrain'),
    onnxPath: relativeOrAbsolute(appRoot, onnxPath),
    weightsPath: relativeOrAbsolute(appRoot, weightsPath),
    onnxBytes: onnxPath && fs.existsSync(onnxPath) ? fs.statSync(onnxPath).size : 0,
    onnxSha256: onnxPath && fs.existsSync(onnxPath) ? fileHash(onnxPath) : '',
    metrics: metrics || null,
  };
  manifest.models[cleanSport] = entry;
  manifest.history.unshift({
    sport: cleanSport,
    version: entry.version,
    updatedAt: entry.updatedAt,
    source: entry.source,
    metrics: entry.metrics,
  });
  manifest.history = manifest.history.slice(0, 100);
  manifest.updatedAt = entry.updatedAt;
  saveModelManifest(appRoot, manifest);
  return entry;
}

function rollbackModel({ appRoot, sport = 'basketball', backupId = '', now = new Date() }) {
  const cleanSport = String(sport || 'basketball').trim() || 'basketball';
  const manifest = loadModelManifest(appRoot);
  const list = Array.isArray(manifest.backups[cleanSport]) ? manifest.backups[cleanSport] : [];
  const backup = backupId ? list.find((item) => item.id === backupId) : list[0];
  if (!backup) return { ok: false, error: `No model backup found for ${cleanSport}.` };
  const restored = [];
  try {
    for (const [backupKey, targetKey] of [['onnxBackup', 'onnxPath'], ['weightsBackup', 'weightsPath']]) {
      const src = resolveStoredPath(appRoot, backup[backupKey]);
      const dst = resolveStoredPath(appRoot, backup[targetKey]);
      if (!src || !dst || !fs.existsSync(src)) continue;
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      restored.push({ target: relativeOrAbsolute(appRoot, dst), sha256: backup[`${backupKey.replace('Backup', '')}Sha256`] || '' });
    }
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
  if (restored.length === 0) return { ok: false, error: 'Backup files are missing from disk.' };
  manifest.backups[cleanSport] = list.filter((item) => item.id !== backup.id);
  manifest.history.unshift({
    sport: cleanSport,
    version: `rollback-${backup.id}`,
    updatedAt: now.toISOString(),
    source: 'rollback',
    metrics: backup.metrics || null,
  });
  manifest.history = manifest.history.slice(0, 100);
  manifest.updatedAt = now.toISOString();
  saveModelManifest(appRoot, manifest);
  return {
    ok: true,
    sport: cleanSport,
    backupId: backup.id,
    restored,
    onnxPath: resolveStoredPath(appRoot, backup.onnxPath),
    weightsPath: resolveStoredPath(appRoot, backup.weightsPath),
  };
}

function getModelRegistryStatus(appRoot) {
  const manifest = loadModelManifest(appRoot);
  return {
    updatedAt: manifest.updatedAt,
    models: manifest.models,
    backups: Object.fromEntries(
      Object.entries(manifest.backups).map(([sport, list]) => [
        sport,
        (Array.isArray(list) ? list : []).map((item) => ({ ...item })),
      ])
    ),
    history: manifest.history.slice(0, 20),
  };
}

class ModelTelemetry {
  constructor({ filePath = '', now = () => Date.now(), flushThrottleMs = 5000 } = {}) {
    this.filePath = filePath;
    this.now = now;
    this.flushThrottleMs = flushThrottleMs;
    this.lastFlush = 0;
    this.dirty = false;
    this.data = this._load();
  }

  _load() {
    if (!this.filePath) return { startedAt: this.now(), updatedAt: 0, totals: {}, sports: {} };
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          return {
            startedAt: parsed.startedAt || this.now(),
            updatedAt: parsed.updatedAt || 0,
            totals: parsed.totals && typeof parsed.totals === 'object' ? parsed.totals : {},
            sports: parsed.sports && typeof parsed.sports === 'object' ? parsed.sports : {},
          };
        }
      }
    } catch {
      // Start a fresh telemetry file when corrupted.
    }
    return { startedAt: this.now(), updatedAt: 0, totals: {}, sports: {} };
  }

  record(sportId, event, amount = 1) {
    const sport = String(sportId || 'unknown');
    const name = String(event || 'event');
    const inc = Number.isFinite(Number(amount)) ? Number(amount) : 1;
    if (!this.data.sports[sport]) this.data.sports[sport] = {};
    this.data.sports[sport][name] = (Number(this.data.sports[sport][name]) || 0) + inc;
    this.data.totals[name] = (Number(this.data.totals[name]) || 0) + inc;
    this.dirty = true;
    if (this.now() - this.lastFlush >= this.flushThrottleMs) this.flush();
  }

  flush() {
    if (!this.filePath) return false;
    this.data.updatedAt = this.now();
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
      this.lastFlush = this.now();
      this.dirty = false;
      return true;
    } catch {
      return false;
    }
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.data));
  }
}

module.exports = {
  MODEL_MANIFEST_VERSION,
  manifestPath,
  backupDir,
  loadModelManifest,
  saveModelManifest,
  backupModelFiles,
  recordModelVersion,
  rollbackModel,
  getModelRegistryStatus,
  ModelTelemetry,
  fileHash,
};
