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
// One ssh config, rewritten each run: direct over Tailscale if that works, else through the tablet's
// Cloudflare tunnel (its address is posted to a private ntfy topic). tablet-forward.sh uses it too.
const CFG = path.join(DIR, '.tablet-ssh-config');
const TOPIC = (() => { try { return fs.readFileSync(path.join(os.homedir(), 'ai-gateway/phone/.tunnel-topic'), 'utf8').trim(); } catch { return ''; } })();
const CF = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared'].find(p => fs.existsSync(p));
const writeCfg = (host, viaTunnel) => fs.writeFileSync(CFG, ['Host pingtablet', `  HostName ${host}`, `  User ${TAB_USER}`, '  Port 8022', `  IdentityFile ${KEY}`,
  '  IdentitiesOnly yes', '  BatchMode yes', '  ConnectTimeout 15', '  StrictHostKeyChecking accept-new', `  UserKnownHostsFile ${path.join(DIR, '.tablet-known-hosts')}`,
  '  HostKeyAlias pingtablet', ...(viaTunnel ? [`  ProxyCommand ${CF} access ssh --hostname %h`] : []), ''].join('\n'), { mode: 0o600 });
const SSH = ['-q', '-F', CFG, 'pingtablet'];
const log = (...a) => console.log(new Date().toISOString(), 'sync', ...a);
const ssh = (cmd, input) => execFileSync('ssh', [...SSH, cmd], { input, encoding: 'utf8', timeout: 120_000 });
const tryLink = () => { try { execFileSync('ssh', [...SSH, 'true'], { timeout: 40_000, stdio: 'ignore' }); return true; } catch { return false; } };
async function connect() {
  writeCfg(TAB, false); if (tryLink()) return 'direct';
  if (!TOPIC || !CF) return null;
  try {
    const lines = (await (await fetch(`https://ntfy.sh/${TOPIC}/json?poll=1&since=12h`, { signal: AbortSignal.timeout(15_000) })).text()).trim().split('\n');
    const url = lines.map(l => { try { return JSON.parse(l).message; } catch { return null; } }).filter(m => /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(m || '')).pop();
    if (!url) return null;
    writeCfg(new URL(url).hostname, true); return tryLink() ? 'tunnel' : null;
  } catch { return null; }
}
const git = (...a) => execFileSync('git', ['-c', 'user.name=Ping', '-c', 'user.email=ping@localhost', ...a], { cwd: DIR, encoding: 'utf8', env: { ...process.env, GIT_SSH_COMMAND: `ssh -q -F ${CFG}` } }).trim();

const via = await connect();
if (!via) { log('tablet not reachable, will retry'); process.exit(0); }
if (via === 'tunnel') log('reached tablet through the Cloudflare tunnel');

// 1. state
try {
  const local = JSON.parse(fs.readFileSync(path.join(DIR, 'state.json'), 'utf8'));
  const remote = JSON.parse(ssh(`cat ${REMOTE_DIR}/state.json`) || '{}');
  const merged = JSON.stringify(merge(merge(local, remote), local), null, 1);
  if (merged !== JSON.stringify(local, null, 1)) { fs.writeFileSync(path.join(DIR, 'state.json'), merged); log('state updated on Mac'); }
  if (merged !== JSON.stringify(remote, null, 1)) { ssh(`umask 077; cat > ${REMOTE_DIR}/state.json.new && mv ${REMOTE_DIR}/state.json.new ${REMOTE_DIR}/state.json`, merged); log('state updated on tablet'); }
} catch (e) { log('state sync failed:', e.message.split('\n')[0]); }

// 0. one-time: install the Cloudflare tunnel services on the tablet (needs one direct connection)
try {
  if (!ssh('test -d $PREFIX/var/service/tunnel && echo yes || echo no').includes('yes')) {
    const P = path.join(os.homedir(), 'ai-gateway/phone');
    ssh('command -v cloudflared >/dev/null || (yes | pkg install -y cloudflared >/dev/null 2>&1)');
    ssh('mkdir -p ~/ai-gateway/phone; umask 077; cat > ~/ai-gateway/phone/.tunnel-topic', TOPIC + '\n');
    for (const [f, svc] of [['tunnel-run.sh', 'tunnel'], ['tunnel-repost.sh', 'tunnel-repost']])
      ssh(`mkdir -p $PREFIX/var/service/${svc}/log && cat > $PREFIX/var/service/${svc}/run && chmod +x $PREFIX/var/service/${svc}/run && ln -sf $PREFIX/share/termux-services/svlogger $PREFIX/var/service/${svc}/log/run 2>/dev/null; true`, fs.readFileSync(path.join(P, f), 'utf8'));
    ssh('export SVDIR=$PREFIX/var/service; sleep 6; sv up tunnel tunnel-repost >/dev/null 2>&1; true');
    log('installed the Cloudflare tunnel on the tablet');
  }
} catch (e) { log('tunnel install failed:', e.message.split('\n')[0]); }

// 1b. tablet settings (kept in its untracked ping.env) + one-time wipe of old logs that held session keys
try {
  const want = { PING_GATEWAY: 'http://127.0.0.1:3425/v1/chat/completions', PING_MODEL: 'group/chat', PING_FALLBACK_MODEL: 'qwen3.8-27b', PING_STANDBY_DELAY: '15000' };
  const env = ssh(`cat ${REMOTE_DIR}/ping.env`);
  let next = env;
  for (const [k, v] of Object.entries(want)) next = new RegExp(`^${k}=`, 'm').test(next) ? next.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`) : next.trimEnd() + `\n${k}=${v}\n`;
  if (next !== env) { ssh(`umask 077; cat > ${REMOTE_DIR}/ping.env`, next); ssh('export SVDIR=$PREFIX/var/service; sv restart ping >/dev/null'); log('tablet settings updated'); }
  ssh(`test -f ${REMOTE_DIR}/.logs-wiped || { : > ~/ai-gateway/logs/ping.log; touch ${REMOTE_DIR}/.logs-wiped; }`);
} catch (e) { log('tablet settings failed:', e.message.split('\n')[0]); }

// 2. code
try {
  try { git('remote', 'set-url', 'tablet', `ssh://pingtablet${REMOTE_DIR}`); } catch { git('remote', 'add', 'tablet', `ssh://pingtablet${REMOTE_DIR}`); }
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
