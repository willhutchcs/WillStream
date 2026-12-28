'use strict';

const os = require('node:os');

function isTailscaleAddress(address) {
  const match = /^100\.(\d+)\.\d+\.\d+$/.exec(String(address || '').trim());
  if (!match) return false;
  const second = Number(match[1]);
  return second >= 64 && second <= 127;
}

function isTailscaleInterface(name, address) {
  return /tailscale/i.test(String(name || '')) || isTailscaleAddress(address);
}

function isVirtualInterface(name) {
  return /vethernet|wsl|hyper-v|vmware|virtualbox|docker|hamachi|virtual|tun|tap|loopback|isatap|teredo/i.test(
    String(name || '')
  );
}

function ipv4Rank(address) {
  if (/^192\.168\./.test(address)) return 10;
  if (/^10\./.test(address)) return 20;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 30;
  if (/^169\.254\./.test(address)) return 90;
  return 50;
}

/**
 * Classify local interfaces into loopback, LAN, and Tailscale URLs for display.
 * @param {Record<string, Array<{family?: string, address?: string, internal?: boolean}>>} interfaces
 * @param {number} port
 */
function classifyNetworkInterfaces(interfaces, port) {
  const portNum = Number(port) || 0;
  const localUrl = `http://127.0.0.1:${portNum}`;
  const lan = [];
  const tailscale = [];
  const virtual = [];

  for (const [name, entries] of Object.entries(interfaces || {})) {
    if (!Array.isArray(entries)) continue;
    for (const info of entries) {
      if (!info || info.family !== 'IPv4' || info.internal) continue;
      const address = String(info.address || '').trim();
      if (!address) continue;
      const url = `http://${address}:${portNum}`;
      const base = { url, address, interface: name };
      if (isTailscaleInterface(name, address)) {
        tailscale.push({ ...base, kind: 'tailscale', label: 'Tailscale' });
      } else if (isVirtualInterface(name)) {
        virtual.push({ ...base, kind: 'virtual', label: 'Virtual network' });
      } else {
        lan.push({ ...base, kind: 'lan', label: 'Local network' });
      }
    }
  }

  const sortEntries = (a, b) => {
    const rankDiff = ipv4Rank(a.address) - ipv4Rank(b.address);
    if (rankDiff !== 0) return rankDiff;
    return a.address.localeCompare(b.address);
  };
  lan.sort(sortEntries);
  tailscale.sort(sortEntries);
  virtual.sort(sortEntries);

  const localEntry = {
    url: localUrl,
    address: '127.0.0.1',
    interface: 'loopback',
    kind: 'local',
    label: 'This device',
  };

  return {
    port: portNum,
    localUrl,
    lanUrls: lan.map((entry) => entry.url),
    tailscaleUrls: tailscale.map((entry) => entry.url),
    virtualUrls: virtual.map((entry) => entry.url),
    urls: [localEntry, ...lan, ...tailscale],
  };
}

function getAccessUrls(port) {
  return classifyNetworkInterfaces(os.networkInterfaces(), port);
}

module.exports = {
  isTailscaleAddress,
  isTailscaleInterface,
  isVirtualInterface,
  classifyNetworkInterfaces,
  getAccessUrls,
};
