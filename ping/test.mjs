import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decide, stripTrigger, digits, chatKey, parseReaction, BOT_MARK, whatsappify, splitBursts } from './rules.mjs';
import { TOOL_SPECS, rememberFact, forgetFact, loadFacts, formatFacts, clearFacts, isSensitiveFact, runTool } from './tools.mjs';

const st = () => ({ allowed: { '919000000001': { name: 'Rahul' } }, pending: {}, paused: false });
const other = (text, num = '919000000002') => ({ text, fromMe: false, inSelfChat: false, senderNumber: num, senderName: 'X' });
const me = (text, self = false) => ({ text, fromMe: true, inSelfChat: self });

test('privacy: messages without /darsh are ignored for everyone', () => {
  for (const t of ['hi', 'what is /darsh', ' darsh hi', '/darshan hi', 'what is /ping', '/pingpong', ' ping hi', '', null, undefined]) {
    assert.equal(decide(other(t), st()).kind, 'ignore', String(t));
    assert.equal(decide(other(t, '919000000001'), st()).kind, 'ignore', 'allowed user ' + t);
    assert.equal(decide(me(t), st()).kind, 'ignore', 'owner ' + t);
  }
});
test('owner private chats need no trigger; other chats still do', () => {
  assert.equal(decide(me('buy milk', true), st()).kind, 'answer');
  assert.equal(decide(me('buy milk' + BOT_MARK, true), st()).kind, 'ignore');   // the assistant's own reply
  assert.equal(decide(me('buy milk', false), st()).kind, 'ignore');             // owner talking to someone else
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
  assert.equal(decide(other('/darsh x', '919000000001'), s).kind, 'paused_notice');
  assert.equal(decide(me('/darsh x'), s).kind, 'answer');
});
test('owners: one /darsh, natural language, approvals from either owner number', () => {
  const s = { ...st(), owners: ['919000000009'] };
  assert.equal(decide(me('/darsh allow +91 90000 00003'), s).kind, 'answer');            // the assistant decides
  assert.equal(decide(me('/darsh'), s).question, 'help');
  assert.deepEqual(decide(other('/darsh y12', '919000000009'), s), { kind: 'approve', id: 12 });
  assert.equal(decide(other('/darsh change your code', '919000000009'), s).owner, true);  // second owner number
  assert.equal(decide(other('/darsh change your code', '919000000001'), s).owner, false); // approved user is not owner
  assert.deepEqual(decide(other('y12', '919000000009'), s), { kind: 'approve', id: 12 });  // owner DM: no trigger needed
  assert.equal(decide({ ...other('y12', '919000000009'), chatId: 'g@g.us' }, s).kind, 'ignore'); // groups still need it
  assert.equal(decide(other('/darsh allow 123'), s).kind, 'request');                     // strangers get no powers
});
test('helpers', () => {
  assert.equal(stripTrigger('  /DARSH  hi '), 'hi');
  assert.equal(stripTrigger('/PING  hi '), 'hi');
  assert.equal(stripTrigger('/ping'), '');
  assert.equal(digits('919000000001@s.whatsapp.net'), '919000000001');
  assert.equal(digits('919000000001:12@s.whatsapp.net'), '919000000001');
});
test('parseReaction extracts valid emoji reactions cleanly', () => {
  assert.deepEqual(parseReaction('[react:😂] That is hilarious'), { reaction: '😂', text: 'That is hilarious' });
  assert.deepEqual(parseReaction('  [react: 🎉]\nCongrats!'), { reaction: '🎉', text: 'Congrats!' });
  assert.deepEqual(parseReaction('[react:❤️]'), { reaction: '❤️', text: '' });
  assert.deepEqual(parseReaction('[react:👍]'), { reaction: '👍', text: '' });
  assert.deepEqual(parseReaction('[react:👋] Hey there'), { reaction: '👋', text: 'Hey there' });
  assert.deepEqual(parseReaction('So true [react:🙌]'), { reaction: '🙌', text: 'So true' });
  assert.deepEqual(parseReaction('[react:🎉🔥] Woo'), { reaction: '🎉', text: 'Woo' });
  assert.deepEqual(parseReaction('[react:👍🏽] Got it'), { reaction: '👍🏽', text: 'Got it' });
  assert.deepEqual(parseReaction('[react:none] Plain reply'), { reaction: null, text: 'Plain reply' });
  assert.deepEqual(parseReaction('Just normal text'), { reaction: null, text: 'Just normal text' });
});
test('chatKey separates threads by chat', () => {
  assert.equal(chatKey('12036301@g.us', '919000000001'), '12036301@g.us');
  assert.equal(chatKey('12036301@g.us', '919000000002'), '12036301@g.us');
  assert.equal(chatKey('919000000001@s.whatsapp.net', '919000000001'), '919000000001');
  assert.equal(chatKey('555@lid', '+91 9000-000001'), '919000000001');
  assert.equal(chatKey('555@lid', ''), '555@lid');
});
test('knowledge store saves basic facts, isolates scopes, and blocks sensitive info', async () => {
  assert.ok(TOOL_SPECS.some(t => t.function.name === 'remember_fact'));
  assert.ok(TOOL_SPECS.some(t => t.function.name === 'forget_fact'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ping-know-'));
  const file = path.join(dir, 'knowledge.json');
  try {
    assert.equal(rememberFact('owner', { about: 'Rahul', fact: 'hates pineapple on pizza' }, file).ok, true);
    assert.equal(rememberFact('owner', { about: 'Rahul', fact: 'hates pineapple on pizza' }, file).ok, true);
    assert.equal(loadFacts('owner', file).length, 1);
    assert.match(formatFacts('owner', file), /Rahul: hates pineapple on pizza/);
    assert.equal(formatFacts('919000000002', file), '');
    assert.equal(isSensitiveFact('my password is abc'), true);
    assert.equal(isSensitiveFact('card 4111 2222 3333 4444'), true);
    assert.equal(isSensitiveFact('born 12-05-2001'), false);
    assert.equal(rememberFact('owner', { about: 'Darsh', fact: 'ATM pin is 1234' }, file).ok, false);
    assert.equal(loadFacts('owner', file).length, 1);
    const viaTool = await runTool('remember_fact', { about: 'Priya', fact: 'loves matcha' }, { scope: 'g@g.us', knowledgeFile: file });
    assert.equal(viaTool.note, 'Remembered.');
    assert.match(formatFacts('g@g.us', file), /Priya: loves matcha/);
    assert.equal(forgetFact('owner', 'pineapple', file).ok, true);
    assert.equal(loadFacts('owner', file).length, 0);
    clearFacts('g@g.us', file);
    assert.equal(loadFacts('g@g.us', file).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import { parseWhen, addJob, takeDue, parseDevReply, findReactionTarget, OWNER_TOOL_SPECS, isSelfTarget, isLogOrReport, guardOutgoingSend } from './owner.mjs';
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
test('safeguard blocks logs, reports, and activity info to contacts and allows #me', () => {
  const selfIds = ['919999999999@s.whatsapp.net', '88888888@lid'];
  assert.equal(isSelfTarget('#me', selfIds), true);
  assert.equal(isSelfTarget('self', selfIds), true);
  assert.equal(isSelfTarget('919999999999:2@s.whatsapp.net', selfIds), true);
  assert.equal(isSelfTarget('919000000001@s.whatsapp.net', selfIds), false);
  assert.equal(isSelfTarget('12036301@g.us', selfIds), false);

  assert.equal(isLogOrReport('2026-12-01T10:00:00.000Z action answer'), true);
  assert.equal(isLogOrReport('Activity report: 5 messages handled today'), true);
  assert.equal(isLogOrReport('Error log: gateway HTTP 500'), true);
  assert.equal(isLogOrReport('Allowed:\n• Rahul +919000000001'), true);
  assert.equal(isLogOrReport('See attached', 'activity-log.txt'), true);
  assert.equal(isLogOrReport('Happy birthday Rahul!'), false);
  assert.equal(isLogOrReport('Did you finish your project report?'), false);

  const contact = '919000000001@s.whatsapp.net';
  assert.equal(guardOutgoingSend({ to: contact, text: 'Assistant activity: 3 requests handled', selfIds }).blocked, true);
  assert.equal(guardOutgoingSend({ to: '12036301@g.us', text: 'Daily report: all good', selfIds }).blocked, true);
  assert.equal(guardOutgoingSend({ to: contact, text: 'See you at 7pm', selfIds }).blocked, false);
  assert.equal(guardOutgoingSend({ to: '#me', text: 'Activity log: 3 jobs fired', selfIds }).blocked, false);
  assert.equal(guardOutgoingSend({ to: '919999999999@s.whatsapp.net', text: 'Activity log: 3 jobs fired', selfIds }).blocked, false);

  // Scheduled jobs containing logs/reports to a contact are blocked before firing and reported.
  const now = Date.parse('2026-12-01T10:00:00+05:30');
  const s = { nextId: 1, jobs: [] };
  addJob(s, { type: 'message', at: now - 1000, to: contact, toLabel: 'Rahul', status: 'active', text: 'Activity report: 4 messages handled' });
  addJob(s, { type: 'message', at: now - 1000, to: '919999999999@s.whatsapp.net', toLabel: '#me', status: 'active', text: 'Activity report: 4 messages handled' });
  addJob(s, { type: 'message', at: now - 1000, to: contact, toLabel: 'Rahul', status: 'active', text: 'Hey Rahul, call me at 5' });
  const { fire, blocked } = takeDue(s, now, () => true, () => false, 120_000, selfIds);
  assert.deepEqual(blocked.map(j => j.to), [contact]);
  assert.deepEqual(fire.map(j => j.text), ['Activity report: 4 messages handled', 'Hey Rahul, call me at 5']);
  const secondPass = takeDue(s, now + 1000, () => true, () => false, 120_000, selfIds);
  assert.equal(secondPass.fire.length, 0);
  assert.equal(secondPass.blocked.length, 0);
});
test('reaction target resolution and owner-only tool', () => {
  assert.ok(OWNER_TOOL_SPECS.some(t => t.function.name === 'react_message'));
  assert.ok(!TOOL_SPECS.some(t => t.function.name === 'react_message'));
  const recent = [
    { key: { id: 'm1', remoteJid: 'g@g.us' }, senderName: 'Rahul', senderNumber: '919000000001', fromMe: false, isAssistant: false },
    { key: { id: 'm2', remoteJid: 'g@g.us' }, senderName: '', senderNumber: '919999999999', fromMe: true, isAssistant: false },
    { key: { id: 'm3', remoteJid: 'g@g.us' }, senderName: '', senderNumber: '919999999999', fromMe: true, isAssistant: true },
    { key: { id: 'm4', remoteJid: 'g@g.us' }, senderName: 'Priya', senderNumber: '919000000002', fromMe: false, isAssistant: false },
    { key: { id: 'cmd', remoteJid: 'g@g.us' }, senderName: '', senderNumber: '919999999999', fromMe: true, isAssistant: false },
  ];
  const opts = { currentMsgId: 'cmd', contacts: { Rahul: '919000000001' }, allowed: {} };
  assert.equal(findReactionTarget(recent, { ...opts, target: 'the last message' })?.id, 'm4');
  assert.equal(findReactionTarget(recent, { ...opts, target: 'current' })?.id, 'cmd');
  assert.equal(findReactionTarget(recent, { ...opts, target: "Rahul's message" })?.id, 'm1');
  assert.equal(findReactionTarget(recent, { ...opts, target: 'my last message' })?.id, 'm2');
  assert.equal(findReactionTarget(recent, { ...opts, target: 'your message' })?.id, 'm3');
  assert.equal(findReactionTarget(recent, { ...opts, quoted: { stanzaId: 'm1', key: { id: 'm1', fromMe: false } } })?.id, 'm1');
  assert.equal(findReactionTarget(recent, { ...opts, quoted: { stanzaId: 'old', key: { id: 'old', fromMe: true } } })?.id, 'old');
  assert.equal(findReactionTarget(recent, { ...opts, target: 'nobody' }), null);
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
test('/darsh pause toggles; bypass is suspended while paused', () => {
  const s = { ...st(), owners: [] }; s.allowed['919000000005'] = { bypass: true };
  assert.equal(decide(me('/darsh pause'), s).kind, 'pause');
  s.paused = true;
  assert.equal(decide(me('/darsh pause'), s).kind, 'resume');
  assert.equal(decide(other('hello', '919000000005'), s).kind, 'ignore');
  assert.equal(decide(other('/darsh hello', '919000000005'), s).kind, 'paused_notice');
  s.paused = false;
  assert.equal(decide(other('hello', '919000000005'), s).kind, 'answer');
});
test('WhatsApp formatting and bursts', () => {
  assert.equal(whatsappify('**yes** \u2014 true'), '*yes*, true');
  assert.equal(whatsappify('see [bbc](https://bbc.com)'), 'see bbc (https://bbc.com)');
  assert.equal(whatsappify('## title'), '*title*');
  assert.equal(whatsappify('`a**b**`'), '`a**b**`');
  assert.deepEqual(splitBursts('a\n\nb\n\nc\n\nd'), ['a', 'b', 'c\n\nd']);
  assert.deepEqual(splitBursts('```\nx\n\ny\n```'), ['```\nx\n\ny\n```']);
});

// ---- /ping orch goes to Orchestra, owner only ----
test('/ping orch routes to Orchestra for owners only', () => {
  const s = { allowed: { '919000000002': {} }, pending: {}, owners: [] };
  assert.deepEqual(decide({ text: '/ping orch plan my week', fromMe: true, chatId: 'g@g.us' }, s), { kind: 'orchestra', text: 'plan my week' });
  assert.deepEqual(decide({ text: '/darsh orch plan my week', fromMe: true, chatId: 'g@g.us' }, s), { kind: 'orchestra', text: 'plan my week' });
  assert.equal(decide({ text: 'plan my week', fromMe: true, inSelfChat: true, chatId: 'me@s.whatsapp.net' }, s).kind, 'answer');
  assert.equal(decide({ text: '/ping orch plan my week', fromMe: false, senderNumber: '919000000002', chatId: 'x@s.whatsapp.net' }, s).kind, 'answer');   // a normal reply, never Orchestra
  assert.equal(decide({ text: '/ping hi', fromMe: true, chatId: 'g@g.us' }, s).kind, 'answer');
  assert.equal(decide({ text: '/ping orchid facts', fromMe: true, chatId: 'g@g.us' }, s).kind, 'answer');
  assert.equal(decide({ text: '/pingpong', fromMe: true, chatId: 'g@g.us' }, s).kind, 'ignore');
});

// ---- outbound guard, polls, UPI, voice ----
import { scrub, registerSecret } from './guard.mjs';
import { makePoll, upiLink, makeUpi, makeVoice } from './extras.mjs';

test('guard redacts key shapes and registered live keys', () => {
  const fake = ['sk', 'proj', 'A'.repeat(30)].join('-');
  assert.equal(scrub(`here ${fake} ok`).text, 'here [redacted] ok');
  assert.ok(scrub('nvapi-' + 'x'.repeat(40)).hit);
  assert.ok(scrub('AIza' + 'b'.repeat(35)).hit);
  registerSecret('my-weird-live-key-123');
  assert.equal(scrub('use my-weird-live-key-123 now').text, 'use [redacted] now');
  assert.equal(scrub('a normal message about tokens and keys').hit, false);
});

test('poll needs a question and 2+ distinct options', () => {
  const p = makePoll({ question: 'Pizza or biryani?', options: ['Pizza', 'Biryani', 'Pizza'] });
  assert.deepEqual(p.poll, { name: 'Pizza or biryani?', values: ['Pizza', 'Biryani'], selectableCount: 1 });
  assert.equal(makePoll({ question: 'q', options: ['a', 'b'], multiple: true }).poll.selectableCount, 0);
  assert.throws(() => makePoll({ question: 'q', options: ['a'] }));
});

test('upi builds a request link only, with sane checks', async () => {
  assert.equal(upiLink({ vpa: 'darsh@okhdfc', name: 'Darsh S', amount: 120.5, note: 'pizza split' }),
    'upi://pay?pa=darsh%40okhdfc&cu=INR&pn=Darsh%20S&am=120.50&tn=pizza%20split');
  assert.throws(() => upiLink({ vpa: 'not-a-vpa' }));
  assert.throws(() => upiLink({ vpa: 'ab@okaxis', amount: 500000 }));
  const { file } = await makeUpi({ vpa: 'a@okaxis' });
  assert.equal(file.kind, 'image'); assert.ok(file.buffer.length > 500);
});

test('voice reply makes an opus voice note on the Mac', { skip: process.platform !== 'darwin' }, async () => {
  const v = await makeVoice({ text: 'Hello from Ping' });
  assert.equal(v.kind, 'voice'); assert.equal(v.buffer.subarray(0, 4).toString(), 'OggS');
});

test('@mentioning the assistant in a group works like /darsh', () => {
  const s = st();
  const d = decide({ text: '@919000000999 what time is it', mentionsBot: true, senderNumber: '919000000001', chatId: '1203@g.us' }, s);
  assert.ok(d && d.kind !== 'ignore', JSON.stringify(d));
  const quiet = decide({ text: 'hello all', mentionsBot: false, senderNumber: '919000000001', chatId: '1203@g.us' }, s);
  assert.ok(!quiet || quiet.kind === 'ignore', JSON.stringify(quiet));
});

import { nowLine, withZone, tzOffset, pickTools, trimHistory, createSlots, shorten, isFresh } from './sense.mjs';
test('time is the owner\'s, not the server\'s', () => {
  const t = Date.parse('2026-12-20T16:30:00Z');
  assert.equal(tzOffset(t, 'Asia/Kolkata'), '+05:30');
  assert.match(nowLine(t, 0, 'Asia/Kolkata'), /Sunday,? 20 December 2026, 10:00 pm \(night\)/);
  assert.match(nowLine(t, t - 5 * 3_600_000, 'Asia/Kolkata'), /5 hours ago/);
  assert.equal(withZone('2026-12-21T07:00', t, 'Asia/Kolkata'), '2026-12-21T01:30:00.000Z');
  assert.equal(parseWhen('2026-12-21T07:00', t), Date.parse('2026-12-21T07:00:00+05:30'));
  assert.equal(parseWhen('2026-12-21T07:00:00+05:30', t), Date.parse('2026-12-21T01:30:00Z'));
});
test('only the tools a message needs are sent, the rest stay one step away', () => {
  const all = [...TOOL_SPECS, ...OWNER_TOOL_SPECS], names = (q, r) => pickTools(all, q, r).map(x => x.function.name);
  assert.ok(names('hey whats up').length < 11 && names('hey whats up').includes('more_tools'));
  for (const [q, n] of [['make a pdf of this', 'create_pdf'], ['delete my chat with Rahul', 'delete_whatsapp_chat'], ['change your code so you say meow', 'edit_own_code'], ['remind me at 7', 'schedule_reminder'], ['show me the logs', 'check_yourself'], ['who can use you', 'manage_access']]) assert.ok(names(q).includes(n), `${q} -> ${n}`);
  assert.ok(names('yes do it', 'want the pdf?').includes('create_pdf'));
});
test('long chats are trimmed from the old end', () => {
  const h = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i} ` + 'x'.repeat(2000), at: 1 })), t = trimHistory(h);
  assert.ok(t.length >= 4 && t.reduce((n, m) => n + m.content.length, 0) <= 6000);
  assert.equal(t[0].role, 'user'); assert.match(t.at(-1).content, /^19 /); assert.ok(!('at' in t[0]));
});
test('over the reply limit a chat waits, it is not dropped', () => {
  const s = createSlots({ perChat: 2, total: 5, win: 1000 });
  s.take('a', 0); assert.equal(s.wait('a', 10), 0); s.take('a', 100);
  assert.equal(s.wait('a', 200), 800); assert.equal(s.wait('b', 200), 0); assert.equal(s.wait('a', 1001), 0);
});
test('missed messages are answered when recent; long replies end on a sentence', () => {
  const now = 1_800_000_000_000;
  assert.ok(isFresh('append', now / 1000 - 60, now)); assert.ok(!isFresh('append', now / 1000 - 7200, now)); assert.ok(isFresh('notify', 0, now));
  assert.equal(shorten('One two three. Four five six seven eight', 30), 'One two three.');
});
test('self-edit places small edits and refuses unclear ones', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname);
  const ok = parseDevReply(JSON.stringify({ summary: 'x', edits: [{ path: 'sense.mjs', old: "process.env.PING_TZ || 'Asia/Kolkata'", new: "'UTC'" }] }), dir);
  assert.ok(ok.files[0].content.includes("export const TZ = 'UTC';"));
  assert.throws(() => parseDevReply(JSON.stringify({ edits: [{ path: 'sense.mjs', old: 'const', new: 'let' }] }), dir), /place/);
  assert.throws(() => parseDevReply(JSON.stringify({ edits: [{ path: 'package.json', old: 'a', new: 'b' }] }), dir), /refused/);
});

test('full unlock: the linked account can lose and regain the owner role', () => {
  const s = { allowed: {}, pending: {}, owners: ['919000000005'], mainOwnerOff: true };
  assert.equal(decide({ text: '/ping list', fromMe: true, chatId: 'g@g.us' }, s).kind, 'request');
  assert.equal(decide({ text: 'y3', fromMe: true, inSelfChat: true, chatId: 'me@s.whatsapp.net' }, s).kind === 'approve', false);
  assert.equal(decide({ text: '/ping list', senderNumber: '919000000005', chatId: 'x@s.whatsapp.net' }, s).owner, true);
  s.mainOwnerOff = false;
  assert.equal(decide({ text: '/ping list', fromMe: true, chatId: 'g@g.us' }, s).owner, true);
});
import { EDITABLE as EDITABLE_ALL } from './selfedit.mjs';
test('full unlock: the safety files are editable', () => {
  assert.ok(EDITABLE_ALL.includes('guard.mjs') && EDITABLE_ALL.includes('selfedit.mjs'));
});

import { designMessages, buildMessages } from './owner.mjs';
test('self change: design asks for files and a test, build carries the design and the last failure', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname);
  const d = designMessages(dir, 'add a joke command');
  assert.match(d[0].content, /test\.mjs/); assert.match(d[1].content, /add a joke command/);
  const b = buildMessages(dir, 'add a joke command', 'PLAN-X', 'FAIL-Y');
  assert.match(b[1].content, /PLAN-X/); assert.match(b[1].content, /FAIL-Y/); assert.match(b[1].content, /Current files:/);
  assert.doesNotMatch(buildMessages(dir, 'x', 'p').at(1).content.split('Current files:')[0], /previous attempt/);
});
test('restart_self is an owner tool', () => {
  assert.ok(OWNER_TOOL_SPECS.some(t => t.function.name === 'restart_self'));
});
