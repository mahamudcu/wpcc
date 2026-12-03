'use strict';

const fs = require('fs');
const { spawnSync } = require('child_process');
const { readMemory } = require('./meminfo');

const DROP_CACHES_PATH = '/proc/sys/vm/drop_caches';

function isRoot() {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

/** True when the current process may write to /proc/sys/vm/drop_caches. */
function canDropCaches() {
  try {
    fs.accessSync(DROP_CACHES_PATH, fs.constants.W_OK);
    return true;
  } catch (_) {
    return false;
  }
}

function permissionResult(before, message) {
  return {
    ok: false,
    reason: 'permission',
    message: message || 'Permission denied — run with sudo for cache clearing (sudo wpcc)',
    before,
    at: new Date(),
  };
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
    return { ok: false, reason: 'error', message: `Cannot read /proc/meminfo: ${err.message}`, at: new Date() };
  }

  if (!canDropCaches()) return permissionResult(before);

  // If sync fails we still continue: the kernel never discards dirty pages,
  // so dropping caches stays safe — just fewer pages are reclaimable.
  const sync = spawnSync('sync', { stdio: 'ignore', timeout: 60000 });
  const synced = !sync.error && sync.status === 0;

  try {
    fs.writeFileSync(DROP_CACHES_PATH, '3\n');
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') {
      return permissionResult(
        before,
        err.code === 'EROFS'
          ? 'drop_caches is read-only here (container/VM?) — cannot clear cache'
          : undefined
      );
    }
    return { ok: false, reason: 'error', message: `Cache clear failed: ${err.message}`, before, at: new Date() };
  }

  const after = readMemory();
  return {
    ok: true,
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

module.exports = { dropCaches, canDropCaches, isRoot, DROP_CACHES_PATH };
