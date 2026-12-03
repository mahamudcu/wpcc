'use strict';

// `wpcc --setup` / `wpcc --unsetup`: install or remove a minimal sudoers rule
// so a normal user can clear caches without running wpcc as root.
//
// The rule allows exactly one command, with exactly these arguments:
//   <user> ALL=(root) NOPASSWD: /usr/bin/tee /proc/sys/vm/drop_caches

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { teePath, DROP_CACHES_PATH, SUDOERS_FILE } = require('./cache');

const USERNAME_RE = /^[a-z_][a-z0-9_.-]*\$?$/i;

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  return r.status === 0;
}

function targetUser() {
  // If invoked as `sudo wpcc --setup`, set it up for the real user.
  return process.env.SUDO_USER || os.userInfo().username;
}

function setup() {
  const tee = teePath();
  if (!tee) {
    process.stderr.write('wpcc: could not find "tee" in /usr/bin or /bin.\n');
    return 1;
  }
  const user = targetUser();
  if (!USERNAME_RE.test(user)) {
    process.stderr.write(`wpcc: unsupported username "${user}".\n`);
    return 1;
  }
  if (user === 'root') {
    process.stdout.write('wpcc: you are root, which can already clear caches. Nothing to set up.\n');
    return 0;
  }

  const rule = `# Installed by "wpcc --setup": lets ${user} clear kernel caches without a password.\n` +
    `# Remove with "wpcc --unsetup" or: sudo rm ${SUDOERS_FILE}\n` +
    `${user} ALL=(root) NOPASSWD: ${tee} ${DROP_CACHES_PATH}\n`;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wpcc-'));
  const tmp = path.join(dir, 'wpcc.sudoers');
  try {
    fs.writeFileSync(tmp, rule, { mode: 0o644 });
    process.stdout.write(
      `wpcc will install this sudoers rule at ${SUDOERS_FILE}:\n\n` +
      `  ${user} ALL=(root) NOPASSWD: ${tee} ${DROP_CACHES_PATH}\n\n` +
      'It allows only writing to drop_caches, nothing else. sudo may ask for your password.\n\n'
    );
    if (!run('sudo', ['visudo', '-cf', tmp])) {
      process.stderr.write('wpcc: the rule failed validation, nothing was installed.\n');
      return 1;
    }
    if (!run('sudo', ['install', '-m', '0440', '-o', 'root', '-g', 'root', tmp, SUDOERS_FILE])) {
      process.stderr.write('wpcc: could not install the rule.\n');
      return 1;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`\nDone. Now just run "wpcc" (no sudo needed) to clear caches.\n`);
  return 0;
}

function unsetup() {
  if (!fs.existsSync(SUDOERS_FILE)) {
    process.stdout.write('wpcc: no sudoers rule installed, nothing to remove.\n');
    return 0;
  }
  if (!run('sudo', ['rm', '-f', SUDOERS_FILE])) return 1;
  process.stdout.write(`Removed ${SUDOERS_FILE}.\n`);
  return 0;
}

module.exports = { setup, unsetup };
