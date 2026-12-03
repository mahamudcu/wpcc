'use strict';

const { version } = require('../package.json');

const HELP = `wpcc v${version} — Watch & Purge Cache

A lightweight htop-style Linux memory monitor. On launch it safely drops
reclaimable kernel caches (sync + /proc/sys/vm/drop_caches) and shows how
much memory was freed, then keeps a live view of RAM, cache and swap.

Usage:
  wpcc [options]
  wpcc --setup           One-time: allow cache clearing without sudo

Options:
  --no-clear             Start without clearing caches (monitor only)
  -i, --interval <sec>   Refresh interval in seconds (default: 1, min: 0.2)
  --once                 Print a single snapshot and exit (no live UI)
  --setup                Install a sudoers rule so "wpcc" can clear caches
                         without sudo (allows only writing drop_caches)
  --unsetup              Remove that sudoers rule
  --no-color             Disable colors (NO_COLOR is also honored)
  -h, --help             Show this help
  -v, --version          Show version

Keys (live UI):
  c   Clear caches again        r   Refresh now        q / Ctrl+C   Quit
`;

function parseArgs(argv) {
  const opts = {
    noClear: false,
    interval: 1000,
    once: false,
    setup: false,
    unsetup: false,
    color: !('NO_COLOR' in process.env),
    help: false,
    version: false,
  };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let value;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq !== -1) {
      value = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    switch (arg) {
      case '-h': case '--help': opts.help = true; break;
      case '-v': case '-V': case '--version': opts.version = true; break;
      case '--no-clear': opts.noClear = true; break;
      case '--once': opts.once = true; break;
      case '--setup': opts.setup = true; break;
      case '--unsetup': opts.unsetup = true; break;
      case '--no-color': opts.color = false; break;
      case '-i': case '--interval': {
        if (value === undefined) value = argv[++i];
        const sec = Number(value);
        if (!Number.isFinite(sec) || sec < 0.2) {
          throw new Error(`invalid --interval "${value}" (expected a number of seconds >= 0.2)`);
        }
        opts.interval = Math.round(sec * 1000);
        break;
      }
      default:
        throw new Error(`unknown option "${argv[i]}"`);
    }
  }
  return opts;
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`wpcc: ${err.message}\nRun "wpcc --help" for usage.\n`);
    return 2;
  }
  if (opts.help) { process.stdout.write(HELP); return 0; }
  if (opts.version) { process.stdout.write(`${version}\n`); return 0; }

  if (process.platform !== 'linux') {
    process.stderr.write(
      `wpcc: this tool only works on Linux (detected "${process.platform}").\n` +
      'It reads /proc/meminfo and uses /proc/sys/vm/drop_caches, which only exist on Linux.\n'
    );
    return 1;
  }

  if (opts.setup || opts.unsetup) {
    const { setup, unsetup } = require('./setup');
    return opts.setup ? setup() : unsetup();
  }

  const { runInteractive, runOnce } = require('./tui');
  const interactive = !opts.once && process.stdout.isTTY && process.stdin.isTTY;
  if (!interactive) return runOnce(opts);
  runInteractive(opts);
  return null; // keep running; the TUI exits the process itself
}

module.exports = { main, parseArgs, HELP };
