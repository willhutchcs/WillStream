'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isTailscaleAddress,
  isTailscaleInterface,
  classifyNetworkInterfaces,
} = require('../src/core/networkUrls');

test('detects Tailscale CGNAT addresses and interfaces', () => {
  assert.equal(isTailscaleAddress('100.73.66.103'), true);
  assert.equal(isTailscaleAddress('100.64.0.1'), true);
  assert.equal(isTailscaleAddress('100.127.255.254'), true);
  assert.equal(isTailscaleAddress('100.63.1.1'), false);
  assert.equal(isTailscaleAddress('100.128.1.1'), false);
  assert.equal(isTailscaleAddress('192.168.1.2'), false);
  assert.equal(isTailscaleInterface('Tailscale', '203.0.113.5'), true);
  assert.equal(isTailscaleInterface('Ethernet', '100.73.66.103'), true);
});

test('classifyNetworkInterfaces separates loopback, LAN, and Tailscale URLs', () => {
  const access = classifyNetworkInterfaces({
    Tailscale: [{ family: 'IPv4', address: '100.73.66.103', internal: false }],
    Ethernet: [{ family: 'IPv4', address: '192.168.0.98', internal: false }],
    'vEthernet (WSL)': [{ family: 'IPv4', address: '172.27.144.1', internal: false }],
    Loopback: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    WiFi: [{ family: 'IPv6', address: 'fe80::1', internal: false }],
  }, 17847);

  assert.equal(access.localUrl, 'http://127.0.0.1:17847');
  assert.deepEqual(access.lanUrls, ['http://192.168.0.98:17847']);
  assert.deepEqual(access.tailscaleUrls, ['http://100.73.66.103:17847']);
  assert.deepEqual(access.virtualUrls, ['http://172.27.144.1:17847']);
  assert.deepEqual(
    access.urls.map((entry) => [entry.kind, entry.url, entry.label]),
    [
      ['local', 'http://127.0.0.1:17847', 'This device'],
      ['lan', 'http://192.168.0.98:17847', 'Local network'],
      ['tailscale', 'http://100.73.66.103:17847', 'Tailscale'],
    ]
  );
});
