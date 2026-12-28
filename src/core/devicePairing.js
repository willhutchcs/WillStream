'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_CODE_TTL_MS = 5 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

function normalizePairingCode(raw) {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return '';
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

function hashCode(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}

function makePairingCode() {
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return `${out.slice(0, 3)}-${out.slice(3)}`;
}

class DevicePairingStore {
  constructor(storageDir, options = {}) {
    this.storageDir = storageDir;
    this.filePath = path.join(storageDir, 'paired-devices.json');
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.devices = [];
    this.activeCode = null;
    this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      this.devices = Array.isArray(parsed?.devices)
        ? parsed.devices.filter((d) => d && d.id && d.tokenHash)
        : [];
    } catch {
      this.devices = [];
    }
  }

  _save() {
    try {
      fs.mkdirSync(this.storageDir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ devices: this.devices }, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Pairing must not crash the server on read-only storage.
    }
  }

  createPairingCode({ ttlMs = DEFAULT_CODE_TTL_MS, now = this.now() } = {}) {
    const code = makePairingCode();
    this.activeCode = {
      code,
      normalized: code.replace(/-/g, ''),
      expiresAt: Number(now) + Math.max(30_000, Number(ttlMs) || DEFAULT_CODE_TTL_MS),
      attempts: 0,
      createdAt: Number(now),
    };
    return {
      code,
      expiresAt: this.activeCode.expiresAt,
      ttlMs: this.activeCode.expiresAt - Number(now),
    };
  }

  getActivePairingCode(now = this.now()) {
    if (!this.activeCode) return null;
    if (this.activeCode.expiresAt <= Number(now) || this.activeCode.attempts >= MAX_CODE_ATTEMPTS) {
      this.activeCode = null;
      return null;
    }
    return {
      code: this.activeCode.code,
      expiresAt: this.activeCode.expiresAt,
      ttlMs: Math.max(0, this.activeCode.expiresAt - Number(now)),
    };
  }

  cancelPairingCode() {
    this.activeCode = null;
  }

  pairDevice({ code, deviceName = '', userAgent = '', now = this.now() } = {}) {
    const ts = Number(now);
    if (!this.activeCode || this.activeCode.expiresAt <= ts || this.activeCode.attempts >= MAX_CODE_ATTEMPTS) {
      this.activeCode = null;
      return { ok: false, error: 'Pairing code is invalid or expired. Generate a new code in WillStream.' };
    }
    const normalized = normalizePairingCode(code).replace(/-/g, '');
    if (!normalized || normalized !== this.activeCode.normalized) {
      this.activeCode.attempts += 1;
      if (this.activeCode.attempts >= MAX_CODE_ATTEMPTS) this.activeCode = null;
      return { ok: false, error: 'Invalid or expired pairing code.' };
    }
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const id = crypto.randomUUID();
    const name = String(deviceName || '').trim().slice(0, 60) || 'Paired browser';
    const device = {
      id,
      name,
      tokenHash: hashCode(rawToken),
      createdAt: ts,
      lastSeenAt: ts,
      userAgent: String(userAgent || '').slice(0, 200),
    };
    this.devices.push(device);
    this.activeCode = null;
    this._save();
    return {
      ok: true,
      deviceId: id,
      token: rawToken,
      device: this._publicDevice(device),
    };
  }

  _publicDevice(device) {
    return {
      id: device.id,
      name: device.name,
      createdAt: device.createdAt,
      lastSeenAt: device.lastSeenAt,
    };
  }

  verifyToken(rawToken, { now = this.now(), touch = true } = {}) {
    const token = String(rawToken || '').trim();
    if (!token) return null;
    const hash = hashCode(token);
    const device = this.devices.find((d) => {
      const a = Buffer.from(String(d.tokenHash || ''), 'utf8');
      const b = Buffer.from(hash, 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });
    if (!device) return null;
    if (touch) {
      const ts = Number(now);
      const last = Number(device.lastSeenAt) || 0;
      if (ts - last > 60_000) {
        device.lastSeenAt = ts;
        this._save();
      }
    }
    return this._publicDevice(device);
  }

  listDevices() {
    return this.devices
      .map((device) => this._publicDevice(device))
      .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
  }

  revokeDevice(id) {
    const before = this.devices.length;
    this.devices = this.devices.filter((device) => device.id !== id);
    if (this.devices.length === before) return false;
    this._save();
    return true;
  }
}

module.exports = {
  DevicePairingStore,
  normalizePairingCode,
  DEFAULT_CODE_TTL_MS,
};
