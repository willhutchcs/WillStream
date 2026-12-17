'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

const DEFAULT_GITHUB_URL = 'https://github.com/willhutchcs/WillStream.git';

function getLocalGitHeadSync(appRoot) {
  if (!appRoot || !fs.existsSync(path.join(appRoot, '.git'))) return '';
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: appRoot,
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    }).trim();
  } catch {
    return '';
  }
}

function execGitAsync(args, cwd, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stdout = String(stdout || '');
          error.stderr = String(stderr || '');
          reject(error);
          return;
        }
        resolve({ stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() });
      }
    );
  });
}

function execNpmInstallAsync(cwd, timeoutMs = 180000) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  return new Promise((resolve, reject) => {
    execFile(
      npmCmd,
      ['install', '--no-audit', '--no-fund'],
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        shell: process.platform === 'win32',
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stdout = String(stdout || '');
          error.stderr = String(stderr || '');
          reject(error);
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

function parseGitHubRepoSlug(remoteUrl) {
  const raw = String(remoteUrl || '').trim();
  const match = raw.match(/github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

async function resolveTargetBranch(appRoot, runGit = execGitAsync) {
  try {
    const sym = await runGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], appRoot);
    const branch = sym.stdout.replace(/^origin\//, '').trim();
    if (branch) return branch;
  } catch {
    // Fallback below
  }
  for (const candidate of ['main', 'master']) {
    try {
      await runGit(['rev-parse', '--verify', `origin/${candidate}`], appRoot);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return 'main';
}

async function checkForGitUpdates(appRoot, deps = {}) {
  const runGit = deps.execGit || execGitAsync;
  const startedSha = String(deps.startedSha || '').trim();
  if (!appRoot || !fs.existsSync(path.join(appRoot, '.git'))) {
    return { ok: false, hasUpdate: false, reason: 'Not a git repository.' };
  }

  try {
    const remoteRes = await runGit(['remote', 'get-url', 'origin'], appRoot);
    const remoteUrl = remoteRes.stdout || DEFAULT_GITHUB_URL;
    await runGit(['fetch', '--quiet', 'origin'], appRoot, 12000);

    const branch = await resolveTargetBranch(appRoot, runGit);
    const remoteRef = `origin/${branch}`;

    const localHead = await runGit(['rev-parse', 'HEAD'], appRoot);
    const remoteHead = await runGit(['rev-parse', remoteRef], appRoot);
    const baseRef = startedSha || 'HEAD';
    const behindRes = await runGit(['rev-list', '--count', `${baseRef}..${remoteRef}`], appRoot);

    const behindCount = Number.parseInt(behindRes.stdout, 10) || 0;
    const baseSha = startedSha || localHead.stdout;
    if (behindCount <= 0 || baseSha === remoteHead.stdout) {
      return {
        ok: true,
        hasUpdate: false,
        branch,
        localSha: localHead.stdout,
        remoteSha: remoteHead.stdout,
        behindCount: 0,
        remoteUrl,
      };
    }

    const msgRes = await runGit(['log', '-1', '--pretty=%s', remoteRef], appRoot).catch(() => ({
      stdout: '',
    }));

    return {
      ok: true,
      hasUpdate: true,
      branch,
      localSha: baseSha,
      remoteSha: remoteHead.stdout,
      behindCount,
      latestMessage: msgRes.stdout || 'New commit available',
      remoteUrl,
    };
  } catch (err) {
    return {
      ok: false,
      hasUpdate: false,
      error: String(err?.stderr || err?.message || err).trim(),
    };
  }
}

async function applyGitUpdate(appRoot, branch = 'main', deps = {}) {
  const runGit = deps.execGit || execGitAsync;
  const runNpm = deps.execNpm || execNpmInstallAsync;
  if (!appRoot || !fs.existsSync(path.join(appRoot, '.git'))) {
    return { ok: false, error: 'Cannot auto-update: not a git repository.' };
  }
  try {
    const beforeHead = (await runGit(['rev-parse', 'HEAD'], appRoot)).stdout;
    await runGit(['pull', '--ff-only', '--autostash', 'origin', branch], appRoot, 120000);
    const afterHead = (await runGit(['rev-parse', 'HEAD'], appRoot)).stdout;

    let npmUpdated = false;
    if (beforeHead && afterHead && beforeHead !== afterHead) {
      const changed = await runGit(
        ['diff', '--name-only', `${beforeHead}..${afterHead}`],
        appRoot
      ).catch(() => ({ stdout: '' }));
      const files = changed.stdout.split(/\r?\n/).filter(Boolean);
      if (files.some((f) => f === 'package.json' || f === 'package-lock.json')) {
        await runNpm(appRoot);
        npmUpdated = true;
      }
    }

    return {
      ok: true,
      beforeHead,
      afterHead,
      npmUpdated,
    };
  } catch (err) {
    return {
      ok: false,
      error: String(err?.stderr || err?.message || err).trim() || 'Git update failed.',
    };
  }
}

module.exports = {
  DEFAULT_GITHUB_URL,
  getLocalGitHeadSync,
  parseGitHubRepoSlug,
  resolveTargetBranch,
  checkForGitUpdates,
  applyGitUpdate,
};
