// Mac <-> tablet sync, run on the Mac every 2 minutes by launchd. Does nothing when the tablet
// is unreachable; catches up as soon as it is back. Syncs:
//   1. state.json (approvals, people, contacts, schedules): merged both ways
//   2. Ping's code (self-edits made on either machine): git, both ways, tests before deploy
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { merge } from './sync-state.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname);
// Machine-specific details live in sync.local.json (never committed): {"tabletIp": "...", "tabletUser": "..."}
const LOCAL = (() => { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'sync.local.json'), 'utf8')); } catch { return {}; } })();
const TAB = process.env.TABLET_IP || LOCAL.tabletIp;
const TAB_USER = process.env.TABLET_USER || LOCAL.tabletUser || 'u0_a165';
if (!TAB) { console.log('sync: set TABLET_IP or sync.local.json'); process.exit(0); }
const KEY = path.join(os.homedir(), 'ai-gateway/phone/tablet_ssh_key');
const REMOTE_DIR = '/data/data/com.termux/files/home/ai-gateway/ping';
const SSH = ['-q', '-o', 'ConnectTimeout=10', '-o', 'BatchMode=yes', '-i', KEY, '-p', '8022', TAB];
const log = (...a) => console.log(new Date().toISOString(), 'sync', ...a);
const ssh = (cmd, input) => execFileSync('ssh', [...SSH, cmd], { input, encoding: 'utf8', timeout: 120_000 });
const git = (...a) => execFileSync('git', ['-c', 'user.name=Ping', '-c', 'user.email=ping@localhost', ...a], { cwd: DIR, encoding: 'utf8', env: { ...process.env, GIT_SSH_COMMAND: `ssh -q -o BatchMode=yes -i ${KEY} -p 8022` } }).trim();

try { ssh('true'); } catch { log('tablet not reachable, will retry'); process.exit(0); }

// 1. state
try {
  const local = JSON.parse(fs.readFileSync(path.join(DIR, 'state.json'), 'utf8'));
  const remote = JSON.parse(ssh(`cat ${REMOTE_DIR}/state.json`) || '{}');
  const merged = JSON.stringify(merge(merge(local, remote), local), null, 1);
  if (merged !== JSON.stringify(local, null, 1)) { fs.writeFileSync(path.join(DIR, 'state.json'), merged); log('state updated on Mac'); }
  if (merged !== JSON.stringify(remote, null, 1)) { ssh(`umask 077; cat > ${REMOTE_DIR}/state.json.new && mv ${REMOTE_DIR}/state.json.new ${REMOTE_DIR}/state.json`, merged); log('state updated on tablet'); }
} catch (e) { log('state sync failed:', e.message.split('\n')[0]); }

// 1b. tablet settings (kept in its untracked ping.env) + one-time wipe of old logs that held session keys
try {
  const want = { PING_MODEL: 'group/chat', PING_FALLBACK_MODEL: 'qwen3.8-27b', PING_STANDBY_DELAY: '15000' };
  const env = ssh(`cat ${REMOTE_DIR}/ping.env`);
  let next = env;
  for (const [k, v] of Object.entries(want)) next = new RegExp(`^${k}=`, 'm').test(next) ? next.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`) : next.trimEnd() + `\n${k}=${v}\n`;
  if (next !== env) { ssh(`umask 077; cat > ${REMOTE_DIR}/ping.env`, next); ssh('export SVDIR=$PREFIX/var/service; sv restart ping >/dev/null'); log('tablet settings updated'); }
  ssh(`test -f ${REMOTE_DIR}/.logs-wiped || { : > ~/ai-gateway/logs/ping.log; touch ${REMOTE_DIR}/.logs-wiped; }`);
} catch (e) { log('tablet settings failed:', e.message.split('\n')[0]); }

// 2. code
try {
  try { git('remote', 'get-url', 'tablet'); } catch { git('remote', 'add', 'tablet', `ssh://${TAB_USER}@${TAB}${REMOTE_DIR}`); }
  git('fetch', '-q', 'tablet', 'master');
  const mac = git('rev-parse', 'HEAD'), tab = git('rev-parse', 'tablet/master');
  let macChanged = false, tabChanged = false;
  if (mac !== tab) {
    const tabletAhead = (() => { try { git('merge-base', '--is-ancestor', mac, tab); return true; } catch { return false; } })();
    const macAhead = (() => { try { git('merge-base', '--is-ancestor', tab, mac); return true; } catch { return false; } })();
    if (tabletAhead) { git('merge', '--ff-only', '-q', 'tablet/master'); macChanged = true; }
    else if (!macAhead) {
      try { git('merge', '--no-edit', '-q', 'tablet/master'); macChanged = true; }
      catch { git('merge', '--abort'); throw new Error('code changed on both machines in the same place; kept each as is'); }
    }
    execFileSync(process.execPath, ['--test', 'test.mjs'], { cwd: DIR, stdio: 'pipe', timeout: 180_000 });
    git('push', '-q', 'tablet', 'HEAD:refs/heads/from-mac');
    ssh(`cd ${REMOTE_DIR} && git merge --ff-only -q from-mac`); tabChanged = true;
    log('code synced', mac.slice(0, 7), '<->', tab.slice(0, 7));
  }
  if (tabChanged) ssh('export SVDIR=$PREFIX/var/service; sv restart ping >/dev/null');
  if (macChanged) execFileSync('launchctl', ['kickstart', '-k', `gui/${process.getuid()}/com.aigateway.ping`]);
} catch (e) { log('code sync failed:', e.message.split('\n')[0]); }
