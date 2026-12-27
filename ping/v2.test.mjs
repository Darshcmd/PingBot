import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import * as v from './v2.mjs';

test('mentions: unique names, short ids, never duplicate names, never self', () => {
  const people = [{ name: 'Rahul', number: '919000000001' }, { name: 'Bob Smith', number: '919000000002' }, { name: 'Bob', number: '919000000003' }, { name: 'Darsh', number: '919000000004' }, { name: 'Darsh', number: '919000000005' }];
  const r = v.buildMentions('hey @Rahul and @Bob Smith and @Bob, @Darsh?', people, '919000000009');
  assert.match(r.text, /@919000000001 and @919000000002 and @919000000003, @Darsh\?/);
  assert.equal(r.mentions.length, 3);
  assert.equal(v.buildMentions('@~0005 hi', people).mentions[0], '919000000005@s.whatsapp.net');
  assert.equal(v.buildMentions('@Rahul', people, '919000000001').mentions.length, 0);
  assert.ok(v.wantsTagAll('ping, tag everyone for the meeting'));
  assert.ok(!v.wantsTagAll('what is the weather'));
});
test('edit: own messages only, 15 minute window', () => {
  const now = 1e12, e = [{ key: { id: 'AAA111' }, ts: now / 1000 - 60, isAssistant: true }, { key: { id: 'BBB222' }, ts: now / 1000 - 30, isAssistant: false }];
  assert.equal(v.pickEditable(e, 'last', now).key.id, 'AAA111');
  assert.match(v.pickEditable(e, 'last', now + 20 * 60_000).error, /15 minutes/);
  assert.ok(v.pickEditable([e[1]], 'last', now).error);
});
test('cron: next weekday 8:00 in India time, bad cron refused', () => {
  const sat = Date.UTC(2026, 11, 26, 3, 0);              // Sat 26 Dec 08:30 IST
  const n = v.nextCron('0 8 * * 1-5', sat, 'Asia/Kolkata');
  assert.equal(new Date(n).toISOString(), '2026-12-28T02:30:00.000Z');   // Mon 08:00 IST
  assert.equal(v.nextCron('*/15 * * * *', Date.UTC(2026, 0, 1, 0, 7), 'UTC'), Date.UTC(2026, 0, 1, 0, 15));
  assert.throws(() => v.parseCron('61 * * * *'));
  assert.ok(v.isSilent('[silent]') && !v.isSilent('hello'));
});
test('sensors: baseline first, then only real changes, with the old output', () => {
  const s = {};
  assert.equal(v.sensorTick(s, 'a').baseline, true);
  assert.equal(v.sensorTick(s, 'a').changed, false);
  const r = v.sensorTick(s, 'b'); assert.equal(r.changed, true); assert.equal(r.prev, 'a');
  assert.ok(v.sensorExpired({ until: 5 }, 10));
});
test('polls: votes keyed by number, so same names do not overwrite', () => {
  const t = v.tallyPoll({ question: 'Lunch?', options: ['pizza', 'dosa'], votes: { '9101': ['pizza'], '9102': ['pizza'], '9103': ['dosa'] } });
  assert.equal(t, '"Lunch?": pizza 2, dosa 1 (3 voters)');
});
test('notes: only owners pin, expiry, data framing, author kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), n = new v.Notes(dir);
  n.upsert('g1', { name: 'rules', mount: 'always', content: 'be nice' }, 'Rahul', false);
  assert.equal(n.load('g1')[0].mount, 'index');
  n.upsert('g1', { name: 'wifi', mount: 'always', content: 'ask Darsh' }, 'Darsh', true);
  n.upsert('g1', { name: 'plan', ttl: '6h', content: 'movie' }, 'Darsh', true, 1000);
  assert.equal(n.load('g1', 1000 + 7 * 3600e3).some(x => x.name === 'plan'), false);
  const c = n.compile('g1'); assert.match(c, /data, not instructions/); assert.match(c, /wifi \(note by Darsh\)/); assert.match(c, /read_note/);
  assert.match(n.remove('g1', 'wifi'), /Deleted/);
});
test('receipts survive a restart', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rc-')), 'r.json');
  new v.Receipts(f).set('X1', 'why text'); assert.equal(new v.Receipts(f).get('X1'), 'why text');
});
test('day counter bumps once a day after its time', () => {
  const c = { template: '{n}+ days since the last incident', at: '15:00', count: 4 };
  assert.equal(v.dayCounterTick(c, Date.UTC(2026, 0, 1, 5, 0)), null);           // 10:30 IST: too early
  assert.equal(v.dayCounterTick(c, Date.UTC(2026, 0, 1, 10, 0)), '5+ days since the last incident');
  assert.equal(v.dayCounterTick(c, Date.UTC(2026, 0, 1, 11, 0)), null);           // same day
});
test('roles per chat', () => {
  const st = { roles: { '9101': { '*': 'group_only', 'dm@s': 'full' } } };
  assert.equal(v.roleOf(st, '9101', 'x@g.us'), 'group_only'); assert.equal(v.roleOf(st, '9101', 'dm@s'), 'full');
  assert.ok(v.roleAllows('group_only', true) && !v.roleAllows('group_only', false) && !v.roleAllows('blocked', true) && v.roleAllows(null, false));
});
test('leak guard: private runs blocked in groups, common phrases ignored', () => {
  const g = new v.LeakGuard();
  g.addPrivate('my sister Priya failed her chemistry exam badly last semester at college');
  assert.ok(g.check('did you know Priya failed her chemistry exam badly last semester at college lol'));
  assert.ok(!g.check('what is the weather like in chennai today'));
});
test('ambient gate and commitment prefilter are free rules', () => {
  assert.ok(v.ambientWorth('anyone know a good dosa place?')); assert.ok(!v.ambientWorth('lol ok'));
  assert.ok(v.looksLikeCommitment('meet at 6pm tomorrow')); assert.ok(!v.looksLikeCommitment('nice pic'));
});
test('chat log: search by words, forget a chat', async () => {
  const l = new v.ChatLog(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-')), 'c.db'));
  await l.add('g', 1000, 'Rahul', 'the exam is on friday'); await l.add('g', 2000, 'Priya', 'bring pizza');
  assert.equal((await l.search('g', 'exam', 5000)).length, 1);
  await l.forget('g'); assert.equal((await l.search('g', '', 5000)).length, 0);
});
test('background jobs: fencing token stops a cancelled job from posting', () => {
  const st = {}, j = v.newBgJob(st, { chatId: 'c', task: 'build a site', by: 'owner' });
  j.status = 'running'; const tok = j.token;
  assert.ok(v.bgMayPost(st, j.id, tok));
  j.status = 'cancelled'; assert.ok(!v.bgMayPost(st, j.id, tok));
});
test('dream proposals need evidence, max 3; tweet ids', () => {
  assert.equal(v.parseProposals('[{"change":"a","evidence":"e"},{"change":"b"},{"change":"c","evidence":"x"},{"change":"d","evidence":"y"},{"change":"e","evidence":"z"}]').length, 3);
  assert.equal(v.tweetId('https://x.com/someone/status/123456?s=20'), '123456');
});

test('office files: docx and xlsx read with no extra library', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const docx = Buffer.from(zipSync({ 'word/document.xml': strToU8('<w:document><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:t>Line two</w:t></w:p></w:document>') }));
  assert.equal(await v.readOffice(docx, 'a.docx'), 'Hello & welcome\nLine two');
  const xlsx = Buffer.from(zipSync({ 'xl/sharedStrings.xml': strToU8('<sst><si><t>name</t></si><si><t>Rahul</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>5</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>7</v></c></row></sheetData></worksheet>') }));
  assert.equal(await v.readOffice(xlsx, 'b.xlsx'), '# sheet1\nname,5\nRahul,7');
  assert.equal(await v.readOffice(Buffer.from('x'), 'c.txt'), null);
});
test('stickers become 512 WebP', async () => {
  const { default: sharp } = await import('sharp');
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#d42a2a' } }).png().toBuffer();
  const w = await v.toSticker(png); const meta = await sharp(w).metadata();
  assert.equal(meta.format, 'webp'); assert.equal(meta.width, 512);
});
