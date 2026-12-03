'use strict';

const os = require('os');
const { readMemory, readUptime } = require('./meminfo');
const { dropCaches, clearMethod, needsPassword } = require('./cache');
const { formatBytes, formatPercent, formatDuration, formatTime } = require('./format');
const { version } = require('../package.json');

const CSI = '\x1b[';
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/;

// ---------------------------------------------------------------- styling --

function makeColors(enabled) {
  const wrap = (code) => (s) => (enabled ? `${CSI}${code}m${s}${CSI}0m` : String(s));
  return {
    enabled,
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    blue: wrap('34'),
    cyan: wrap('36'),
    inverse: wrap('7'),
    keyHint: wrap('30;46'), // black on cyan, like htop's function bar
  };
}

function visibleLength(s) {
  return s.replace(new RegExp(ANSI_RE.source, 'g'), '').length;
}

/** Truncate a string containing ANSI codes to `width` visible columns. */
function truncate(s, width) {
  if (visibleLength(s) <= width) return s;
  let out = '';
  let count = 0;
  let i = 0;
  while (i < s.length && count < width) {
    if (s[i] === '\x1b') {
      const m = ANSI_RE.exec(s.slice(i));
      if (m && m.index === 0) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    out += s[i++];
    count++;
  }
  return out + `${CSI}0m`;
}

function padRight(s, width) {
  return s + ' '.repeat(Math.max(0, width - visibleLength(s)));
}

/** Join a left and right part so `right` hugs the right edge. */
function spread(left, right, width) {
  const gap = width - visibleLength(left) - visibleLength(right);
  return gap >= 1 ? left + ' '.repeat(gap) + right : left;
}

// ---------------------------------------------------------------- widgets --

/** htop-style meter: [|||||||||        ]. Segments are stacked left to right. */
function meter(segments, total, width, c) {
  const inner = Math.max(4, width - 2);
  let body = '';
  let filled = 0;
  for (const seg of segments) {
    const n = total > 0 ? Math.round((seg.value / total) * inner) : 0;
    const len = Math.max(0, Math.min(n, inner - filled));
    body += seg.color('|'.repeat(len));
    filled += len;
  }
  return c.bold('[') + body + ' '.repeat(inner - filled) + c.bold(']');
}

function meterRow(label, segments, value, total, detail, cols, c) {
  const labelCol = padRight(c.cyan(c.bold(label)), 7);
  const pct = formatPercent(value, total).padStart(6);
  const detailCol = `${pct}  ${detail}`;
  // Fixed detail column so every meter has the same width.
  const barWidth = Math.max(12, Math.min(70, cols - 2 - 7 - 2 - 30));
  return `  ${labelCol}${meter(segments, total, barWidth, c)}  ${detailCol}`;
}

// ----------------------------------------------------------------- screen --

/** Build the visible lines (without the bottom key bar) for the current state. */
function buildLines(state, cols, c) {
  const m = state.mem;
  const lines = [];

  // Header
  const left = `${c.inverse(c.bold(' wpcc '))} ${c.bold(`v${version}`)} ${c.dim('Watch & Purge Cache')}`;
  const load = os.loadavg().map((n) => n.toFixed(2)).join(' ');
  const right = c.dim(`${os.hostname()}  up ${formatDuration(readUptime())}  load ${load}  ${formatTime(new Date())} `);
  lines.push(spread(left, right, cols));
  lines.push('');

  // Meters
  const cacheOnly = m.cached + m.sreclaimable;
  lines.push(
    meterRow('Mem', [
      { value: m.used, color: c.green },
      { value: m.buffers, color: c.blue },
      { value: cacheOnly, color: c.yellow },
    ], m.used, m.total, `${formatBytes(m.used)} / ${formatBytes(m.total)}`, cols, c)
  );
  lines.push(
    meterRow('Avail', [{ value: m.available, color: c.cyan }], m.available, m.total,
      `${formatBytes(m.available)} available`, cols, c)
  );
  lines.push(
    meterRow('Cache', [{ value: m.cache, color: c.yellow }], m.cache, m.total,
      `${formatBytes(m.cache)} reclaimable`, cols, c)
  );
  if (m.swapTotal > 0) {
    lines.push(
      meterRow('Swap', [{ value: m.swapUsed, color: c.red }], m.swapUsed, m.swapTotal,
        `${formatBytes(m.swapUsed)} / ${formatBytes(m.swapTotal)}`, cols, c)
    );
  } else {
    lines.push(`  ${padRight(c.cyan(c.bold('Swap')), 7)}${c.dim('disabled')}`);
  }
  lines.push(`         ${c.green('|')}${c.dim(' used  ')}${c.blue('|')}${c.dim(' buffers  ')}${c.yellow('|')}${c.dim(' cache')}`);
  lines.push('');

  // Details table (two columns)
  const cell = (k, v) => padRight(`  ${c.dim(k.padEnd(13))}${c.bold(v.padStart(10))}`, 30);
  const rows = [
    ['Total', m.total, 'Buffers', m.buffers],
    ['Used', m.used, 'Cached', m.cached],
    ['Free', m.free, 'SReclaimable', m.sreclaimable],
    ['Available', m.available, 'Shmem', m.shmem],
    ['Swap used', m.swapUsed, 'Dirty', m.dirty],
  ];
  for (const [k1, v1, k2, v2] of rows) {
    lines.push(cell(k1, formatBytes(v1)) + '   ' + cell(k2, formatBytes(v2)));
  }
  lines.push('');

  // Cache-clear banner
  lines.push(`  ${c.bold('Cache clear')}`);
  lines.push(...clearBanner(state, c));
  return lines;
}

function clearBanner(state, c) {
  const r = state.lastClear;
  if (state.clearing) return [`  ${c.yellow('… Clearing caches (sync + drop_caches)…')}`];
  if (!r) {
    return [`  ${c.dim(state.noClear
      ? `Not cleared on launch (--no-clear).${state.interactive ? ' Press c to clear now.' : ''}`
      : 'Press c to clear reclaimable caches.')}`];
  }
  if (r.ok) {
    return [
      `  ${c.green(c.bold(`✔ Freed: ${formatBytes(r.freed)}`))}  ` +
        c.dim(`cache ${formatBytes(r.before.cache)} → ${formatBytes(r.after.cache)}  ·  ${r.durationMs} ms  ·  at ${formatTime(r.at)}`),
      `  ${c.dim(`Session: ${state.clearCount} clear(s), ${formatBytes(state.totalFreed)} freed in total`)}`,
    ];
  }
  if (r.reason === 'auth' || r.reason === 'permission') {
    return [
      `  ${c.yellow(c.bold(`⚠ ${r.message}`))}  ${c.dim(`at ${formatTime(r.at)}`)}`,
      `  ${c.dim(state.interactive ? 'Press c to try again.' : 'Run wpcc in a terminal to enter your sudo password.')}`,
    ];
  }
  return [`  ${c.red(c.bold(`✖ ${r.message}`))}  ${c.dim(`at ${formatTime(r.at)}`)}`];
}

const METHOD_LABEL = {
  root: '● root: cache clearing enabled ',
  rule: '● passwordless rule: cache clearing enabled ',
  sudo: '● cache clearing via sudo ',
};

function keyBar(state, cols, c) {
  const key = (k, label) => c.keyHint(` ${k} `) + ` ${label}  `;
  const left = key('c', 'Clear') + key('r', 'Refresh') + key('q', 'Quit');
  const right = state.method
    ? c.green(METHOD_LABEL[state.method])
    : c.yellow('● sudo not found: run as root to clear caches ');
  return spread(left, right, cols);
}

// ------------------------------------------------------------------- app --

function createState(options) {
  return {
    mem: readMemory(),
    lastClear: null,
    clearing: false,
    clearCount: 0,
    totalFreed: 0,
    noClear: !!options.noClear,
    interactive: !!options.interactive,
    method: clearMethod(),
  };
}

function applyClear(state, allowPrompt) {
  const r = dropCaches({ method: state.method, allowPrompt });
  state.lastClear = r;
  if (r.ok) {
    state.clearCount += 1;
    state.totalFreed += r.freed;
    state.mem = r.after;
  }
  return r;
}

const PASSWORD_NOTE = 'wpcc: clearing kernel caches needs root. sudo will ask for your password\n' +
  '      (only "echo 3 > /proc/sys/vm/drop_caches" runs as root; Ctrl+C to cancel).\n';

/** Non-interactive mode: print one snapshot and exit (used for --once or when piped). */
function runOnce(options) {
  const c = makeColors(options.color && process.stdout.isTTY);
  const state = createState(options);
  if (!options.noClear) {
    const canPrompt = !!process.stdin.isTTY;
    if (canPrompt && needsPassword(state.method)) process.stderr.write(PASSWORD_NOTE);
    applyClear(state, canPrompt);
  }
  state.mem = readMemory();
  const cols = process.stdout.columns || 100;
  process.stdout.write(buildLines(state, cols, c).join('\n') + '\n');
  return state.lastClear && !state.lastClear.ok ? 1 : 0;
}

/** Interactive live TUI. */
function runInteractive(options) {
  const out = process.stdout;
  const stdin = process.stdin;
  const c = makeColors(options.color);
  const state = createState({ ...options, interactive: true });
  let timer = null;
  let closed = false;
  let active = false; // true while the full-screen UI is shown

  const render = () => {
    if (closed || !active) return;
    const cols = out.columns || 80;
    const rows = out.rows || 24;
    const lines = buildLines(state, cols, c).slice(0, Math.max(0, rows - 1));
    let frame = '';
    for (let i = 0; i < lines.length; i++) {
      frame += `${CSI}${i + 1};1H${truncate(lines[i], cols)}${CSI}K`;
    }
    for (let i = lines.length; i < rows - 1; i++) frame += `${CSI}${i + 1};1H${CSI}K`;
    frame += `${CSI}${rows};1H${truncate(keyBar(state, cols, c), cols)}${CSI}K`;
    out.write(frame);
  };

  const refresh = () => {
    try {
      state.mem = readMemory();
    } catch (_) { /* keep last good reading */ }
    render();
  };

  // Enter / leave the full-screen UI. Leaving hands the terminal back so sudo
  // can read a password; stdin is paused so Node doesn't swallow keystrokes.
  const enterScreen = () => {
    out.write(`${CSI}?1049h${CSI}?25l${CSI}2J`);
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    active = true;
    timer = setInterval(refresh, options.interval);
    render();
  };
  const leaveScreen = () => {
    active = false;
    clearInterval(timer);
    out.write(`${CSI}0m${CSI}?25h${CSI}?1049l`);
    if (stdin.isTTY) stdin.setRawMode(false);
    stdin.pause();
  };

  /** Clear with a visible sudo password prompt (outside the full-screen UI). */
  const clearWithPrompt = () => {
    const wasActive = active;
    if (wasActive) leaveScreen();
    out.write(PASSWORD_NOTE);
    applyClear(state, true);
    if (wasActive && !closed) enterScreen();
  };

  const clearNow = () => {
    if (state.clearing) return;
    if (needsPassword(state.method)) return clearWithPrompt();
    state.clearing = true;
    render();
    // Let the "Clearing…" frame reach the terminal before the blocking sync.
    setTimeout(() => {
      applyClear(state, false);
      state.clearing = false;
      refresh();
    }, 20);
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (active) leaveScreen();
    stdin.pause();
  };

  const quit = (code = 0) => {
    cleanup();
    if (state.clearCount > 0) {
      out.write(`wpcc: ${state.clearCount} cache clear(s), ${formatBytes(state.totalFreed)} freed this session.\n`);
    }
    process.exit(code);
  };

  process.on('exit', cleanup);
  ['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((sig) => process.on(sig, () => quit(0)));
  process.on('uncaughtException', (err) => {
    cleanup();
    process.stderr.write(`wpcc: unexpected error: ${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  });

  stdin.setEncoding('utf8');
  stdin.on('data', (chunk) => {
    for (const ch of chunk) {
      if (ch === 'q' || ch === 'Q' || ch === '\u0003' || ch === '\u0004') return quit(0);
      if (ch === 'c' || ch === 'C') clearNow();
      else if (ch === 'r' || ch === 'R') refresh();
    }
  });
  out.on('resize', () => {
    if (!active) return;
    out.write(`${CSI}2J`);
    render();
  });

  // Ask for the sudo password (if needed) before the full-screen UI starts.
  const promptFirst = !options.noClear && needsPassword(state.method);
  if (promptFirst) clearWithPrompt();
  enterScreen();
  if (!options.noClear && !promptFirst) clearNow();
}

module.exports = { runInteractive, runOnce, buildLines, truncate, visibleLength, makeColors };
