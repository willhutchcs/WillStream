'use strict';

const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const ELECTRON = path.join(
  PROJECT_ROOT,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function connectCdp(port, { matchUrl = /index\.html/, timeoutMs = 30000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let target = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      target = targets.find((t) => t.type === 'page' && matchUrl.test(t.url || ''))
        || targets.find((t) => t.type === 'page' && /WillStream/i.test(t.title || ''));
      if (target) break;
    } catch {
      // Not ready yet
    }
    await sleep(250);
  }
  if (!target) throw new Error('Could not find Electron renderer CDP target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const text = result.exceptionDetails.exception?.description
        || result.exceptionDetails.text
        || JSON.stringify(result.exceptionDetails);
      throw new Error(`Page evaluation failed: ${text}`);
    }
    return result.result?.value;
  }
  async function waitFor(expression, label, timeoutMs = 15000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const value = await evaluate(expression);
      if (value) return value;
      await sleep(150);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }
  return { ws, send, evaluate, waitFor };
}

function launchWillStream({ userDataRoot, debugPort, extraArgs = [], env = {} } = {}) {
  const tempRoot = userDataRoot || fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-e2e-'));
  const profile = path.join(tempRoot, 'profile');
  const child = spawn(ELECTRON, [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, ...extraArgs, '.'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, APPDATA: tempRoot, ELECTRON_ENABLE_LOGGING: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  return { child, tempRoot, logs: () => logs };
}

async function runElectronHarness(code, { env = {}, timeoutMs = 60000 } = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'willstream-harness-'));
  const harnessDir = path.join(tempRoot, 'app');
  fs.mkdirSync(harnessDir, { recursive: true });
  fs.writeFileSync(
    path.join(harnessDir, 'package.json'),
    JSON.stringify({ name: 'willstream-e2e-harness', version: '1.0.0', main: 'main.js' })
  );
  fs.writeFileSync(path.join(harnessDir, 'main.js'), code, 'utf8');
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(ELECTRON, [harnessDir], {
        cwd: PROJECT_ROOT,
        env: { ...process.env, APPDATA: path.join(tempRoot, 'profile'), ELECTRON_ENABLE_LOGGING: '0', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
        reject(new Error(`Electron harness timed out after ${timeoutMs}ms\n${stdout}\n${stderr}`));
      }, timeoutMs);
      child.on('exit', (codeValue) => {
        clearTimeout(timer);
        if (codeValue === 0) resolve(stdout.trim());
        else reject(new Error(`Electron harness failed (${codeValue})\n${stdout}\n${stderr}`));
      });
    });
  } finally {
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

module.exports = {
  PROJECT_ROOT,
  ELECTRON,
  sleep,
  getFreePort,
  connectCdp,
  launchWillStream,
  runElectronHarness,
};
