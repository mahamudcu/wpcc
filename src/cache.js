'use strict';

const fs = require('fs');
const { spawnSync } = require('child_process');
const { readMemory } = require('./meminfo');

const DROP_CACHES_PATH = '/proc/sys/vm/drop_caches';
const SUDOERS_FILE = '/etc/sudoers.d/wpcc';

function uid() {
  return typeof process.getuid === 'function' ? process.getuid() : -1;
}

function isRoot() {
  return uid() === 0;
}

/** Absolute path of `tee`, used for the passwordless sudo rule (wpcc --setup). */
function teePath() {
  for (const p of ['/usr/bin/tee', '/bin/tee']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** True if `sudo -n tee drop_caches` is allowed without a password (rule installed by wpcc --setup). */
function hasSudoRule() {
  const tee = teePath();
  if (!tee) return false;
  const r = spawnSync('sudo', ['-n', '-l', tee, DROP_CACHES_PATH], { stdio: 'ignore', timeout: 5000 });
  return !r.error && r.status === 0;
}

/**
 * How cache clearing can be done right now:
 *   'root' — running as root, write directly
 *   'sudo' — not root, but the passwordless sudo rule is installed
 *   null   — not possible
 */
function clearMethod() {
  if (isRoot()) return 'root';
  if (hasSudoRule()) return 'sudo';
  return null;
}

function canDropCaches() {
  return clearMethod() !== null;
}

function writeDropCaches(method) {
  if (method === 'root') {
    try {
      fs.writeFileSync(DROP_CACHES_PATH, '3\n');
      return { ok: true };
    } catch (err) {
      return { ok: false, code: err.code, message: err.message };
    }
  }
  const r = spawnSync('sudo', ['-n', teePath(), DROP_CACHES_PATH], {
    input: '3\n',
    stdio: ['pipe', 'ignore', 'pipe'],
    timeout: 10000,
  });
  if (!r.error && r.status === 0) return { ok: true };
  const stderr = r.stderr ? String(r.stderr).trim().split('\n').pop() : '';
  return { ok: false, code: 'SUDO', message: (r.error && r.error.message) || stderr || `sudo exited with ${r.status}` };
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
 * Never throws: always returns a result object for the UI to display.
 */
function dropCaches() {
  const started = Date.now();
  let before;
  try {
    before = readMemory();
  } catch (err) {
    return failure('error', `Cannot read /proc/meminfo: ${err.message}`);
  }

  const method = clearMethod();
  if (!method) {
    return failure('permission', 'Not root — run "wpcc --setup" once, or start with sudo', before);
  }

  // If sync fails we still continue: the kernel never discards dirty pages,
  // so dropping caches stays safe — just fewer pages are reclaimable.
  const sync = spawnSync('sync', { stdio: 'ignore', timeout: 60000 });
  const synced = !sync.error && sync.status === 0;

  const w = writeDropCaches(method);
  if (!w.ok) {
    if (w.code === 'EROFS') {
      return failure('permission', 'drop_caches is read-only here (container/VM?) — cannot clear cache', before);
    }
    const via = method === 'root' ? `as root (uid ${uid()})` : 'via sudo rule';
    return failure('error', `Cache clear failed ${via}: ${w.code ? `${w.code} ` : ''}${w.message}`, before);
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
  canDropCaches,
  clearMethod,
  isRoot,
  uid,
  teePath,
  DROP_CACHES_PATH,
  SUDOERS_FILE,
};
