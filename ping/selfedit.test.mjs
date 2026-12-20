import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyDev, undoLastDev, replay, listChanges } from './selfedit.mjs';

const PASS = "import { test } from 'node:test';\ntest('passes', () => {});\n";
const FAIL = "import { test } from 'node:test';\ntest('fails', () => { throw new Error('boom'); });\n";
const PING = Buffer.from('export const ping = 1;\r\n'); // CRLF, so a restore must be byte exact
const NEW_PING = 'export const ping = 2;\n';

function withDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selfedit-'));
  try {
    fs.writeFileSync(path.join(dir, 'ping.mjs'), PING);
    fs.writeFileSync(path.join(dir, 'test.mjs'), PASS);
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const pingBytes = (dir) => fs.readFileSync(path.join(dir, 'ping.mjs'));
const exists = (dir, f) => fs.existsSync(path.join(dir, f));

test('a good change is applied and saved with private permissions', () => withDir(dir => {
  const r = applyDev(dir, { summary: 'bump ping', files: [{ path: 'ping.mjs', content: NEW_PING }] });
  assert.equal(r.ok, true);
  assert.equal(r.detail, 'bump ping');
  assert.equal(read(dir, 'ping.mjs'), NEW_PING);
  const list = listChanges(dir);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].files, ['ping.mjs']);
  assert.equal(list[0].summary, 'bump ping');
  assert.equal(fs.statSync(path.join(dir, '.selfedit')).mode & 0o777, 0o700);
  const [name] = fs.readdirSync(path.join(dir, '.selfedit'));
  assert.equal(fs.statSync(path.join(dir, '.selfedit', name)).mode & 0o777, 0o600);
}));

test('a syntax error restores the originals and removes new files', () => withDir(dir => {
  const r = applyDev(dir, { summary: 'broken', files: [
    { path: 'ping.mjs', content: 'export const ping = ;\n' },
    { path: 'rules.mjs', content: 'export const r = 1;\n' },
  ] });
  assert.equal(r.ok, false);
  assert.match(r.detail, /error/i);
  assert.ok(pingBytes(dir).equals(PING));
  assert.equal(exists(dir, 'rules.mjs'), false);
  assert.equal(listChanges(dir).length, 0);
}));

test('a failing test restores the originals', () => withDir(dir => {
  fs.writeFileSync(path.join(dir, 'test.mjs'), FAIL);
  const r = applyDev(dir, { summary: 'fails tests', files: [{ path: 'ping.mjs', content: NEW_PING }] });
  assert.equal(r.ok, false);
  assert.match(r.detail, /fail|error/i);
  assert.ok(r.detail.split(' | ').length <= 3);
  assert.ok(pingBytes(dir).equals(PING));
  assert.equal(read(dir, 'test.mjs'), FAIL);
  assert.equal(listChanges(dir).length, 0);
}));

test('disallowed paths are refused and nothing is written', () => withDir(dir => {
  for (const bad of ['guard.mjs', '../x', 'selfedit.mjs']) {
    const r = applyDev(dir, { summary: 'sneaky', files: [
      { path: 'ping.mjs', content: NEW_PING },
      { path: bad, content: 'x' },
    ] });
    assert.equal(r.ok, false, bad);
    assert.match(r.detail, /refused/, bad);
  }
  assert.ok(pingBytes(dir).equals(PING));
  assert.equal(exists(dir, 'guard.mjs'), false);
  assert.equal(fs.existsSync(path.join(dir, '..', 'x')), false);
  const empty = applyDev(dir, { summary: 'nothing', files: [] });
  assert.equal(empty.ok, false);
}));

test('undo reverts the newest change', () => withDir(dir => {
  applyDev(dir, { summary: 'first', files: [{ path: 'ping.mjs', content: NEW_PING }] });
  applyDev(dir, { summary: 'second', files: [{ path: 'ping.mjs', content: 'export const ping = 3;\n' }] });
  assert.deepEqual(listChanges(dir).map(c => c.summary), ['second', 'first']);
  const r = undoLastDev(dir);
  assert.equal(r.ok, true);
  assert.equal(r.detail, 'undid "second"');
  assert.equal(read(dir, 'ping.mjs'), NEW_PING);
  undoLastDev(dir);
  assert.ok(pingBytes(dir).equals(PING));
  assert.equal(listChanges(dir).length, 0);
  assert.deepEqual(undoLastDev(dir), { ok: false, detail: 'there is no change of mine to undo' });
}));

test('undo is refused after an outside edit', () => withDir(dir => {
  applyDev(dir, { summary: 'edited', files: [{ path: 'ping.mjs', content: NEW_PING }] });
  fs.writeFileSync(path.join(dir, 'ping.mjs'), 'outside\n');
  const r = undoLastDev(dir);
  assert.deepEqual(r, { ok: false, detail: 'those files changed since then, so I left them alone' });
  assert.equal(read(dir, 'ping.mjs'), 'outside\n');
  assert.equal(listChanges(dir).length, 1);
}));

test('replay re-applies a change after the originals are put back', () => withDir(dir => {
  applyDev(dir, { summary: 'kept', files: [{ path: 'ping.mjs', content: NEW_PING }] });
  fs.writeFileSync(path.join(dir, 'ping.mjs'), PING); // a deploy restores the original code
  assert.deepEqual(replay(dir), { applied: 1, skipped: 0, conflicts: 0 });
  assert.equal(read(dir, 'ping.mjs'), NEW_PING);
  assert.deepEqual(replay(dir), { applied: 0, skipped: 1, conflicts: 0 });
  assert.equal(listChanges(dir).length, 1);
}));

test('replay counts a file changed by someone else as a conflict', () => withDir(dir => {
  applyDev(dir, { summary: 'kept', files: [{ path: 'ping.mjs', content: NEW_PING }] });
  fs.writeFileSync(path.join(dir, 'ping.mjs'), 'other\n');
  assert.deepEqual(replay(dir), { applied: 0, skipped: 0, conflicts: 1 });
  assert.equal(read(dir, 'ping.mjs'), 'other\n');
}));
