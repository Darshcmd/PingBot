#!/usr/bin/env node
// Orchestra device helper: lets your own Orchestra run things on this device. Mac, Windows, Linux, Android (Termux). Needs Node 20+.
//   node orchestra-device.mjs --pair CODE     connect this device (code from Orchestra > Screens > Add a device)
//   node orchestra-device.mjs --full on|off   full control: commands outside the sandbox, plus screen, mouse and keyboard.
//                                             Can only be switched here, on the device itself, never from the cloud.
//   node orchestra-device.mjs --autostart     start by itself when you log in
//   node orchestra-device.mjs --forget        remove this device's key and autostart
//   node orchestra-device.mjs                 run
import { spawn, execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir(), CFG = path.join(HOME, '.orchestra-device.json'), ME = fileURLToPath(import.meta.url);
const OS = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : process.platform === 'android' || /com\.termux/.test(process.env.PREFIX || '') ? 'android' : 'linux';
const log = (...a) => console.log(new Date().toISOString(), ...a), sleep = ms => new Promise(r => setTimeout(r, ms));
const readCfg = () => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return {}; } };
const writeCfg = c => { fs.writeFileSync(CFG, JSON.stringify(c, null, 1), { mode: 0o600 }); try { fs.chmodSync(CFG, 0o600); } catch {} };
let cfg = readCfg();
const BASE = process.env.ORCHESTRA_URL || cfg.base || 'https://pingbot.pages.dev';
const has = c => { try { execFileSync(OS === 'windows' ? 'where' : 'which', [c], { stdio: 'ignore' }); return true; } catch { return false; } };

// Same two lists as the cloud, checked again here. WIPE never runs; SANDBOX_BLOCK applies while full control is off.
const WIPE = /\bmkfs|\bdd\b[^|;]*\bof=\/dev\/|>\s*\/dev\/(disk|rdisk|sd|nvme)|diskutil\s+(erase|partition|apfs\s+delete)|\brm\s+(-\w+\s+)*-\w*[rf]\w*\s+(-\w+\s+)*["']?(\/|~|\$HOME|\/Users|\/home)\/?\*?["']?(\s|$|[;&|])|:\(\)\s*\{|(?<![-\w])format(\.com)?\s+[a-z]:|\b(rd|rmdir|del)\s+(\/\w\s+)*[a-z]:\\\s*(\/|$)|Remove-Item\s[^|;]*\s["']?([a-z]:\\|~|\$HOME|\$env:USERPROFILE)\\?\*?["']?(\s|$)|Format-Volume|Clear-Disk|csrutil|cipher\s+\/w/i;
const SANDBOX_BLOCK = /(^|[;&|(\s`])(sudo|su|doas|shutdown|reboot|halt|diskutil|mkfs\w*|dd|launchctl|csrutil|nvram|passwd|security|fdesetup|systemsetup|spctl|tmutil)(\s|$)|\b(curl|wget)\b[^|]*\|\s*(ba|z|k)?sh\b|\bchmod\s+-R\s+777\s+\//i;

// ── Sandbox (full control off) ──
// Writes only inside ~/Orchestra-Workspace and temp folders, no network, personal folders and keys unreadable, clean environment, 60 s.
const WS = path.join(HOME, 'Orchestra-Workspace');
const SECRET = ['ai-gateway', '.orchestra-device.json', '.ssh', '.gnupg', '.aws', '.azure', '.config', '.codex', '.claude', '.cline', '.docker', '.kube', '.netrc', '.npmrc', '.git-credentials', '.zsh_history', '.bash_history',
  'Library/Keychains', 'Library/Cookies', 'Library/Application Support', 'Library/Containers', 'Library/Group Containers', 'Library/Mail', 'Library/Messages', 'Library/Safari', 'Library/Accounts',
  'Library/LaunchAgents', 'Library/Mobile Documents', 'Desktop', 'Documents', 'Downloads', 'Pictures'];
const q = s => '"' + s.replace(/["\\]/g, '\\$&') + '"';
const PROFILE = `(version 1)
(allow default)
(deny network*)
(allow network* (local unix-socket))
(deny file-write*)
(allow file-write* (subpath ${q(WS)}) (subpath "/private/tmp") (subpath "/private/var/folders") (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))
(deny file-read* ${SECRET.map(d => `(subpath ${q(path.join(HOME, d))})`).join(' ')} (subpath "/Library/Keychains"))
(deny process-exec (literal "/usr/bin/sudo") (literal "/usr/bin/su") (literal "/usr/bin/login") (literal "/usr/bin/osascript") (literal "/usr/bin/open") (literal "/bin/launchctl") (literal "/usr/bin/security"))
`;
const CLEAN = { HOME: WS, PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'dumb', TMPDIR: os.tmpdir() };
let bw; const bwrapOk = () => { if (bw === undefined) try { execFileSync('bwrap', ['--ro-bind', '/', '/', '--unshare-all', 'true'], { stdio: 'ignore', timeout: 5000 }); bw = true; } catch { bw = false; } return bw; };
function sandboxed(command) {
  if (OS === 'mac') return ['/usr/bin/sandbox-exec', ['-p', PROFILE, '/bin/zsh', '-fc', `ulimit -f 204800 -t 60; ${command}`]];
  if (OS === 'linux' && bwrapOk()) return ['bwrap', ['--ro-bind', '/', '/', '--tmpfs', '/home', '--tmpfs', '/root', '--tmpfs', '/run', '--tmpfs', '/tmp', '--bind', WS, WS, '--dev', '/dev', '--proc', '/proc', '--unshare-all', '--die-with-parent', '--new-session', '--chdir', WS, '/bin/sh', '-c', command]];
  return null;
}
function run(command) {
  const full = !!cfg.full;
  return new Promise(resolve => {
    if (WIPE.test(command) || (!full && SANDBOX_BLOCK.test(command))) return resolve({ code: 126, output: 'Blocked on this device for safety.' });
    let cmd, args, opt, limit;
    if (full) {
      limit = 300000; opt = { cwd: HOME, env: process.env };
      [cmd, args] = OS === 'windows' ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', command]] : [OS === 'mac' ? '/bin/zsh' : process.env.SHELL || 'sh', ['-c', command]];
    } else {
      fs.mkdirSync(WS, { recursive: true });
      const s = sandboxed(command); limit = 60000; opt = { cwd: WS, env: CLEAN };
      if (!s) return resolve({ code: 126, output: `This device has no working sandbox${OS === 'linux' ? ' (it needs bubblewrap, which Ubuntu 24.04 and newer block by default)' : ''}, so nothing runs until full control is switched on here: node orchestra-device.mjs --full on` });
      [cmd, args] = s;
    }
    let out = '';
    const p = spawn(cmd, args, { ...opt, stdio: ['ignore', 'pipe', 'pipe'], detached: OS !== 'windows', windowsHide: true });
    const add = d => { if (out.length < 20000) out += d.toString(); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const t = setTimeout(() => { try { OS === 'windows' ? execFile('taskkill', ['/T', '/F', '/PID', String(p.pid)]) : process.kill(-p.pid, 'SIGKILL'); } catch {} out += `\n(stopped after ${limit / 1000} s)`; }, limit);
    p.on('close', code => { clearTimeout(t); resolve({ code: code ?? -1, output: out.slice(0, 20000) }); });
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, output: String(e.message) }); });
  });
}

// ── Screen, mouse, keyboard (full control only) ──
const sh = (cmd, args, o = {}) => new Promise((ok, no) => execFile(cmd, args, { timeout: 20000, maxBuffer: 30e6, windowsHide: true, ...o }, (e, so, se) => e ? no(new Error(String(se || e.message).trim().slice(0, 300))) : ok(so)));
const ps = (script, env = {}) => sh('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, ...env } });
const tmp = ext => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'orc-')), 'shot.' + ext);
const asUrl = (f, t) => { const b = fs.readFileSync(f); fs.rmSync(path.dirname(f), { recursive: true, force: true }); return `data:image/${t};base64,${b.toString('base64')}`; };
const WIN = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; Add-Type 'using System;using System.Runtime.InteropServices;public class U{[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,int d,int e);}'; [void][U]::SetProcessDPIAware(); $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds;`;
const JXA = `ObjC.import('Cocoa');ObjC.import('CoreGraphics');function run(a){const f=$.NSScreen.screens.objectAtIndex(0).frame.size,x=a[1]/1000*f.width,y=a[2]/1000*f.height,p=$.CGPointMake(x,y);const ev=(t,b,n)=>{const e=$.CGEventCreateMouseEvent($(),t,p,b);if(n)$.CGEventSetIntegerValueField(e,1,n);$.CGEventPost(0,e)};
if(a[0]==='click'){const r=a[3]==='right';ev(5,0);delay(.05);for(let n=1;n<=(a[4]==='2'?2:1);n++){ev(r?3:1,r?1:0,n);delay(.04);ev(r?4:2,r?1:0,n);delay(.05)}}
else if(a[0]==='scroll'){$.CGEventPost(0,$.CGEventCreateScrollWheelEvent($(),1,1,-5*Number(a[3])))}}`;
const MAC_KEYS = { Enter: 36, Return: 36, Tab: 48, Escape: 53, Backspace: 51, Delete: 117, Space: 49, ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126, Home: 115, End: 119, PageUp: 116, PageDown: 121 };
const WIN_KEYS = { Enter: '{ENTER}', Return: '{ENTER}', Tab: '{TAB}', Escape: '{ESC}', Backspace: '{BACKSPACE}', Delete: '{DELETE}', Space: ' ', ArrowLeft: '{LEFT}', ArrowRight: '{RIGHT}', ArrowDown: '{DOWN}', ArrowUp: '{UP}', Home: '{HOME}', End: '{END}', PageUp: '{PGUP}', PageDown: '{PGDN}' };
const X_KEYS = { Enter: 'Return', Escape: 'Escape', Backspace: 'BackSpace', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowDown: 'Down', ArrowUp: 'Up', PageUp: 'Page_Up', PageDown: 'Page_Down', Space: 'space' };
const AND_KEYS = { Enter: 66, Return: 66, Tab: 61, Escape: 4, Back: 4, Home: 3, Backspace: 67, Delete: 112, Space: 62, ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Recents: 187, PageUp: 92, PageDown: 93 };
const num = (v, d = 500) => Math.max(0, Math.min(1000, Number.isFinite(Number(v)) ? Number(v) : d));
let xsize = null;
const D = {
  mac: {
    ok: () => true,
    async shot() { const f = tmp('jpg'); await sh('/usr/sbin/screencapture', ['-x', '-m', '-t', 'jpg', f]); await sh('/usr/bin/sips', ['-Z', '1400', '-s', 'formatOptions', '60', f]); return asUrl(f, 'jpeg'); },
    click: a => sh('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA, 'click', String(num(a.x)), String(num(a.y)), a.button === 'right' ? 'right' : 'left', a.double ? '2' : '1']),
    scroll: a => sh('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA, 'scroll', '500', '500', String(Number(a.dy) || 3)]),
    type: a => sh('/usr/bin/osascript', ['-e', 'on run a', '-e', 'tell application "System Events" to keystroke (item 1 of a)', '-e', 'end run', a.text]),
    key(a) { const m = (a.mods || []).map(x => ({ cmd: 'command down', ctrl: 'control down', alt: 'option down', shift: 'shift down' })[x]).filter(Boolean), k = MAC_KEYS[a.key], u = m.length ? ` using {${m.join(', ')}}` : '';
      if (k === undefined && !/^[\w ,.\/;'\[\]=-]$/.test(a.key)) throw new Error('unknown key'); return sh('/usr/bin/osascript', ['-e', `tell application "System Events" to ${k !== undefined ? `key code ${k}` : `keystroke "${a.key.toLowerCase()}"`}${u}`]); },
    open: a => sh('/usr/bin/open', /^https?:\/\//i.test(a.target) ? [a.target] : ['-a', a.target]),
  },
  windows: {
    ok: () => true,
    async shot() { const f = tmp('jpg'); await ps(`${WIN} $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $w=[Math]::Min(1400,$b.Width); $o=New-Object Drawing.Bitmap $i,$w,([int]($b.Height*$w/$b.Width)); $o.Save($env:ORC_F,[Drawing.Imaging.ImageFormat]::Jpeg)`, { ORC_F: f }); return asUrl(f, 'jpeg'); },
    click: a => ps(`${WIN} [void][U]::SetCursorPos([int]($b.Width*${num(a.x)}/1000),[int]($b.Height*${num(a.y)}/1000)); Start-Sleep -m 60; ${`[U]::mouse_event(${a.button === 'right' ? 8 : 2},0,0,0,0); [U]::mouse_event(${a.button === 'right' ? 16 : 4},0,0,0,0); Start-Sleep -m 60; `.repeat(a.double ? 2 : 1)}`),
    scroll: a => ps(`${WIN} [U]::mouse_event(2048,0,0,${-120 * Math.round(Number(a.dy) || 3)},0)`),
    type: a => ps(`${WIN} [System.Windows.Forms.SendKeys]::SendWait($env:ORC_T)`, { ORC_T: a.text.replace(/[+^%~(){}\[\]]/g, '{$&}').replace(/\r?\n/g, '{ENTER}') }),
    key(a) { const k = WIN_KEYS[a.key] || (/^[a-z0-9]$/i.test(a.key) ? a.key.toLowerCase() : /^F([1-9]|1[0-2])$/.test(a.key) ? `{${a.key}}` : null); if (!k) throw new Error('unknown key');
      return ps(`${WIN} [System.Windows.Forms.SendKeys]::SendWait($env:ORC_T)`, { ORC_T: (a.mods || []).map(m => ({ ctrl: '^', cmd: '^', alt: '%', shift: '+' })[m] || '').join('') + k }); },
    open: a => ps('Start-Process $env:ORC_T', { ORC_T: a.target }),
  },
  linux: {   // X11. On Wayland most desktops block this by design.
    ok: () => !!process.env.DISPLAY && has('xdotool') && (has('scrot') || has('import')),
    async size() { return xsize ||= String(await sh('xdotool', ['getdisplaygeometry'])).trim().split(/\s+/).map(Number); },
    async shot() { const f = tmp('jpg'); await (has('scrot') ? sh('scrot', ['-o', '-q', '55', f]) : sh('import', ['-window', 'root', '-quality', '55', f])); return asUrl(f, 'jpeg'); },
    async click(a) { const [w, h] = await this.size(); await sh('xdotool', ['mousemove', String(Math.round(w * num(a.x) / 1000)), String(Math.round(h * num(a.y) / 1000)), 'click', ...(a.double ? ['--repeat', '2', '--delay', '80'] : []), a.button === 'right' ? '3' : '1']); },
    scroll: a => sh('xdotool', ['click', '--repeat', String(Math.min(10, Math.abs(Math.round(Number(a.dy) || 3)))), Number(a.dy) < 0 ? '4' : '5']),
    type: a => sh('xdotool', ['type', '--delay', '15', '--', a.text]),
    key(a) { const k = X_KEYS[a.key] || a.key; if (!/^[A-Za-z0-9_]{1,12}$/.test(k)) throw new Error('unknown key'); return sh('xdotool', ['key', [...(a.mods || []).map(m => ({ cmd: 'super', ctrl: 'ctrl', alt: 'alt', shift: 'shift' })[m]).filter(Boolean), k].join('+')]); },
    open: a => { const p = /^https?:\/\//i.test(a.target) ? spawn('xdg-open', [a.target], { detached: true, stdio: 'ignore' }) : spawn(a.target, [], { detached: true, stdio: 'ignore' }); return new Promise((ok, no) => { p.on('error', no); setTimeout(() => { p.unref(); ok(); }, 600); }); },
  },
  android: {   // through adb on the phone itself (Wireless debugging), which needs no root
    ok: () => { try { return has('adb') && /\tdevice\b/.test(execFileSync('adb', ['devices'], { encoding: 'utf8', timeout: 8000 })); } catch { return false; } },
    async size() { const m = String(await sh('adb', ['shell', 'wm', 'size'])).match(/(\d+)x(\d+)\s*$/); let [w, h] = [Number(m[1]), Number(m[2])]; const r = String(await sh('adb', ['shell', 'dumpsys input | grep -m1 -oE "orientation=[0-3]"']).catch(() => '')); return /[13]/.test(r) ? [h, w] : [w, h]; },
    async shot() { const b = await sh('adb', ['exec-out', 'screencap', '-p'], { encoding: 'buffer' }); return `data:image/png;base64,${b.toString('base64')}`; },
    async click(a) { const [w, h] = await this.size(), x = String(Math.round(w * num(a.x) / 1000)), y = String(Math.round(h * num(a.y) / 1000)); await sh('adb', a.button === 'right' ? ['shell', 'input', 'swipe', x, y, x, y, '700'] : ['shell', 'input', 'tap', x, y]); if (a.double) await sh('adb', ['shell', 'input', 'tap', x, y]); },
    async scroll(a) { const [w, h] = await this.size(), d = Math.max(-5, Math.min(5, Number(a.dy) || 3)) * h * .07, x = String(w >> 1); await sh('adb', ['shell', 'input', 'swipe', x, String(Math.round(h / 2 + d)), x, String(Math.round(h / 2 - d)), '350']); },
    type: a => sh('adb', ['shell', 'input', 'text', "'" + a.text.replace(/'/g, `'\\''`).replace(/ /g, '%s') + "'"]),
    key(a) { const k = AND_KEYS[a.key]; if (!k) throw new Error('unknown key'); return sh('adb', ['shell', 'input', 'keyevent', String(k)]); },
    open(a) { if (/^https?:\/\/[^\s'"`$\\]+$/i.test(a.target)) return sh('adb', ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${a.target}'`]); if (!/^[\w.]+$/.test(a.target)) throw new Error('use the app package name or a web address'); return sh('adb', ['shell', 'monkey', '-p', a.target, '-c', 'android.intent.category.LAUNCHER', '1']); },
  },
}[OS];

// ── Gate: what the assistant may do on the screen without your yes. Checked here, on the device, so it holds whatever the AI was talked into. ──
const RISKY = /\b(buy|purchase|pay|order|checkout|check out|place|book|reserve|donate|subscribe|unsubscribe|send|post|publish|tweet|reply|comment|share|submit|delete|remove|discard|erase|empty|trash|bin|format|reset|restore|replace|overwrite|transfer|withdraw|sign ?up|register|create account|agree|accept|allow|grant|authori[sz]e|confirm|apply|save|install|uninstall|update|run|open anyway|unlock|turn (on|off)|enable|disable|shut ?down|restart|quit|log ?out|sign ?out|follow|invite|call|deactivate|continue|ok|yes)\b/i;
const APPS = /^(calculator|calendar|clock|contacts|notes|reminders|maps|weather|music|photos|preview|safari|google chrome|chrome|firefox|microsoft edge|msedge|arc|brave browser|textedit|notepad|spotify|news|stocks|books|podcasts|gedit|calc|mspaint)$/i;
const SHELLS = /terminal|iterm|warp|ghostty|kitty|alacritty|hyper|console|konsole|xterm|powershell|pwsh|\bcmd\b|command prompt|termux|tmux|script editor|automator|spotlight|raycast|alfred|\brun\b|code|cursor|xcode/i;
const NAV = new Set(['Tab', 'Escape', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Back', 'Recents']);
const FIELD = /TextField|TextArea|ComboBox|SearchField/;
const PEEK = `ObjC.import('ApplicationServices');ObjC.import('Cocoa');function run(a){const g=(e,k)=>{try{const v=Ref();return $.AXUIElementCopyAttributeValue(e,$(k),v)?null:v[0]}catch(_){return null}};
const str=(e,k)=>{try{const v=g(e,k);return v?String(ObjC.unwrap(ObjC.castRefToObject(v))||''):''}catch(_){return ''}};
const o={app:'',focus:'',sub:'',role:'',label:''};try{o.app=String(ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.localizedName)||'')}catch(_){}
const s=$.AXUIElementCreateSystemWide(),f=g(s,'AXFocusedUIElement');if(f){o.focus=str(f,'AXRole');o.sub=str(f,'AXSubrole')}
if(a.length>1){const z=$.NSScreen.screens.objectAtIndex(0).frame.size,r=Ref();if(!$.AXUIElementCopyElementAtPosition(s,a[0]/1000*z.width,a[1]/1000*z.height,r)){let e=r[0];for(let i=0;e&&i<5;i++){const R=str(e,'AXRole'),L=str(e,'AXTitle')||str(e,'AXDescription')||str(e,'AXHelp')||(/StaticText/.test(R)?str(e,'AXValue'):'');if(!o.role)o.role=R;if(L&&!o.label&&!/WebArea|Window|ScrollArea|Application/.test(R))o.label=L.slice(0,90);if(/Button|MenuItem|Link|CheckBox|PopUp|Tab$/.test(R)){o.role=R;break}if(/Window|Application|WebArea/.test(R))break;e=g(e,'AXParent')}}}
return JSON.stringify(o)}`;
async function peek(a) {
  try {
    if (OS === 'mac') return JSON.parse(await sh('/usr/bin/osascript', ['-l', 'JavaScript', '-e', PEEK, ...(a.type === 'click' ? [String(num(a.x)), String(num(a.y))] : [])]));
    if (OS === 'windows') return { app: String(await ps(`Add-Type 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);}'; $p=0; [void][W]::GetWindowThreadProcessId([W]::GetForegroundWindow(),[ref]$p); (Get-Process -Id $p).ProcessName`)).trim() };
    if (OS === 'linux') return { app: String(await sh('xdotool', ['getactivewindow', 'getwindowname'])).trim() };
  } catch {}
  return { app: '' };
}
let typed = '', blindUntil = 0;
const asks = new Map();
/** '' = go ahead, { no } = never, { ask, blind } = needs the owner's yes. `see` is what peek() found. */
export function gate(a, see, { before = '', blindOk = false } = {}) {
  const app = see.app || 'the app in front', shell = SHELLS.test(see.app || ''), mods = (a.mods || []).map(m => String(m).toLowerCase()).filter(m => ['cmd', 'ctrl', 'alt', 'shift'].includes(m));
  const blind = what => blindOk ? '' : { ask: `${what} freely for 10 minutes (on this screen I can't read what the buttons and fields are)`, blind: true };
  if (a.type === 'scroll') return '';
  if (a.type === 'open') {
    const t = a.target.trim();
    if (/^https?:\/\//i.test(t)) return t.length > 400 ? { no: 'that address is too long' } : '';
    if (/[\/\\~:;|&$`"'<>]|^[-.]|\.(app|exe|bat|cmd|ps1|vbs|js|sh|command|scpt|workflow|msi|lnk|pkg|dmg|jar|py)$/i.test(t)) return { no: 'only an app name or a web address can be opened' };
    return APPS.test(t) ? '' : { ask: `open the app "${t.slice(0, 60)}"` };
  }
  if (a.type === 'click') {
    const label = (see.label || '').trim(), button = /Button|MenuItem|Link|CheckBox|PopUp|Tab$/.test(see.role || '');
    if (RISKY.test(label)) return { ask: `click "${label}" in ${app}` };
    if (button && !/[\p{L}\p{N}]/u.test(label)) return { ask: `click a button with no name in ${app}` };
    if (button || FIELD.test(see.role || '') || /MenuBarItem|StaticText|Row|Cell/.test(see.role || '') && label) return '';
    return blind('click');
  }
  const one = a.type === 'key' && a.key.length === 1 && !mods.some(m => m !== 'shift');
  if (a.type === 'type' || one) {
    const text = a.type === 'type' ? a.text : a.key, line = before + text, show = `"${text.slice(0, 160)}${text.length > 160 ? '…' : ''}"`;
    if (WIPE.test(line) || WIPE.test(line.replace(/\s+/g, ' '))) return { no: 'that command would wipe data, so it never runs here' };
    if (/Secure/.test(see.sub || '')) return { no: 'this is a password field: ask the owner to fill it in' };
    if (/[\x00-\x1f\x7f]/.test(text)) return { ask: `type several lines into ${app}: ${show}` };
    if (shell) return { ask: `type ${show} into ${app}` };
    return FIELD.test(see.focus || '') ? '' : blind('click and type');
  }
  if (WIPE.test(before)) return { no: 'that command would wipe data, so it never runs here' };
  const combo = [...mods, a.key].join('+');
  if (!mods.length && NAV.has(a.key)) return '';
  if (a.key === 'Tab' && combo === 'shift+Tab') return '';
  if (mods.length === 1 && /^(cmd|ctrl)$/.test(mods[0]) && /^[acflz]$/i.test(a.key) && !(shell && mods[0] === 'ctrl' && !/^c$/i.test(a.key))) return '';
  return { ask: `press ${combo} in ${app}${before ? ` after typing "${before.slice(-160)}"` : ''}` };
}
async function guarded(a) {
  const { ok, by, ...rest } = a, sig = JSON.stringify(rest), see = by === 'owner' ? {} : await peek(a);
  if (by === 'owner') { if (a.type === 'type' && WIPE.test(a.text)) return { code: 126, output: 'Blocked on this device for safety.' }; return null; }
  const g = gate(a, see, { before: typed, blindOk: Date.now() < blindUntil });
  if (g?.no) { if (a.type !== 'open') typed = ''; return { code: 126, output: 'Blocked on this device: ' + g.no }; }
  if (!g) return null;
  const was = ok && asks.get(ok); if (ok) asks.delete(ok);           // a yes works once, for this exact step on this exact screen
  if (was) {
    if (was.until > Date.now() && was.sig === sig && was.ask === g.ask) { if (g.blind) blindUntil = Date.now() + 600000; return null; }
    return { code: 1, output: 'the screen changed since that was approved, look again' };
  }
  const token = randomBytes(9).toString('hex'); asks.clear(); asks.set(token, { sig, ask: g.ask, until: Date.now() + 600000 });
  return { code: 77, output: g.ask, ask: token };
}
function remember(a) {     // what is on the current line, so Enter can show it and a wipe command typed in pieces is still seen
  if (a.type === 'type') typed = /[\r\n]/.test(a.text) ? a.text.split(/[\r\n]/).pop() : (typed + a.text).slice(-2000);
  else if (a.type === 'key') { if (a.key === 'Backspace') typed = typed.slice(0, -1); else if (['Enter', 'Return', 'Escape'].includes(a.key)) typed = ''; else if (a.key.length === 1 && !(a.mods || []).length) typed += a.key; }
}
async function gui(job) {
  if (!cfg.full) return { code: 126, output: 'Screen control is off. Switch it on here, on the device: node orchestra-device.mjs --full on' };
  try {
    if (job.type === 'shot') return { code: 0, output: '', image: await D.shot() };
    const a = { ...job.action, text: String(job.action?.text ?? '').slice(0, 4000), key: String(job.action?.key ?? ''), target: String(job.action?.target ?? '').slice(0, 500) };
    if (!['click', 'type', 'key', 'scroll', 'open'].includes(a.type)) return { code: 1, output: 'unknown action' };
    if (a.type === 'open' && (!a.target || /^-/.test(a.target))) return { code: 1, output: 'open what?' };
    a.mods = Array.isArray(a.mods) ? a.mods.map(m => String(m).toLowerCase()) : [];
    const stop = await guarded(a); if (stop) return stop;
    await D[a.type](a); remember(a); return { code: 0, output: '' };
  } catch (e) { return { code: 1, output: e.message }; }
}

// ── Autostart ──
function autostart(on) {
  const node = process.execPath;
  if (OS === 'mac') {
    const f = path.join(HOME, 'Library/LaunchAgents/com.orchestra.device.plist'), d = `gui/${process.getuid()}`, x = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    try { execFileSync('launchctl', ['bootout', `${d}/com.orchestra.device`], { stdio: 'ignore' }); } catch {}
    if (!on) return fs.rmSync(f, { force: true });
    fs.writeFileSync(f, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>com.orchestra.device</string><key>ProgramArguments</key><array><string>${x(node)}</string><string>${x(ME)}</string></array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/></dict></plist>\n`);
    execFileSync('launchctl', ['bootstrap', d, f]);
  } else if (OS === 'windows') {
    const f = path.join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Startup/orchestra-device.vbs');
    if (!on) return fs.rmSync(f, { force: true });
    fs.writeFileSync(f, `CreateObject("WScript.Shell").Run """${node}"" ""${ME}""", 0, False\r\n`); spawn('wscript', [f], { detached: true, stdio: 'ignore' }).unref();
  } else if (OS === 'android') {
    const f = path.join(HOME, '.termux/boot/orchestra-device.sh');
    if (!on) return fs.rmSync(f, { force: true });
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `#!/data/data/com.termux/files/usr/bin/sh\ntermux-wake-lock\nexec node "${ME}"\n`, { mode: 0o700 });
    console.log('Install the Termux:Boot app and open it once, so this starts with the phone.');
  } else {
    const f = path.join(HOME, '.config/systemd/user/orchestra-device.service');
    if (!on) { try { execFileSync('systemctl', ['--user', 'disable', '--now', 'orchestra-device'], { stdio: 'ignore' }); } catch {} return fs.rmSync(f, { force: true }); }
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `[Unit]\nDescription=Orchestra device helper\n[Service]\nExecStart="${node}" "${ME}"\nRestart=always\nRestartSec=5\n[Install]\nWantedBy=default.target\n`);
    execFileSync('systemctl', ['--user', 'daemon-reload']); execFileSync('systemctl', ['--user', 'enable', '--now', 'orchestra-device']);
  }
}

// ── Command line ──
const [flag, val] = process.argv.slice(2);
if (flag === '--pair') {
  const name = (OS === 'mac' && (() => { try { return execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8' }).trim(); } catch {} })()) || os.hostname() || OS;
  const r = await fetch(`${BASE}/agent/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: val, name, os: OS }) });
  if (!r.ok) { console.error('That code is wrong or has expired. Make a new one in Orchestra > Screens > Add a device.'); process.exit(1); }
  cfg = { base: BASE, ...(await r.json()), full: false }; writeCfg(cfg);
  console.log(`Connected as "${name}". Full control is OFF.\nStart it now and at every login:  node "${ME}" --autostart\nAllow full control:               node "${ME}" --full on`); process.exit(0);
} else if (flag === '--full') {
  if (!['on', 'off'].includes(val)) { console.error('Use --full on or --full off'); process.exit(1); }
  writeCfg({ ...readCfg(), full: val === 'on' });
  console.log(val === 'on' ? 'Full control is ON for this device: commands run as you, outside the sandbox, and Orchestra can see and use the screen.' : 'Full control is OFF. Back to the sandbox, no screen access.');
  if (val === 'on' && OS === 'mac') console.log('macOS asks once for two permissions in System Settings > Privacy & Security: Screen Recording and Accessibility, both for "node".');
  if (val === 'on' && OS === 'linux' && !D.ok()) console.log('For the screen, install xdotool and scrot (X11 desktops).');
  if (val === 'on' && OS === 'android' && !D.ok()) console.log('For the screen: pkg install android-tools, turn on Wireless debugging, then adb pair and adb connect to this phone (localhost).');
  process.exit(0);
} else if (flag === '--autostart') { autostart(true); console.log('Running now, and at every login.'); process.exit(0); }
else if (flag === '--forget') { autostart(false); fs.rmSync(CFG, { force: true }); console.log('This device is forgotten. Remove it in Orchestra too.'); process.exit(0); }
else if (flag === '--selftest') { for (const c of process.argv.slice(3)) { const r = await run(c); console.log(`[${r.code}] ${c}\n   ${r.output.trim().split('\n')[0]?.slice(0, 110) || '(no output)'}`); } process.exit(0); }
else if (flag && flag !== '--key-file') { console.log(fs.readFileSync(ME, 'utf8').split('\n').slice(1, 9).map(l => l.slice(3)).join('\n')); process.exit(0); }

const KEY = flag === '--key-file' ? fs.readFileSync(val, 'utf8').trim() : cfg.key;
if (!KEY) { console.error('Not connected yet. Use --pair CODE first.'); process.exit(1); }
log('Orchestra device helper started:', OS, cfg.full ? 'FULL control' : 'sandbox only');
let guiOk = false, guiAt = 0;
for (;;) {
  try {
    cfg = { ...readCfg() };                       // --full on|off takes effect without a restart
    if (cfg.full && Date.now() - guiAt > 60000) { guiOk = D.ok(); guiAt = Date.now(); }
    const H = { Authorization: `Bearer ${KEY}`, 'X-Device-Full': cfg.full ? '1' : '0', 'X-Device-Gui': cfg.full && guiOk ? '1' : '0', 'X-Device-Gate': '1' };
    const r = await fetch(`${BASE}/agent/next`, { headers: H, signal: AbortSignal.timeout(40000) });
    if (r.status === 204) continue;
    if (r.status === 401) { log('this device was removed in Orchestra'); await sleep(60000); continue; }
    if (!r.ok) { log('cloud said', r.status); await sleep(10000); continue; }
    const job = await r.json();
    cfg = { ...readCfg() };
    (async () => {
      log(job.type || 'exec', job.type === 'input' ? job.action?.type : job.type === 'shot' ? '' : JSON.stringify(job.command));
      const res = !job.type || job.type === 'exec' ? await run(String(job.command)) : await gui(job);
      await fetch(`${BASE}/agent/result`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: job.id, ...res }), signal: AbortSignal.timeout(30000) });
      if (res.code !== 0) log('exit', res.code);
    })().catch(e => log('could not send the result:', e.message));
  } catch (e) { log('offline:', e.message); await sleep(5000); }
}
