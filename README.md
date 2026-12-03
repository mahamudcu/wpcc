# wpcc — Watch & Purge Cache

An **ultra-lightweight, htop-style memory monitor for Linux** that safely clears reclaimable kernel caches when it starts and shows you exactly how much memory was freed.

```
 wpcc  v1.0.0 Watch & Purge Cache          my-laptop  up 6h 33m  load 1.43 1.33 1.31  17:16:24

  Mem    [|||||||||||||||||||||||||||||||||||||||||||||||||        ]   70.3%  10.9 GB / 15.5 GB
  Avail  [|||||||||||||                                            ]   22.1%  3.4 GB available
  Cache  [||||||||||||||||                                         ]   27.4%  4.3 GB reclaimable
  Swap   [||                                                       ]    3.6%  74.1 MB / 2.0 GB
         | used  | buffers  | cache

  Total           15.5 GB          Buffers        312.8 MB
  Used            10.9 GB          Cached           3.6 GB
  Free           350.3 MB          SReclaimable   379.7 MB
  Available        3.4 GB          Shmem          872.3 MB
  Swap used       74.1 MB          Dirty            1.5 MB

  Cache clear
  ✔ Freed: 3.4 GB  cache 4.3 GB → 0.9 GB  ·  212 ms  ·  at 17:16:23
  Session: 1 clear(s), 3.4 GB freed in total

 c  Clear   r  Refresh   q  Quit                        ● root: cache clearing enabled
```

- **Zero dependencies.** Plain Node.js and ANSI escape codes, so it installs in seconds and uses very little CPU and memory.
- **Live view** of total, used, available, reclaimable cache and swap, read from `/proc/meminfo`.
- **Clears cache on launch** (`sync` followed by `echo 3 > /proc/sys/vm/drop_caches`) and reports the memory freed.
- **Fails safely without root.** The UI keeps running and tells you to use `sudo`.

## Requirements

- Linux (Ubuntu, Debian, Fedora, Arch, and so on). On macOS and Windows, wpcc prints a clear message and exits.
- Node.js 14 or newer.
- Root (`sudo`) **only** for clearing caches, or a one-time `wpcc --setup`. Monitoring works for any user.

## Installation

```bash
npm install -g wpcc
```

Or run it once without installing:

```bash
npx wpcc --no-clear
```

## Usage

```bash
wpcc --setup         # one-time: allow cache clearing without sudo
sudo wpcc            # clear caches now, then watch memory live
wpcc                 # watch memory only (clearing needs root, and the UI tells you so)
wpcc --no-clear      # watch only, without clearing on launch
wpcc --once          # print one snapshot and exit (useful in scripts)
wpcc -i 2            # refresh every 2 seconds
```

| Option | Description |
|---|---|
| `--no-clear` | Don't clear caches on launch |
| `-i, --interval <sec>` | Refresh interval in seconds (default `1`, minimum `0.2`) |
| `--setup` / `--unsetup` | Install or remove the passwordless rule for cache clearing (see below) |
| `--once` | Print a single snapshot and exit. This is also used automatically when output is piped. |
| `--no-color` | Disable colors. The `NO_COLOR` environment variable is also honored. |
| `-h, --help` | Show help |
| `-v, --version` | Show version |

**Keyboard shortcuts in the live UI**

| Key | Action |
|---|---|
| `c` | Clear caches again and update the "Freed" readout |
| `r` | Refresh now |
| `q` / `Ctrl+C` | Quit and restore the terminal |

### Clear caches without sudo (recommended)

Clearing caches needs root. Instead of typing `sudo` every time, run this once:

```bash
wpcc --setup
```

It asks for your password once and installs a tiny rule at `/etc/sudoers.d/wpcc`:

```
youruser ALL=(root) NOPASSWD: /usr/bin/tee /proc/sys/vm/drop_caches
```

That rule lets your user do **exactly one thing** as root without a password: write to `drop_caches`. After that, plain `wpcc` clears caches, and the bottom bar shows **● sudo rule: cache clearing enabled**. To remove the rule, run `wpcc --unsetup`.

### "sudo: wpcc: command not found"?

If you installed Node with **nvm** (or another per-user manager), `sudo` uses a different `PATH` and cannot find `node` or `wpcc`. Either use `wpcc --setup` (above), or keep your `PATH` when calling sudo:

```bash
sudo env "PATH=$PATH" wpcc
```

## How cache clearing works (and why it's safe)

Linux uses spare RAM to cache files you've read (the **page cache**) and filesystem metadata (**dentries** and **inodes**). This is a good thing: cached data is served from RAM instead of disk, and the kernel frees it automatically when programs need memory. That's why `Available` is much larger than `Free`.

When you run wpcc as root, it:

1. **Runs `sync`.** This writes all pending ("dirty") data to disk, so nothing that hasn't been saved yet is involved.
2. **Writes `3` to `/proc/sys/vm/drop_caches`.** The kernel then discards *clean* cached pages, dentries and inodes:
   - `1` = page cache only
   - `2` = dentries + inodes
   - `3` = both
3. **Reads `/proc/meminfo` before and after**, and shows how much memory moved from cache back to free (`Freed: …`).

This is **non-destructive**. The kernel never drops dirty pages or memory that belongs to running programs. Nothing is lost; the cache simply refills as files are read again.

> **Good to know:** dropping caches does not make a system faster in normal use. Right afterwards, reading files may be slightly slower because data has to come from disk again. It's useful for benchmarking, for testing cold-cache behaviour, for seeing how much RAM your programs really use, or when you just want to see a clean baseline.

**What the numbers mean**

| Metric | Source (`/proc/meminfo`) |
|---|---|
| Total | `MemTotal` |
| Used | `MemTotal − MemFree − Buffers − Cached − SReclaimable` (the same convention as `htop` and `free`) |
| Available | `MemAvailable`: what programs can actually get, including reclaimable cache |
| Reclaimable cache | `Buffers + Cached + SReclaimable` |
| Freed | Increase in `MemFree` across the clear |

## Project structure

```
wpcc/
├── bin/wpcc.js       # CLI entry point (#!/usr/bin/env node)
├── src/
│   ├── index.js      # argument parsing, platform check, mode selection
│   ├── tui.js        # live terminal UI (rendering, keys, terminal restore)
│   ├── meminfo.js    # /proc/meminfo parsing and metrics
│   ├── cache.js      # safe sync + drop_caches with permission handling
│   ├── setup.js      # wpcc --setup / --unsetup (sudoers rule)
│   └── format.js     # byte, percent and time formatting
├── test/run.js       # dependency-free tests (npm test)
├── package.json
├── LICENSE           # MIT
└── README.md
```

## Contributing

Contributions are welcome, whether you're fixing a typo or adding a feature.

1. **Fork** the repo and create a branch: `git checkout -b feature/my-idea`
2. **Install and run locally:**
   ```bash
   git clone https://github.com/mahamudcu/wpcc.git
   cd wpcc
   npm link            # makes the `wpcc` command point at your local copy
   wpcc --no-clear
   ```
3. **Test:** `npm test`
4. **Commit** with a clear message and **open a pull request** that describes what you changed and why.

**Guidelines**

- Keep it **dependency-free** and lightweight. That's the point of the project.
- Never throw from the render loop. Errors should appear in the UI, and the terminal must always be restored.
- Keep Node 14 compatibility (avoid newer-only syntax and APIs).
- Add or update tests in `test/run.js` for logic changes.
- Be kind and constructive in issues and reviews.

**Ideas for contributions:** per-process memory top list, a `--level 1|2|3` option for drop_caches, a sparkline of memory history, a JSON output mode.

## License

[MIT](LICENSE)
