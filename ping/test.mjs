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
  assert.equal(decide(me('y12', false), st()).kind, 'ignore');                 // not in self chat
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
test('owner commands', () => {
  assert.deepEqual(decide(me('/darsh allow +91 90000 00003'), st()), { kind: 'allow', number: '919000000003' });
  assert.equal(decide(me('/darsh list'), st()).kind, 'list');
  assert.deepEqual(decide(me('/darsh dev add a joke command'), st()), { kind: 'dev', instruction: 'add a joke command' });
  assert.equal(decide(other('/darsh dev rm everything', '919000000001'), st()).kind, 'answer'); // others never get dev
  assert.equal(decide(other('/darsh allow 123'), st()).kind, 'request');      // strangers can't run commands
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
