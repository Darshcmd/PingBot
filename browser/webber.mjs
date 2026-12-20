// Ping's own browser: one shared headless Chromium, driven by the assistant and by the owner (live view in Orchestra).
// Runs as its own locked user. The firewall (webber/install.sh) keeps it off this server's own services and private addresses.
// Never logs what is typed or which pages are open.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';

const PORT = Number(process.env.WEBBER_PORT || 3440), HOME = process.env.HOME;
const TOKEN = fs.readFileSync(process.env.WEBBER_TOKEN_FILE, 'utf8').trim();
const CHROME = process.env.WEBBER_CHROME || '/opt/webber/chrome/chrome-headless-shell';
const W = 1100, H = 720, IDLE = 10 * 60_000, MAX_TABS = 4;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

let chrome = null, starting = null, seq = 0, lastUse = Date.now(), lastUser = 0;
const calls = new Map(), tabs = new Map();   // sessionId -> { targetId, url, title, world }
let active = null, casting = null;
const viewers = new Set();

function cdp(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    if (!chrome) return reject(new Error('browser is not running'));
    const id = ++seq, t = setTimeout(() => { calls.delete(id); reject(new Error('the page did not answer')); }, 20000);
    calls.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}
const state = () => ({ running: !!chrome, active, tabs: [...tabs].map(([id, t]) => ({ id, url: t.url, title: t.title })) });
const tell = ev => { const s = `data: ${JSON.stringify(ev)}\n\n`; for (const v of viewers) if (v.writableLength < 600_000) v.write(s); };
const tellState = () => tell({ type: 'state', ...state() });

function onEvent(m) {
  const { method, params: p, sessionId: s } = m;
  if (method === 'Target.attachedToTarget') {
    const i = p.targetInfo; if (i.type !== 'page') return;
    if (tabs.size >= MAX_TABS) { cdp('Target.closeTarget', { targetId: i.targetId }).catch(() => {}); return; }
    tabs.set(p.sessionId, { targetId: i.targetId, url: i.url, title: i.title });
    (async () => {
      await cdp('Page.enable', {}, p.sessionId);
      await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, p.sessionId);
      await cdp('Runtime.runIfWaitingForDebugger', {}, p.sessionId);
      await select(p.sessionId);
    })().catch(() => {});
  } else if (method === 'Target.detachedFromTarget') {
    tabs.delete(p.sessionId); if (casting === p.sessionId) casting = null;
    if (active === p.sessionId) { active = null; const n = [...tabs.keys()].pop(); if (n) select(n).catch(() => {}); }
    tellState();
  } else if (method === 'Target.targetInfoChanged') {
    const t = [...tabs.values()].find(x => x.targetId === p.targetInfo.targetId);
    if (t) { t.url = p.targetInfo.url; t.title = p.targetInfo.title; tellState(); }
  } else if (method === 'Page.frameNavigated' && !p.frame.parentId) { const t = tabs.get(s); if (t) { t.world = null; t.frame = p.frame.id; } }
  else if (method === 'Page.javascriptDialogOpening') cdp('Page.handleJavaScriptDialog', { accept: p.type === 'alert' || p.type === 'beforeunload' }, s).catch(() => {});
  else if (method === 'Page.screencastFrame') {
    tell({ type: 'frame', data: p.data });
    setTimeout(() => cdp('Page.screencastFrameAck', { sessionId: p.sessionId }, s).catch(() => {}), 350);   // at most about 3 pictures a second
  }
}
async function start() {
  if (chrome) return;
  if (starting) return starting;
  return starting = (async () => {
    const p = spawn(CHROME, ['--remote-debugging-pipe', `--user-data-dir=${HOME}/profile`, `--window-size=${W},${H}`, '--disable-gpu', '--disable-dev-shm-usage',
      '--renderer-process-limit=2', '--js-flags=--max-old-space-size=256', '--mute-audio', '--no-first-run', '--disable-extensions', '--disable-background-networking',
      '--deny-permission-prompts', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disk-cache-size=100000000', ...(process.env.WEBBER_ARGS || '').split(' ').filter(Boolean)], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    chrome = p;
    let buf = '';
    p.stdio[4].setEncoding('utf8');
    p.stdio[3].on('error', () => {});
    p.stdio[4].on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\0')) >= 0) {
        let m; try { m = JSON.parse(buf.slice(0, i)); } catch {} buf = buf.slice(i + 1); if (!m) continue;
        const c = m.id && calls.get(m.id);
        if (c) { calls.delete(m.id); m.error ? c.reject(new Error(m.error.message)) : c.resolve(m.result); } else if (m.method) onEvent(m);
      }
    });
    const gone = () => { if (chrome !== p) return; chrome = null; active = casting = null; tabs.clear(); for (const c of calls.values()) c.reject(new Error('browser closed')); calls.clear(); tellState(); log('browser stopped'); };
    p.on('exit', gone); p.on('error', gone);
    await cdp('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    await cdp('Target.setDiscoverTargets', { discover: true });
    await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    for (let i = 0; i < 20 && !active; i++) await sleep(100);
    if (!active) { await cdp('Target.createTarget', { url: 'about:blank' }); for (let i = 0; i < 50 && !active; i++) await sleep(100); }
    log('browser started');
  })().finally(() => { starting = null; });
}
async function cast() {
  if (casting && (casting !== active || !viewers.size)) { const c = casting; casting = null; await cdp('Page.stopScreencast', {}, c).catch(() => {}); }
  if (viewers.size && active && !casting) { casting = active; await cdp('Page.startScreencast', { format: 'jpeg', quality: 55, maxWidth: W, maxHeight: H }, active).catch(() => { casting = null; }); }
}
async function select(id) {
  if (!tabs.has(id)) throw new Error('that tab is closed');
  active = id; await cdp('Target.activateTarget', { targetId: tabs.get(id).targetId }).catch(() => {});
  await cast(); tellState();
}
// Page scripts run in an isolated world, so a page cannot tamper with what the assistant sees.
async function inPage(fn, ...args) {
  const s = active, t = tabs.get(s); if (!t) throw new Error('no tab open');
  const call = async () => {
    if (!t.world) {
      if (!t.frame) t.frame = (await cdp('Page.getFrameTree', {}, s)).frameTree.frame.id;
      t.world = (await cdp('Page.createIsolatedWorld', { frameId: t.frame, worldName: 'webber' }, s)).executionContextId;
    }
    const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, contextId: t.world, returnByValue: true, awaitPromise: true }, s);
    if (r.exceptionDetails) throw new Error('page script failed'); return r.result.value;
  };
  try { return await call(); } catch (e) { t.world = null; await sleep(400); return await call(); }
}
const SNAP = `function(max){
  const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>2&&r.height>2&&c.visibility!=='hidden'&&c.display!=='none'&&+c.opacity>0.05};
  const lab=e=>(e.getAttribute('aria-label')||(e.labels&&e.labels[0]&&e.labels[0].innerText)||e.placeholder||e.innerText||e.value&&e.type!=='password'&&e.value||e.title||e.alt||(e.querySelector&&e.querySelector('img')||{}).alt||e.name||'').replace(/\\s+/g,' ').trim().slice(0,90);
  const all=[...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=combobox],[role=textbox],[role=searchbox],[contenteditable=true]')].filter(vis);
  const near=e=>{const r=e.getBoundingClientRect();return r.bottom>-50&&r.top<innerHeight+50};
  const els=[...all.filter(near),...all.filter(e=>!near(e))].slice(0,max);globalThis.__els=els;
  const list=els.map((e,i)=>{const k=e.getAttribute('role')||e.tagName.toLowerCase();const v=/^(input|textarea|select)$/i.test(e.tagName)&&e.type!=='password'&&e.value?' = "'+String(e.value).slice(0,60)+'"':'';return '['+i+'] '+k+(e.type&&k==='input'?':'+e.type:'')+' "'+lab(e)+'"'+v+(e.checked?' (checked)':'')+(near(e)?'':' (off screen)')});
  const main=document.querySelector('main,article,[role=main]')||document.body;
  return {url:location.href,title:document.title,scroll:Math.round(scrollY)+'/'+Math.max(0,document.documentElement.scrollHeight-innerHeight),elements:list,text:(main?main.innerText:'').replace(/\\n\\s*\\n+/g,'\\n').slice(0,4500),captcha:!!document.querySelector('iframe[src*="recaptcha/api2/bframe"],iframe[src*="hcaptcha.com"],iframe[src*="challenges.cloudflare.com"],#challenge-form')}}`;
const LOCATE = `function(i){const e=(globalThis.__els||[])[i];if(!e||!e.isConnected)return null;e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect();
  const f=e.form||e.closest('form');const s=(e.name+' '+e.id+' '+(e.getAttribute('autocomplete')||'')+' '+(e.placeholder||'')+' '+(e.getAttribute('aria-label')||'')).toLowerCase();
  const clean=t=>String(t||'').replace(/\\s+/g,' ').trim();const role=e.getAttribute('role')||'';const tag=e.tagName;const typ=(e.type||'').toLowerCase();
  const byIds=(e.getAttribute('aria-labelledby')||'').split(/\\s+/).filter(Boolean).map(id=>{const n=document.getElementById(id);return n?n.textContent:''}).join(' ');
  const media=[...(e.querySelectorAll?e.querySelectorAll('img,svg'):[])].flatMap(n=>[n.getAttribute('alt'),n.getAttribute('title'),n.getAttribute('aria-label'),n.querySelector&&n.querySelector('title')?n.querySelector('title').textContent:'']);
  const label=[e.getAttribute('aria-label'),byIds,e.innerText,typ!=='password'?e.value:'',e.title,e.getAttribute('alt'),...media].map(clean).find(Boolean)||'';
  const href=e.getAttribute('href');let hp='';if(href){try{hp=new URL(href,location.href).pathname}catch(x){}}
  const hint=[e.id,e.getAttribute('name'),e.getAttribute('class'),e.getAttribute('data-testid'),e.getAttribute('data-action'),hp,e.getAttribute('formaction')].filter(Boolean).join(' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_]+/g,' ').replace(/\\s+/g,' ').trim().toLowerCase().slice(0,200);
  const editable=(tag==='INPUT'&&!/^(button|submit|reset|image|checkbox|radio|file|hidden|range|color)$/.test(typ))||tag==='TEXTAREA'||tag==='SELECT'||!!e.isContentEditable||/^(textbox|searchbox|combobox)$/.test(role);
  const button=tag==='BUTTON'||(tag==='INPUT'&&/^(submit|button|image|reset)$/.test(typ))||tag==='SUMMARY'||tag==='A'||/^(button|menuitem|option|tab|link)$/.test(role);
  return {x:r.x+r.width/2,y:r.y+r.height/2,label:label.slice(0,90),hint,editable,button,tag,type:e.type||'',
  submit:!!f&&(f.method||'get').toLowerCase()==='post'&&(e.type==='submit'||e.type==='image'),
  secret:e.type==='password'||/card.?(num|no)|cc-|cvv|cvc|one-time-code|\\botp\\b|\\bpin\\b|aadhaar|passport|ssn|iban|account.?num/.test(s),
  search:e.type==='search'||/\\b(q|query|search)\\b/.test(s)||(e.getAttribute('role')||'')==='searchbox'||(!!f&&((f.method||'get').toLowerCase()==='get'&&!!f.getAttribute('action')||f.getAttribute('role')==='search'))}}`;
// Anything that buys, sends, posts, deletes or signs up needs the owner's yes when the assistant does it.
const RISKY = /\b(buy|purchase|pay|order|checkout|check out|place|book|reserve|donate|subscribe|unsubscribe|send|post|publish|tweet|reply|comment|share|submit|delete|remove|discard|transfer|withdraw|sign ?up|register|create account|agree|accept|allow|authori[sz]e|confirm|apply|save changes|cancel (order|subscription|plan)|log ?out|sign ?out|follow|invite|deactivate)\b/i;
// The approval text for a click; the owner's yes is tied to exactly this text.
const what = e => !/[\p{L}\p{N}]/u.test(e.label || '') ? (e.hint ? `click a button with no name (${e.hint.slice(0, 60)})` : 'click a button with no name') : `click "${e.label}"`;
const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39], PageUp: [33], PageDown: [34], Home: [36], End: [35] };
async function key(k) {
  const d = KEYS[k]; if (!d) throw new Error('that key is not supported');
  const b = { key: k, code: k, windowsVirtualKeyCode: d[0], ...(d[1] ? { text: d[1] } : {}) };
  await cdp('Input.dispatchKeyEvent', { type: d[1] ? 'keyDown' : 'rawKeyDown', ...b }, active); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: d[0] }, active);
}
async function click(x, y) {
  x = Math.max(0, Math.min(W, Number(x))); y = Math.max(0, Math.min(H, Number(y)));
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, active);
}
async function settle() {
  await sleep(350);
  for (let i = 0; i < 24; i++) { const r = await inPage('function(){return document.readyState}').catch(() => ''); if (r === 'complete' || (r === 'interactive' && i > 8)) break; await sleep(250); }
  await sleep(250);
}
function webUrl(u) {
  u = String(u || '').trim(); if (!/^[a-z][a-z0-9+.-]*:/i.test(u) || /^[\w.-]+:\d/.test(u)) u = /^[^\s/]+\.[^\s]+$/.test(u) ? 'https://' + u : 'https://duckduckgo.com/?q=' + encodeURIComponent(u);
  const x = new URL(u); if (!/^https?:$/.test(x.protocol)) throw new Error('only web pages can be opened'); return x.href;
}
async function act(a) {
  const user = a.by === 'owner'; lastUse = Date.now();
  if (a.type === 'stop') { const c = chrome; if (c) { await cdp('Browser.close').catch(() => {}); setTimeout(() => c.kill('SIGKILL'), 3000); } return { ok: true }; }
  if (a.type === 'wipe') { const c = chrome; if (c) { const done = new Promise(r => c.once('exit', r)); c.kill('SIGKILL'); await done; } fs.rmSync(`${HOME}/profile`, { recursive: true, force: true }); return { ok: true }; }
  await start();
  if (user) lastUser = Date.now();
  else for (let i = 0; i < 60 && Date.now() - lastUser < 4000; i++) await sleep(500);   // the owner is using it: wait until they pause
  const need = label => ({ ok: false, risky: label || 'this action' });
  switch (a.type) {
    case 'goto': { const r = await cdp('Page.navigate', { url: webUrl(a.url) }, active); if (r.errorText) return { ok: false, error: 'could not open that page (' + r.errorText + ')' }; break; }
    case 'click': {
      if (user) { await click(a.x, a.y); return { ok: true }; }
      const e = await inPage(LOCATE, Number(a.ref)); if (!e) return { ok: false, error: 'that element is gone, look again' };
      const unlabelled = !/[\p{L}\p{N}]/u.test(e.label || ''), box = /^(checkbox|radio)$/.test(e.type || '');
      const unnamed = unlabelled && !e.editable && !(box && e.label), shortRisky = (e.label || '').length < 3 && RISKY.test(e.hint || '');
      if (!a.approved && (e.submit || RISKY.test(e.label) || unnamed || shortRisky)) return need(what(e));
      if (a.approved && a.label !== undefined && what(e) !== a.label) return { ok: false, error: 'the page changed since it was approved, look again' };
      await click(e.x, e.y); break;
    }
    case 'type': {
      if (user) { await cdp('Input.insertText', { text: String(a.text || '').slice(0, 5000) }, active); return { ok: true }; }
      const e = await inPage(LOCATE, Number(a.ref)); if (!e) return { ok: false, error: 'that element is gone, look again' };
      if (e.secret) return { ok: false, owner: 'This needs a password, code or card detail. I never type those: do it yourself in the live view.' };
      if (a.enter && !a.approved && !e.search) return need('press Enter to send what was typed');
      await click(e.x, e.y); await inPage('function(i){const e=globalThis.__els[i];if(e.select)e.select();else if(e.isContentEditable)getSelection().selectAllChildren(e)}', Number(a.ref));
      await cdp('Input.insertText', { text: String(a.text || '').slice(0, 5000) }, active); if (a.enter) await key('Enter'); else return { ok: true }; break;
    }
    case 'choose': { const ok = await inPage(`function(i,v){const e=(globalThis.__els||[])[i];if(!e||e.tagName!=='SELECT')return false;const o=[...e.options].find(o=>o.text.trim().toLowerCase()===v.toLowerCase())||[...e.options].find(o=>o.text.toLowerCase().includes(v.toLowerCase()));if(!o)return false;e.value=o.value;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true}`, Number(a.ref), String(a.text || '')); if (!ok) return { ok: false, error: 'no such option' }; break; }
    case 'key': if (!user && a.key === 'Enter' && !a.approved) return need('press Enter'); await key(a.key); if (user) return { ok: true }; break;
    case 'scroll': await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Number(a.x) || W / 2, y: Number(a.y) || H / 2, deltaX: 0, deltaY: Math.max(-3000, Math.min(3000, Number(a.dy) || 600)) }, active); if (user) return { ok: true }; break;
    case 'back': case 'forward': { const h = await cdp('Page.getNavigationHistory', {}, active), e = h.entries[h.currentIndex + (a.type === 'back' ? -1 : 1)]; if (e) await cdp('Page.navigateToHistoryEntry', { entryId: e.id }, active); break; }
    case 'reload': await cdp('Page.reload', {}, active); break;
    case 'newtab': if (tabs.size >= MAX_TABS) return { ok: false, error: `only ${MAX_TABS} tabs at once, close one first` }; await cdp('Target.createTarget', { url: a.url ? webUrl(a.url) : 'about:blank' }); await sleep(400); break;
    case 'tab': await select(String(a.id)); break;
    case 'closetab': { const t = tabs.get(String(a.id || active)); if (t && tabs.size > 1) await cdp('Target.closeTarget', { targetId: t.targetId }); else await cdp('Page.navigate', { url: 'about:blank' }, active); await sleep(300); break; }
    case 'look': break;
    default: return { ok: false, error: 'unknown action' };
  }
  if (user) return { ok: true };
  if (a.type !== 'look') await settle();
  return { ok: true, page: await inPage(SNAP, 90), tabs: tabs.size };
}

setInterval(() => { if (viewers.size) lastUse = Date.now(); if (chrome && Date.now() - lastUse > IDLE) act({ type: 'stop' }).catch(() => {}); }, 30_000).unref();
const same = (a, b) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };
let chain = Promise.resolve();
http.createServer((req, res) => {
  const out = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (!same(String(req.headers.authorization || ''), 'Bearer ' + TOKEN)) return out(401, { error: 'no' });
  if (req.method === 'GET' && req.url === '/state') return out(200, state());
  if (req.method === 'GET' && req.url === '/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); viewers.add(res);
    const p = setInterval(() => res.write(': ping\n\n'), 15000);
    res.on('close', () => { clearInterval(p); viewers.delete(res); cast().catch(() => {}); });
    tellState(); start().then(async () => { if (casting) { await cdp('Page.stopScreencast', {}, casting).catch(() => {}); casting = null; } await cast(); }).catch(e => tell({ type: 'error', text: e.message })); return;
  }
  if (req.method === 'POST' && req.url === '/act') {
    let b = ''; req.on('data', d => { if ((b += d).length > 50_000) req.destroy(); });
    req.on('end', () => {
      let a; try { a = JSON.parse(b); } catch { return out(400, { error: 'bad request' }); }
      const go = () => act(a).then(r => out(200, r), e => out(200, { ok: false, error: e.message }));
      if (a.by === 'owner' || a.type === 'stop') go(); else chain = chain.then(go, go);
    }); return;
  }
  out(404, { error: 'not found' });
}).listen(PORT, '127.0.0.1', () => log('webber ready'));
process.on('SIGTERM', () => { act({ type: 'stop' }).finally(() => setTimeout(() => process.exit(0), 800)); });
