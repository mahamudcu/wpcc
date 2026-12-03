'use strict';

const fs = require('fs');
const { spawnSync } = require('child_process');
const { readMemory } = require('./meminfo');

const DROP_CACHES_PATH = '/proc/sys/vm/drop_caches';
const SUDOERS_FILE = '/etc/sudoers.d/wpcc';
const SUDO_PROMPT = '[wpcc] password for %u (needed to clear caches): ';

function uid() {
  return typeof process.getuid === 'function' ? process.getuid() : -1;
}

function isRoot() {
  return uid() === 0;
}

function firstExisting(paths) {
  for (const p of paths) if (fs.existsSync(p)) return p;
  return null;
}

/** Absolute path of `tee`, used for the optional passwordless rule (wpcc --setup). */
function teePath() {
  return firstExisting(['/usr/bin/tee', '/bin/tee']);
}

function sudoPath() {
  return firstExisting(['/usr/bin/sudo', '/bin/sudo', '/usr/local/bin/sudo']);
}

function quietSudo(args) {
  const sudo = sudoPath();
  if (!sudo) return false;
  const r = spawnSync(sudo, args, { stdio: 'ignore', timeout: 5000 });
  return !r.error && r.status === 0;
}

/** True if the optional rule from `wpcc --setup` is installed. */
function hasSudoRule() {
  const tee = teePath();
  return !!tee && quietSudo(['-n', '-l', tee, DROP_CACHES_PATH]);
}

/**
 * How cache clearing can be done:
 *   'root' — running as root, write directly
 *   'rule' — passwordless rule from `wpcc --setup`
 *   'sudo' — via sudo (asks for the password when sudo hasn't cached it)
 *   null   — not possible (no sudo on this system)
 */
function clearMethod() {
  if (isRoot()) return 'root';
  if (hasSudoRule()) return 'rule';
  if (sudoPath()) return 'sudo';
  return null;
}

/** True when clearing right now would need the user to type their password. */
function needsPassword(method) {
  return method === 'sudo' && !quietSudo(['-n', 'true']);
}

function writeDropCaches(method, allowPrompt) {
  if (method === 'root') {
    try {
      fs.writeFileSync(DROP_CACHES_PATH, '3\n');
      return { ok: true };
    } catch (err) {
      return { ok: false, code: err.code, message: `${err.code || ''} ${err.message}`.trim() };
    }
  }

  if (method === 'rule') {
    const r = spawnSync(sudoPath(), ['-n', teePath(), DROP_CACHES_PATH], {
      input: '3\n',
      stdio: ['pipe', 'ignore', 'pipe'],
      timeout: 10000,
    });
    if (!r.error && r.status === 0) return { ok: true };
    return { ok: false, message: lastLine(r) || 'sudo rule failed' };
  }

  // method === 'sudo': only this tiny shell command runs as root, never Node itself.
  const cmd = ['/bin/sh', '-c', `echo 3 > ${DROP_CACHES_PATH}`];
  if (allowPrompt) {
    const r = spawnSync(sudoPath(), ['-p', SUDO_PROMPT, ...cmd], { stdio: 'inherit' });
    if (!r.error && r.status === 0) return { ok: true };
    return { ok: false, code: 'AUTH', message: 'sudo failed — wrong password, cancelled, or no sudo rights' };
  }
  const r = spawnSync(sudoPath(), ['-n', ...cmd], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 10000 });
  if (!r.error && r.status === 0) return { ok: true };
  return { ok: false, code: 'AUTH', message: 'sudo password needed to clear caches' };
}

function lastLine(r) {
  if (r.error) return r.error.message;
  return r.stderr ? String(r.stderr).trim().split('\n').pop() : '';
}

function failure(reason, message, before) {
  return { ok: false, reason, message, before, at: new Date() };
}

/**
 * Safely drop clean kernel caches:
 *   1. `sync` flushes dirty pages to disk, so nothing unwritten is discarded.
 *   2. Writing "3" to drop_caches frees the page cache, dentries and inodes.
 * The kernel only discards *clean*, reclaimable memory; no process data is lost.
 *
 * options.allowPrompt: let sudo ask for a password on the terminal.
 * Never throws: always returns a result object for the UI to display.
 */
function dropCaches(options = {}) {
  const started = Date.now();
  let before;
  try {
    before = readMemory();
  } catch (err) {
    return failure('error', `Cannot read /proc/meminfo: ${err.message}`);
  }

  const method = options.method || clearMethod();
  if (!method) {
    return failure('permission', 'Clearing caches needs root, and sudo is not installed — run wpcc as root', before);
  }

  // `sync` needs no privileges. If it fails we still continue: the kernel never
  // discards dirty pages, so dropping caches stays safe (just frees less).
  const sync = spawnSync('sync', { stdio: 'ignore', timeout: 60000 });
  const synced = !sync.error && sync.status === 0;

  const w = writeDropCaches(method, !!options.allowPrompt);
  if (!w.ok) {
    if (w.code === 'EROFS') {
      return failure('permission', 'drop_caches is read-only here (container/VM?) — cannot clear cache', before);
    }
    if (w.code === 'AUTH') return failure('auth', w.message, before);
    const via = method === 'root' ? `as root (uid ${uid()})` : `via ${method}`;
    return failure('error', `Cache clear failed ${via}: ${w.message}`, before);
  }

  const after = readMemory();
  return {
    ok: true,
    method,
    before,
    after,
    // Memory that moved from "cache" back to "free".
    freed: Math.max(0, after.free - before.free),
    cacheDropped: Math.max(0, before.cache - after.cache),
    synced,
    durationMs: Date.now() - started,
    at: new Date(),
  };
}

module.exports = {
  dropCaches,
  clearMethod,
  needsPassword,
  isRoot,
  uid,
  teePath,
  DROP_CACHES_PATH,
  SUDOERS_FILE,
};
