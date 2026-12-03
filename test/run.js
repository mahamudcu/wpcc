'use strict';

// Dependency-free tests: `npm test`
const assert = require('assert');
const { parseMeminfo, summarize } = require('../src/meminfo');
const { formatBytes, formatPercent } = require('../src/format');
const { parseArgs } = require('../src/index');
const { truncate, visibleLength } = require('../src/tui');

const SAMPLE = `MemTotal:       16000000 kB
MemFree:         2000000 kB
MemAvailable:    9000000 kB
Buffers:          500000 kB
Cached:          5000000 kB
SwapCached:            0 kB
Shmem:            300000 kB
SReclaimable:     400000 kB
SwapTotal:       2000000 kB
SwapFree:        1500000 kB
Dirty:              1200 kB
HugePages_Total:       0
`;

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n${err.stack}`);
    process.exitCode = 1;
  }
}

test('parseMeminfo converts kB to bytes and keeps unitless values', () => {
  const raw = parseMeminfo(SAMPLE);
  assert.strictEqual(raw.MemTotal, 16000000 * 1024);
  assert.strictEqual(raw.HugePages_Total, 0);
});

test('summarize computes used, cache and swap', () => {
  const m = summarize(parseMeminfo(SAMPLE));
  const k = 1024;
  assert.strictEqual(m.cache, (500000 + 5000000 + 400000) * k);
  assert.strictEqual(m.used, (16000000 - 2000000 - 5900000) * k);
  assert.strictEqual(m.available, 9000000 * k);
  assert.strictEqual(m.swapUsed, 500000 * k);
});

test('summarize estimates available when MemAvailable is missing', () => {
  const m = summarize({ MemTotal: 100, MemFree: 10, Buffers: 5, Cached: 20 });
  assert.strictEqual(m.available, 35);
});

test('formatBytes', () => {
  assert.strictEqual(formatBytes(0), '0 B');
  assert.strictEqual(formatBytes(1536), '1.5 KB');
  assert.strictEqual(formatBytes(420.5 * 1024 * 1024), '420.5 MB');
  assert.strictEqual(formatPercent(1, 4), '25.0%');
});

test('parseArgs', () => {
  assert.strictEqual(parseArgs(['--no-clear']).noClear, true);
  assert.strictEqual(parseArgs(['-i', '2']).interval, 2000);
  assert.strictEqual(parseArgs(['--interval=0.5']).interval, 500);
  assert.throws(() => parseArgs(['--bogus']));
  assert.throws(() => parseArgs(['-i', '0']));
});

test('truncate respects ANSI codes', () => {
  const s = '\x1b[32mhello\x1b[0m world';
  assert.strictEqual(visibleLength(s), 11);
  assert.strictEqual(visibleLength(truncate(s, 7)), 7);
});

console.log(`\n${passed} test(s) passed`);
