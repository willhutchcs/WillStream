'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { compareVersions } = require('./signedUpdater');

const DEFAULT_REPO = {
  owner: 'willhutchcs',
  repo: 'WillStream',
};

const MAX_UPDATE_ARTIFACT_BYTES = 1200 * 1024 * 1024;

function parseSha256Digest(raw) {
  const value = String(raw || '').trim().toLowerCase();
  const match = /^(?:sha256:)?([0-9a-f]{64})$/.exec(value);
  return match ? match[1] : '';
}

function isDesktopAssetName(name, platform = process.platform, arch = process.arch) {
  const lower = String(name || '').toLowerCase();
  if (!lower) return false;
  if (platform === 'win32') {
    if (!lower.endsWith('.exe')) return false;
    if (lower.includes('setup') || lower.includes('nsis')) return false;
    if (!lower.includes('desktop') && !lower.includes('willstream')) return false;
    if (!lower.includes('win')) return false;
    const archToken = String(arch || 'x64').toLowerCase();
    return lower.includes(archToken) || (archToken === 'x64' && lower.includes('x86_64'));
  }
  if (platform === 'linux') {
    if (!lower.endsWith('.appimage')) return false;
    return lower.includes('willstream');
  }
  return false;
}

function pickReleaseAsset(release, platform = process.platform, arch = process.arch) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const version = String(release?.tag_name || '').replace(/^v/i, '').trim();
  const candidates = assets.filter((asset) => isDesktopAssetName(asset?.name, platform, arch));
  if (candidates.length === 0) return null;
  const archToken = `${platform === 'win32' ? 'win' : 'linux'}-${arch}`;
  const preferred = (version && candidates.find((asset) => asset.name.includes(version) && asset.name.toLowerCase().includes(archToken)))
    || candidates.find((asset) => asset.name.toLowerCase().includes(archToken))
    || candidates[0];
  const browserUrl = String(preferred.browser_download_url || '').trim();
  const apiUrl = String(preferred.url || '').trim();
  return {
    name: String(preferred.name || ''),
    size: Number(preferred.size) || 0,
    browserUrl,
    apiUrl,
    digest: String(preferred.digest || ''),
    sha256: parseSha256Digest(preferred.digest),
    contentType: String(preferred.content_type || ''),
  };
}

async function fetchLatestReleaseUpdate({
  owner = DEFAULT_REPO.owner,
  repo = DEFAULT_REPO.repo,
  currentVersion = '0.0.0',
  platform = process.platform,
  arch = process.arch,
  token = '',
  fetchImpl = globalThis.fetch,
  apiUrl = '',
  now = Date.now(),
} = {}) {
  const endpoint = apiUrl || `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'WillStream-Desktop',
  };
  if (String(token || '').trim()) headers.Authorization = `Bearer ${String(token).trim()}`;
  try {
    const res = await fetchImpl(endpoint, { headers, signal: AbortSignal.timeout(12_000) });
    if (res.status === 404) {
      return { ok: true, hasUpdate: false, reason: 'No releases found.', checkedAt: new Date(now).toISOString() };
    }
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 160);
      } catch {
        detail = '';
      }
      return { ok: false, hasUpdate: false, error: `GitHub release request failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}` };
    }
    const release = await res.json();
    const tagName = String(release?.tag_name || '').trim();
    const version = tagName.replace(/^v/i, '').trim();
    if (!/^\d+(?:\.\d+)*$/.test(version)) {
      return { ok: false, hasUpdate: false, error: 'Latest release tag is not a valid version.' };
    }
    const base = {
      ok: true,
      hasUpdate: false,
      kind: 'github-release',
      version,
      tagName,
      currentVersion,
      platform,
      arch,
      releaseName: String(release.name || tagName),
      releaseNotes: String(release.body || '').slice(0, 4000),
      releaseUrl: String(release.html_url || ''),
      publishedAt: String(release.published_at || ''),
      checkedAt: new Date(now).toISOString(),
      asset: null,
    };
    const hasUpdate = compareVersions(version, currentVersion) > 0;
    if (!hasUpdate) return base;
    const asset = pickReleaseAsset(release, platform, arch);
    if (!asset || (!asset.browserUrl && !asset.apiUrl)) {
      return {
        ...base,
        error: `Release ${tagName} has no desktop asset for ${platform}-${arch}.`,
      };
    }
    if (asset.size > MAX_UPDATE_ARTIFACT_BYTES) {
      return { ...base, error: 'Update artifact is too large.' };
    }
    return {
      ...base,
      hasUpdate: true,
      asset,
      latestMessage: `${base.releaseName || `v${version}`} is available`,
      behindCount: 1,
      branch: 'stable',
    };
  } catch (err) {
    return { ok: false, hasUpdate: false, error: err?.message || String(err) };
  }
}

async function downloadReleaseAsset({
  asset,
  destinationPath,
  token = '',
  fetchImpl = globalThis.fetch,
  onProgress = null,
} = {}) {
  if (!asset || (!asset.browserUrl && !asset.apiUrl) || !destinationPath) {
    return { ok: false, error: 'Update asset metadata is incomplete.' };
  }
  const useApi = !asset.browserUrl;
  const url = useApi ? asset.apiUrl : asset.browserUrl;
  const dest = path.resolve(destinationPath);
  const tmp = `${dest}.download`;
  const headers = { 'User-Agent': 'WillStream-Desktop' };
  if (useApi) headers.Accept = 'application/octet-stream';
  if (token && useApi) headers.Authorization = `Bearer ${String(token).trim()}`;
  let fd = null;
  try {
    if (!/^https:\/\//i.test(url)) throw new Error('Update asset URL must use HTTPS.');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const res = await fetchImpl(url, { headers, redirect: 'follow' });
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}).`);
    const expectedSha = asset.sha256 || parseSha256Digest(asset.digest);
    const expectedSize = Number(asset.size) || 0;
    const contentLength = Number(res.headers?.get?.('content-length') || 0);
    const total = contentLength || expectedSize;
    const hash = crypto.createHash('sha256');
    let downloaded = 0;
    let lastProgressAt = 0;
    const report = (force = false) => {
      if (typeof onProgress !== 'function') return;
      const now = Date.now();
      if (!force && now - lastProgressAt < 200) return;
      lastProgressAt = now;
      const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
      onProgress({ downloaded, total, percent });
    };

    if (res.body && typeof res.body.getReader === 'function') {
      fd = fs.openSync(tmp, 'w');
      const reader = res.body.getReader();
      report(true);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        downloaded += chunk.length;
        if (downloaded > MAX_UPDATE_ARTIFACT_BYTES) throw new Error('Update artifact exceeds size limit.');
        hash.update(chunk);
        fs.writeSync(fd, chunk);
        report();
      }
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
    } else {
      const bytes = Buffer.from(await res.arrayBuffer());
      downloaded = bytes.length;
      if (downloaded > MAX_UPDATE_ARTIFACT_BYTES) throw new Error('Update artifact exceeds size limit.');
      hash.update(bytes);
      fs.writeFileSync(tmp, bytes);
      report(true);
    }
    const sha256 = hash.digest('hex');
    if (expectedSize > 0 && downloaded !== expectedSize) {
      throw new Error('Update artifact size mismatch.');
    }
    if (expectedSha && sha256 !== expectedSha) {
      throw new Error('Update artifact checksum mismatch.');
    }
    fs.renameSync(tmp, dest);
    if (typeof onProgress === 'function') onProgress({ downloaded, total: total || downloaded, percent: 100 });
    return { ok: true, path: dest, bytes: downloaded, sha256 };
  } catch (err) {
    if (fd != null) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    try {
      if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
    } catch {
      // Ignore temp cleanup errors.
    }
    return { ok: false, error: err?.message || String(err) };
  }
}

module.exports = {
  DEFAULT_REPO,
  MAX_UPDATE_ARTIFACT_BYTES,
  parseSha256Digest,
  pickReleaseAsset,
  fetchLatestReleaseUpdate,
  downloadReleaseAsset,
};
