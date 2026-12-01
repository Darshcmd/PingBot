import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, stripTrigger, digits } from './rules.mjs';

const st = () => ({ allowed: { '919000000001': { name: 'Rahul' } }, pending: {}, paused: false });
const other = (text, num = '919000000002') => ({ text, fromMe: false, inSelfChat: false, senderNumber: num, senderName: 'X' });
const me = (text, self = false) => ({ text, fromMe: true, inSelfChat: self });

test('privacy: messages without /darsh are ignored for everyone', () => {
  for (const t of ['hi', 'what is /darsh', ' darsh hi', '/darshan hi', '', null, undefined]) {
    assert.equal(decide(other(t), st()).kind, 'ignore', String(t));
    assert.equal(decide(other(t, '919000000001'), st()).kind, 'ignore', 'allowed user ' + t);
    assert.equal(decide(me(t), st()).kind, 'ignore', 'owner ' + t);
  }
});
test('owner self-chat without trigger is ignored except approvals', () => {
  assert.equal(decide(me('buy milk', true), st()).kind, 'ignore');
  assert.deepEqual(decide(me('y12', true), st()), { kind: 'approve', id: 12 });
  assert.deepEqual(decide(me('N #3', true), st()), { kind: 'deny', id: 3 });
  assert.equal(decide(me('y12', false), st()).kind, 'ignore');                 // not in self chat, no trigger
  assert.equal(decide({ ...other('y12'), inSelfChat: true }, st()).kind, 'ignore'); // not owner
});
test('first /darsh from a stranger asks the owner', () => {
  const d = decide(other('/darsh capital of France?'), st());
  assert.equal(d.kind, 'request'); assert.equal(d.question, 'capital of France?');
});
test('approved users are answered directly', () => {
  assert.equal(decide(other('/darsh hello', '+91 9000-000001'), st()).kind, 'answer');
});
test('pending user is not asked twice; paused ignores others; owner always works', () => {
  const s = st(); s.pending[1] = { number: '919000000002' };
  assert.equal(decide(other('/darsh again'), s).kind, 'ignore');
  s.paused = true;
  assert.equal(decide(other('/darsh x', '919000000001'), s).kind, 'ignore');
  assert.equal(decide(me('/darsh x'), s).kind, 'answer');
});
test('owners: one /darsh, natural language, approvals from either owner number', () => {
  const s = { ...st(), owners: ['919000000009'] };
  assert.equal(decide(me('/darsh allow +91 90000 00003'), s).kind, 'answer');            // the assistant decides
  assert.equal(decide(me('/darsh'), s).question, 'help');
  assert.deepEqual(decide(other('/darsh y12', '919000000009'), s), { kind: 'approve', id: 12 });
  assert.equal(decide(other('/darsh change your code', '919000000009'), s).owner, true);  // second owner number
  assert.equal(decide(other('/darsh change your code', '919000000001'), s).owner, false); // approved user is not owner
  assert.equal(decide(other('y12', '919000000009'), s).kind, 'ignore');                    // no trigger outside self chat
  assert.equal(decide(other('/darsh allow 123'), s).kind, 'request');                     // strangers get no powers
});
test('helpers', () => {
  assert.equal(stripTrigger('  /DARSH  hi '), 'hi');
  assert.equal(digits('919000000001@s.whatsapp.net'), '919000000001');
  assert.equal(digits('919000000001:12@s.whatsapp.net'), '919000000001');
});

import { parseWhen, addJob, takeDue, parseDevReply } from './owner.mjs';
test('scheduling helpers', () => {
  const now = Date.parse('2026-12-01T10:00:00+05:30');
  assert.equal(parseWhen('2026-12-01T11:00:00+05:30', now), now + 3_600_000);
  assert.throws(() => parseWhen('2026-12-01T09:00:00+05:30', now), /past/);
  assert.throws(() => parseWhen('tomorrow-ish', now), /read/);
  const s = { nextId: 1, jobs: [] };
  addJob(s, { type: 'reminder', at: now - 1000, status: 'active', text: 'a' });
  addJob(s, { type: 'message', at: now - 3_600_000, status: 'active', text: 'late' });
  addJob(s, { type: 'message', at: now + 1000, status: 'active', text: 'future' });
  addJob(s, { type: 'message', at: now - 1000, status: 'awaiting', text: 'unconfirmed' });
  const { fire, skipped } = takeDue(s, now);
  assert.deepEqual(fire.map(j => j.text), ['a']);
  assert.deepEqual(skipped.map(j => j.text), ['late']);           // too late: never sent
  assert.equal(s.jobs.find(j => j.text === 'unconfirmed').status, 'awaiting'); // never fires without y
});
test('self-edit only touches its own files', () => {
  assert.throws(() => parseDevReply('{"summary":"x","files":[{"path":"../../.ssh/id","content":"x"}]}'), /refused/);
  assert.throws(() => parseDevReply('{"summary":"x","files":[{"path":"auth/creds.json","content":"x"}]}'), /refused/);
  assert.equal(parseDevReply('Here:\n{"summary":"ok","files":[{"path":"personality.md","content":"hi"}]}').files[0].path, 'personality.md');
});

import { merge, markDeleted, newId } from './sync-state.mjs';
test('state merge between Mac and tablet', () => {
  const mac = { allowed: { '911': { name: 'A', since: 1000 } }, owners: ['919'], ownersT: { '919': 1 }, contacts: { Rahul: '912' }, contactsT: { Rahul: 50 },
    pending: { 11: { at: 10 } }, jobs: [{ id: 21, status: 'active', created: 5 }], nextId: 3 };
  const tab = { allowed: { '913': { name: 'B', since: 2000 } }, owners: [], pending: {}, jobs: [{ id: 21, status: 'done', created: 5 }, { id: 12, status: 'active', created: 7 }], nextId: 2 };
  markDeleted(tab, 'pending', 11);                 // tablet resolved #11
  const m = merge(mac, tab);
  assert.deepEqual(Object.keys(m.allowed).sort(), ['911', '913']);
  assert.equal(m.pending[11], undefined);           // deletion wins
  assert.equal(m.jobs.find(j => j.id === 21).status, 'done');   // furthest-along status wins: never fires twice
  assert.equal(m.jobs.length, 2);
  assert.deepEqual(m.owners, ['919']);
  assert.equal(m.contacts.Rahul, '912');
  assert.equal(m.nextId, 3);
  const again = { ...m, allowed: { ...m.allowed, '911': { name: 'A', since: 1000 } } };
  markDeleted(again, 'allowed', '911');
  assert.equal(merge(again, mac).allowed['911'], undefined);    // a later removal is not undone by the other side
  const s = { nextId: 7 }; assert.equal(newId(s, 2), 72); assert.equal(newId(s, 1), 81);
  // entries without timestamps (older state files) must survive a merge
  const old = merge({ owners: ['915'], contacts: { Mom: '916' } }, {});
  assert.deepEqual(old.owners, ['915']); assert.equal(old.contacts.Mom, '916');
  // a code change queued on the tablet reaches the laptop, and once done it doesn't come back
  const q = merge({}, { devQueue: { 92: { instruction: 'x', at: 5 } } });
  assert.equal(q.devQueue[92].instruction, 'x');
  const done = { devQueue: {} }; markDeleted(done, 'devq', 92);
  assert.equal(merge(done, q).devQueue[92], undefined);
});
