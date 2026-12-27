// Self-editing without git: snapshot the originals in memory, write the change,
// run the checks, and restore byte for byte if anything fails.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

// Full unlock (owner's choice, 26 Dec 2026): the safety files guard.mjs and selfedit.mjs are editable too.
export const EDITABLE = ['ping.mjs', 'rules.mjs', 'tools.mjs', 'owner.mjs', 'web.mjs', 'extras.mjs', 'sense.mjs', 'personality.md', 'test.mjs', 'guard.mjs', 'selfedit.mjs', 'selfedit.test.mjs', 'v2.mjs', 'v2rt.mjs', 'v2.test.mjs', 'v2plus.mjs', 'v2plus.test.mjs', 'stickers.mjs', 'codemap.mjs', 'connectors.mjs'];

const STORE = '.selfedit';
const KEEP = 10;
const TIMEOUT_MS = 120_000;

// Records are written by the same process that runs node --test, so the child must not see the parent's test context.
const childEnv = () => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; return env; };

const storeDir = (dir) => path.join(dir, STORE);

function snapshot(dir, files) {
  const snap = new Map();
  for (const f of files) {
    const p = path.join(dir, f);
    snap.set(f, fs.existsSync(p) ? fs.readFileSync(p) : null);
  }
  return snap;
}

function restore(dir, snap) {
  for (const [f, buf] of snap) {
    const p = path.join(dir, f);
    if (buf === null) fs.rmSync(p, { force: true });
    else fs.writeFileSync(p, buf);
  }
}

function readOrNull(dir, f) {
  const p = path.join(dir, f);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

function runChecks(dir, node) {
  for (const f of EDITABLE) {
    if (f.endsWith('.mjs') && fs.existsSync(path.join(dir, f))) {
      execFileSync(node, ['--check', f], { cwd: dir, stdio: 'pipe', env: childEnv() });
    }
  }
  execFileSync(node, ['--test', 'test.mjs', ...['v2.test.mjs', 'v2plus.test.mjs'].filter(f => fs.existsSync(path.join(dir, f)))], { cwd: dir, stdio: 'pipe', timeout: TIMEOUT_MS, env: childEnv() });
}

function failureDetail(e) {
  if (e.stdout === undefined && e.stderr === undefined) return `error: ${String(e.message).split('\n')[0]}`;
  const lines = `${e.stdout || ''}\n${e.stderr || ''}`
    .split('\n').map(l => l.trim()).filter(l => /fail|error/i.test(l)).slice(0, 3);
  return lines.length ? lines.join(' | ') : 'checks failed';
}

// Write the target files, run the checks, restore the snapshot on any failure.
function applyChecked(dir, target, snap, node) {
  try {
    for (const [f, content] of target) {
      const p = path.join(dir, f);
      if (content === null) fs.rmSync(p, { force: true });
      else fs.writeFileSync(p, content);
    }
    runChecks(dir, node);
    return { ok: true, detail: '' };
  } catch (e) {
    restore(dir, snap);
    return { ok: false, detail: failureDetail(e) };
  }
}

function listNames(d) {
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(n => /^\d+-[0-9a-f]+\.json$/.test(n)).sort();
}

// Newest first. Corrupt record files are skipped.
function readRecords(dir) {
  const d = storeDir(dir);
  const out = [];
  for (const name of listNames(d).reverse()) {
    try { out.push({ name, rec: JSON.parse(fs.readFileSync(path.join(d, name), 'utf8')) }); } catch { /* skip */ }
  }
  return out;
}

function saveRecord(dir, rec) {
  const d = storeDir(dir);
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  fs.chmodSync(d, 0o700);
  const name = `${String(Date.now()).padStart(15, '0')}-${randomBytes(3).toString('hex')}.json`;
  const file = path.join(d, name);
  try {
    fs.writeFileSync(file, JSON.stringify(rec, null, 2), { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  } catch (e) {
    fs.rmSync(file, { force: true });
    throw e;
  }
  const names = listNames(d);
  for (const old of names.slice(0, Math.max(0, names.length - KEEP))) fs.rmSync(path.join(d, old), { force: true });
}

const textOf = (snap) => Object.fromEntries([...snap].map(([f, b]) => [f, b === null ? null : b.toString('utf8')]));

/** Write files, run checks + tests. On any failure restore everything. Returns { ok, detail }. */
export function applyDev(dir, change, node = process.execPath) {
  const files = Array.isArray(change?.files) ? change.files : [];
  if (!files.length) return { ok: false, detail: 'the change was empty' };
  for (const f of files) {
    if (!EDITABLE.includes(f?.path)) return { ok: false, detail: `refused to edit ${f?.path}` };
    if (typeof f.content !== 'string') return { ok: false, detail: `no content for ${f.path}` };
  }
  const summary = String(change.summary || 'Code change');
  const target = new Map(files.map(f => [f.path, f.content])); // a repeated path: the last one wins
  const snap = snapshot(dir, target.keys());

  const r = applyChecked(dir, target, snap, node);
  if (!r.ok) return r;

  try {
    saveRecord(dir, {
      at: new Date().toISOString(),
      summary,
      before: textOf(snap),
      after: Object.fromEntries(target),
    });
  } catch (e) {
    restore(dir, snap);
    return { ok: false, detail: `error: could not save the record (${String(e.message).split('\n')[0]})` };
  }
  return { ok: true, detail: summary };
}

/** Revert the newest self-edit, if the files still match what it wrote. */
export function undoLastDev(dir, node = process.execPath) {
  const recs = readRecords(dir);
  if (!recs.length) return { ok: false, detail: 'there is no change of mine to undo' };
  const { name, rec } = recs[0];
  const files = Object.keys(rec.after);
  for (const f of files) {
    if (readOrNull(dir, f) !== rec.after[f]) return { ok: false, detail: 'those files changed since then, so I left them alone' };
  }
  const snap = snapshot(dir, files);
  const target = new Map(files.map(f => [f, rec.before[f] ?? null]));
  const r = applyChecked(dir, target, snap, node);
  if (!r.ok) return r;
  fs.rmSync(path.join(storeDir(dir), name), { force: true });
  return { ok: true, detail: `undid "${rec.summary}"` };
}

/** After a deploy put the original code back, re-apply saved changes, oldest first. */
export function replay(dir, node = process.execPath) {
  const out = { applied: 0, skipped: 0, conflicts: 0 };
  for (const { rec } of readRecords(dir).reverse()) {
    const files = Object.keys(rec.after);
    const now = Object.fromEntries(files.map(f => [f, readOrNull(dir, f)]));
    if (files.every(f => now[f] === rec.after[f])) { out.skipped++; continue; }
    if (!files.every(f => now[f] === (rec.before[f] ?? null))) { out.conflicts++; continue; }
    const snap = snapshot(dir, files);
    const target = new Map(files.map(f => [f, rec.after[f]]));
    const r = applyChecked(dir, target, snap, node);
    if (r.ok) out.applied++;
    else out.conflicts++; // checks failed, so the originals were put back
  }
  return out;
}

/** Saved changes, newest first. */
export function listChanges(dir) {
  return readRecords(dir).map(({ rec }) => ({ at: rec.at, summary: rec.summary, files: Object.keys(rec.after) }));
}
