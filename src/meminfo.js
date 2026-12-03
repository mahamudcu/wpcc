'use strict';

const fs = require('fs');

const MEMINFO_PATH = '/proc/meminfo';

/**
 * Parse the text of /proc/meminfo into an object of byte values.
 * Lines look like: "MemTotal:       16314880 kB"
 */
function parseMeminfo(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const m = /^([\w()]+):\s+(\d+)(\s+kB)?/.exec(line);
    if (!m) continue;
    const n = Number(m[2]);
    out[m[1]] = m[3] ? n * 1024 : n;
  }
  return out;
}

/**
 * Turn raw meminfo values into the metrics wpcc displays.
 * "used" follows the htop/free convention: total - free - buffers - cache.
 */
function summarize(raw) {
  const total = raw.MemTotal || 0;
  const free = raw.MemFree || 0;
  const buffers = raw.Buffers || 0;
  const cached = raw.Cached || 0;
  const sreclaimable = raw.SReclaimable || 0;
  const shmem = raw.Shmem || 0;
  const cache = buffers + cached + sreclaimable;
  // MemAvailable exists on kernels >= 3.14; estimate on older ones.
  const available = raw.MemAvailable != null ? raw.MemAvailable : free + cache;
  const used = Math.max(0, total - free - cache);
  const swapTotal = raw.SwapTotal || 0;
  const swapFree = raw.SwapFree || 0;

  return {
    total,
    free,
    used,
    available,
    buffers,
    cached,
    sreclaimable,
    shmem,
    cache,
    dirty: raw.Dirty || 0,
    swapTotal,
    swapFree,
    swapUsed: Math.max(0, swapTotal - swapFree),
    swapCached: raw.SwapCached || 0,
  };
}

function readMemory() {
  return summarize(parseMeminfo(fs.readFileSync(MEMINFO_PATH, 'utf8')));
}

function readUptime() {
  try {
    return Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]) || 0;
  } catch (_) {
    return 0;
  }
}

module.exports = { parseMeminfo, summarize, readMemory, readUptime, MEMINFO_PATH };
