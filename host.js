// RUSHED bot helper: keeps the bot running and takes orders from the bot site (rushedstudio.xyz/bot/).
// Set this as the host's main file (instead of index.js). It starts index.js, restarts it
// if it crashes, and handles Start / Stop / Restart / Update from the dashboard.
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv, parse as parseEnv } from 'dotenv';

const ROOT = dirname(fileURLToPath(import.meta.url));
// The bot gets this clean copy and reads .env itself, so a Restart picks up changes to .env
const BASE_ENV = { ...process.env };
loadEnv({ path: join(ROOT, '.env') });
const clean = v => String(v || '').trim().replace(/^["']|["']$/g, '').trim();

const URL_ = clean(process.env.SUPABASE_URL || 'https://ddaxsaaqljibhhatyhpz.supabase.co').replace(/\/+$/, '');
const KEY = clean(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY);
const ENTRY = process.env.BOT_ENTRY || 'index.js';
const POLL_MS = Number(process.env.HOST_POLL_MS) || 4_000;
const REPORT_MS = Number(process.env.HOST_REPORT_MS) || 20_000;
const KILL_MS = 8_000;
const STEADY_MS = 10 * 60_000; // up this long = the crash count starts again
const STALE_MS = 2 * 60_000; // a button pressed while the helper was off is ignored after this
const MAX_LINES = 200;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => new Date().toISOString();

// ---------- Logs (secrets are removed before anything leaves this machine) ----------
const secretSet = new Set();
let secrets = [];
function learnSecrets(env) {
  for (const [k, v] of Object.entries(env)) if (/TOKEN|KEY|SECRET|PASS/i.test(k) && clean(v).length >= 8) secretSet.add(clean(v));
  secrets = [...secretSet].sort((a, b) => b.length - a.length);
}
learnSecrets(process.env);

export function hideSecrets(text) {
  let out = String(text);
  for (const s of secrets) out = out.split(s).join('[hidden]');
  return out
    .replace(/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g, '[hidden]')
    .replace(/\bsb_secret_[\w-]+/g, '[hidden]')
    .replace(/\b[\w-]{23,28}\.[\w-]{6}\.[\w-]{27,}\b/g, '[hidden]');
}

let lines = [];
let dirty = true;
function log(text, echo = true) {
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const line = hideSecrets(raw).slice(0, 500);
    if (echo) console.log(line);
    lines.push(`${now().slice(0, 19)}Z ${line}`);
  }
  lines = lines.slice(-MAX_LINES);
  dirty = true;
}

// ---------- Supabase (plain fetch, to stay light on memory) ----------
async function db(path, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${URL_}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: KEY,
      // New-style sb_secret_ keys are not JWTs and only go in the apikey header
      ...(KEY.startsWith('sb_') ? {} : { Authorization: `Bearer ${KEY}` }),
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

let lastDbError = '';
function dbFailed(err) {
  if (err.message !== lastDbError) console.warn('[Helper] Dashboard link problem (the bot keeps running):', hideSecrets(err.message));
  lastDbError = err.message;
}

// ---------- The bot process ----------
let child = null;
let wanted = 'running';
let state = 'stopped';
let startedAt = null;
let crashes = 0;
let retryTimer = null;
let version = null;

function start() {
  clearTimeout(retryTimer);
  if (child) return;
  try {
    learnSecrets(parseEnv(readFileSync(join(ROOT, '.env'))));
  } catch {} // no .env file: the host's own settings are used
  state = 'running';
  startedAt = now();
  dirty = true;
  const proc = spawn(process.execPath, [ENTRY], { cwd: ROOT, env: BASE_ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  child = proc;
  let over = false;
  const collect = stream => {
    let rest = '';
    stream.setEncoding('utf8');
    // Whole lines only, so a secret split between two chunks is still caught
    stream.on('data', d => {
      const parts = (rest + d).split('\n');
      rest = parts.pop();
      if (parts.length) log(parts.join('\n'));
    });
    stream.on('end', () => rest && log(rest));
  };
  collect(proc.stdout);
  collect(proc.stderr);
  const ended = why => {
    if (over) return;
    over = true;
    const upFor = Date.now() - new Date(startedAt).getTime();
    child = null;
    startedAt = null;
    dirty = true;
    if (wanted !== 'running') {
      state = 'stopped';
      return;
    }
    crashes = upFor > STEADY_MS ? 1 : crashes + 1;
    const wait = Math.min(5_000 * 2 ** (crashes - 1), 5 * 60_000);
    state = 'crashed';
    log(`[Helper] The bot stopped by itself (${why}). Trying again in ${Math.round(wait / 1000)}s.`);
    retryTimer = setTimeout(start, wait);
  };
  proc.once('error', err => ended(err.message));
  proc.once('exit', (code, signal) => ended(signal || `code ${code}`));
}

async function stop() {
  clearTimeout(retryTimer);
  wanted = 'stopped';
  const proc = child;
  if (proc) {
    const gone = new Promise(r => proc.once('exit', r));
    proc.kill('SIGTERM');
    const kill = setTimeout(() => proc.kill('SIGKILL'), KILL_MS);
    await gone;
    clearTimeout(kill);
  }
  state = 'stopped';
  dirty = true;
}

async function restart() {
  await stop();
  wanted = 'running';
  crashes = 0;
  start();
}

// ---------- Update from GitHub ----------
const run = (cmd, args) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { cwd: ROOT, timeout: 180_000, maxBuffer: 5e6 }, (err, out, errOut) =>
      err ? reject(new Error(hideSecrets(errOut || err.message).trim().slice(-300))) : resolve(String(out).trim())
    )
  );
const hash = f => (existsSync(join(ROOT, f)) ? createHash('sha1').update(readFileSync(join(ROOT, f))).digest('hex') : '');

async function readVersion() {
  version = await run('git', ['log', '-1', '--format=%h %s']).catch(() => null);
}

// Swap this helper for its new version without the host noticing (same process, new code)
let reloadSelf = false;
async function reload() {
  const keep = wanted;
  try {
    await run(process.execPath, ['--check', 'host.js']);
  } catch (err) {
    log(`[Helper] The new helper has a mistake in it, so the old one keeps running: ${err.message}`);
    return;
  }
  await stop();
  wanted = keep;
  await report().catch(() => {});
  try {
    process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], BASE_ENV);
  } catch (err) {
    log(`[Helper] Couldn't load the new helper (${err.message}). Restart the server on the host's site.`);
    if (keep === 'running') start();
  }
}

async function update() {
  if (!existsSync(join(ROOT, '.git'))) throw new Error("This host's copy isn't linked to GitHub. Update it on the host's site.");
  const before = await run('git', ['rev-parse', 'HEAD']);
  const [lock, self] = [hash('package-lock.json'), hash('host.js')];
  await run('git', ['pull', '--ff-only']);
  const after = await run('git', ['rev-parse', 'HEAD']);
  await readVersion();
  if (before === after) return 'Already up to date.';
  if (hash('package-lock.json') !== lock) await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund']);
  const helperChanged = hash('host.js') !== self;
  if (helperChanged && typeof process.execve === 'function') {
    reloadSelf = true; // reloading restarts the bot too
    return `Updated to ${version}, including the helper.`;
  }
  if (wanted === 'running') await restart();
  if (!helperChanged) return `Updated to ${version}.`;
  return `Updated to ${version}. The helper changed too, so restart the server on the host's site to finish.`;
}

// ---------- Orders from the dashboard ----------
const ACTIONS = {
  start: async () => {
    if (child) return 'Already running.';
    wanted = 'running';
    crashes = 0;
    start();
    return 'Started.';
  },
  stop: async () => (await stop(), 'Stopped.'),
  restart: async () => (await restart(), 'Restarted.'),
  update,
};

async function runOrders() {
  const orders = await db('bot_commands?status=eq.pending&order=id&limit=5');
  for (const o of orders || []) {
    if (Date.now() - new Date(o.created_at).getTime() > STALE_MS) {
      await db(`bot_commands?id=eq.${o.id}`, { method: 'PATCH', body: { status: 'error', result: 'Too old: the helper was offline when this was pressed.', done_at: now() } });
      continue;
    }
    // Claim it first, so it can never run twice
    const mine = await db(`bot_commands?id=eq.${o.id}&status=eq.pending`, { method: 'PATCH', body: { status: 'running' }, prefer: 'return=representation' });
    if (!mine?.length) continue;
    log(`[Helper] ${o.action} pressed on the dashboard`);
    let done;
    try {
      if (!Object.hasOwn(ACTIONS, o.action)) throw new Error('Unknown action.');
      done = { status: 'done', result: await ACTIONS[o.action]() };
    } catch (err) {
      done = { status: 'error', result: hideSecrets(err.message).slice(0, 300) };
    }
    log(`[Helper] ${done.result}`);
    await report();
    await db(`bot_commands?id=eq.${o.id}`, { method: 'PATCH', body: { ...done, done_at: now() } });
    if (reloadSelf) {
      reloadSelf = false;
      await reload();
    }
  }
}

let lastReport = 0;
async function report(offline = false) {
  dirty = false;
  lastReport = Date.now();
  try {
    await db('bot_host?on_conflict=id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: { id: 'rushed', state: offline ? 'offline' : state, wanted, started_at: startedAt, crashes, version, logs: lines.join('\n'), last_seen: now() },
    });
  } catch (err) {
    dirty = true;
    throw err;
  }
}

let quitting = false;
async function quit() {
  if (quitting) return;
  quitting = true;
  const keep = wanted; // the host going down isn't the same as pressing Stop
  await stop();
  wanted = keep;
  if (KEY) await report(true).catch(() => {});
  process.exit(0);
}

async function main() {
  process.on('SIGTERM', quit);
  process.on('SIGINT', quit);
  await readVersion();
  if (KEY) {
    // Stay stopped if it was stopped from the dashboard before the host restarted
    try {
      const [row] = await db('bot_host?id=eq.rushed&select=wanted');
      if (row?.wanted === 'stopped') wanted = 'stopped';
    } catch (err) {
      dbFailed(err);
    }
  } else {
    console.warn('[Helper] No SUPABASE_SERVICE_ROLE_KEY, so the dashboard buttons are off. The bot still runs.');
  }
  log(`[Helper] Ready on Node ${process.version}`);
  if (wanted === 'running') start();
  else log('[Helper] The bot was stopped from the dashboard, so it stays off. Press Start there to turn it on.');
  while (KEY && !quitting) {
    try {
      await runOrders();
      if (!quitting && (dirty || Date.now() - lastReport > REPORT_MS)) await report();
      lastDbError = '';
    } catch (err) {
      dbFailed(err);
    }
    await sleep(POLL_MS);
  }
}

main();
