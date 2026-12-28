'use strict';

/**
 * Wraps an encryption backend (e.g. Electron safeStorage) with a versioned
 * prefix so legacy plaintext config values can be read and migrated safely.
 */
function createSecretCodec(backend = null) {
  if (!backend || typeof backend.encrypt !== 'function' || typeof backend.decrypt !== 'function') {
    return {
      available: false,
      encode: (value) => String(value || ''),
      decode: (value) => String(value || ''),
    };
  }
  return {
    available: true,
    encode(value) {
      const raw = String(value || '');
      if (!raw) return '';
      if (raw.startsWith('enc:v1:')) return raw;
      try {
        return `enc:v1:${backend.encrypt(raw)}`;
      } catch {
        return raw;
      }
    },
    decode(value) {
      const raw = String(value || '');
      if (!raw) return '';
      if (!raw.startsWith('enc:v1:')) return raw;
      try {
        return String(backend.decrypt(raw.slice('enc:v1:'.length)));
      } catch {
        return '';
      }
    },
  };
}

module.exports = { createSecretCodec };
