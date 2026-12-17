'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseProxyUrl, buildElectronProxyConfig } = require('../src/core/proxyPolicy');

test('returns direct mode when proxy is disabled', () => {
  const res = buildElectronProxyConfig({ enabled: false, url: 'socks5://127.0.0.1:1080' });
  assert.deepEqual(res, { config: { mode: 'direct' }, auth: null });
});

test('parses socks5, socks5h, bare host:port, and embedded credentials cleanly', () => {
  const bare = parseProxyUrl('127.0.0.1:40000');
  assert.equal(bare.proxyRules, 'socks5://127.0.0.1:40000');

  const socks5h = parseProxyUrl('socks5h://alice:s3cr3t@vpn.example:1080');
  assert.equal(socks5h.proxyRules, 'socks5://vpn.example:1080');
  assert.equal(socks5h.username, 'alice');
  assert.equal(socks5h.password, 's3cr3t');

  const built = buildElectronProxyConfig({
    enabled: true,
    url: 'socks5h://alice:s3cr3t@vpn.example:1080',
    bypassLocal: true,
  });
  assert.deepEqual(built, {
    config: {
      mode: 'fixed_servers',
      proxyRules: 'socks5://vpn.example:1080',
      proxyBypassRules: '<local>',
    },
    auth: {
      username: 'alice',
      password: 's3cr3t',
    },
  });
});

test('allows explicit username/password override and disabling bypassLocal', () => {
  const built = buildElectronProxyConfig({
    enabled: true,
    url: 'http://proxy.example:8888',
    username: 'bob',
    password: 'pw',
    bypassLocal: false,
  });
  assert.deepEqual(built, {
    config: {
      mode: 'fixed_servers',
      proxyRules: 'http://proxy.example:8888',
      proxyBypassRules: '',
    },
    auth: { username: 'bob', password: 'pw' },
  });
});

test('rejects invalid schemes, missing URLs, and out-of-range ports', () => {
  assert.throws(() => parseProxyUrl(''), /enter a proxy URL/);
  assert.throws(() => parseProxyUrl('ftp://proxy.example:21'), /Unsupported proxy scheme/);
  assert.throws(() => parseProxyUrl('socks5://127.0.0.1:99999'), /Invalid proxy URL format/);
  assert.throws(() => parseProxyUrl('socks5://127.0.0.1:0'), /port must be between/);
});
