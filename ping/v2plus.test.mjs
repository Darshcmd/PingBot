import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from './v2plus.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

test('calc is exact and refuses code', () => {
  assert.equal(p.calc('15% of 2400'), 360);
  assert.equal(p.calc('2^10 + sqrt(16)'), 1028);
  assert.throws(() => p.calc('process.exit()'));
  assert.throws(() => p.calc('constructor'));
});
test('settle uses the fewest transfers', () => {
  const r = p.settle([{ payer: 'A', amount: 300, among: ['A', 'B', 'C'] }, { payer: 'B', amount: 60, among: ['A', 'B', 'C'] }]);
  assert.deepEqual(r.transfers, [{ from: 'C', to: 'A', amount: 120 }, { from: 'B', to: 'A', amount: 60 }]);
});
test('countdown and yearly dates', () => {
  const now = new Date(2026, 11, 28);
  assert.equal(p.daysUntil('2027-01-01', now), 4);
  assert.equal(p.daysUntil('12-25', now), 362);
  assert.equal(p.daysUntil('12-28', now), 0);
});
test('habit streak counts back from today or yesterday', () => {
  assert.equal(p.streak(['2026-12-26', '2026-12-27', '2026-12-28'], '2026-12-28'), 3);
  assert.equal(p.streak(['2026-12-26', '2026-12-27'], '2026-12-28'), 2);
  assert.equal(p.streak(['2026-12-25'], '2026-12-28'), 0);
});
test('random fun with a fixed seed', () => {
  const r = () => 0.1;
  assert.equal(p.randomFun({ kind: 'coin' }, r), 'Heads');
  assert.equal(p.randomFun({ kind: 'dice', dice: '2d6' }, r), '1 + 1 = 2');
  assert.match(p.randomFun({ kind: 'teams', options: ['a', 'b', 'c', 'd'], count: 2 }, r), /Team 1: .*\nTeam 2: /);
  assert.throws(() => p.randomFun({ kind: 'pick', options: [] }));
});
test('rss titles and trivia poll', () => {
  assert.deepEqual(p.rssTitles('<item><title><![CDATA[A &amp; B]]></title></item><item><title>C</title></item>'), ['A & B', 'C']);
  const q = p.triviaPoll({ question: 'Q%3F', correct_answer: 'Yes', incorrect_answers: ['No', 'Maybe', 'Never'] });
  assert.equal(q.question, 'Q?'); assert.equal(q.options.length, 4); assert.ok(q.options.includes('Yes'));
});
test('meme svg escapes text', () => assert.ok(!p.memeSvg(500, 500, '<script>', 'a&b').includes('<script>')));
test('away replies once per person per 12 h, 20 a day', () => {
  const now = Date.now(), aw = { on: true, sent: { 1: now - 3600e3 } };
  assert.equal(p.awayAllowed(aw, '1', now), false);
  assert.equal(p.awayAllowed(aw, '2', now), true);
  assert.equal(p.awayAllowed({ on: true, day: new Date(now).toISOString().slice(0, 10), count: 20 }, '3', now), false);
  assert.equal(p.awayAllowed({ on: false }, '3', now), false);
});
test('no tool name clashes', async () => {
  const v = await import('./v2.mjs'), names = [...v.V2_TOOL_SPECS, ...v.V2_OWNER_SPECS].map(t => t.function.name);
  for (const n of p.PLUS_NAMES) assert.ok(!names.includes(n), n);
});
test('chat log recent window', async () => {
  const { ChatLog } = await import('./v2.mjs'), f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-')), 'c.db'), l = new ChatLog(f);
  await l.add('g', 1000, 'A', 'old'); await l.add('g', 5000, 'B', 'new'); await l.add('h', 5000, 'C', 'other');
  assert.deepEqual((await l.recent('g', 2000)).map(r => r.text), ['new']);
});

test('guard trusts the new tools', async () => {
  const { unprovenClaim } = await import('./guard.mjs');
  assert.equal(unprovenClaim('Done, reminder set for 7pm', new Set(['remind'])), '');
  assert.equal(unprovenClaim("I've saved it", new Set(['note'])), '');
  assert.notEqual(unprovenClaim('Reminder set!', new Set()), '');
});
test('repeat gap check', async () => {
  const v = await import('./v2.mjs');
  assert.ok(v.cronMinGap('* * * * *', Date.UTC(2026, 0, 1)) < 60);
  assert.ok(v.cronMinGap('0 8 * * *', Date.UTC(2026, 0, 1)) >= 60);
});
test('leak guard survives a restart', async () => {
  const v = await import('./v2.mjs'), f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lk-')), 'leak.json');
  const a = new v.LeakGuard(f); a.addPrivate('my salary at the new company is ninety thousand rupees a month before tax');
  clearTimeout(a.timer); a.timer = null; fs.writeFileSync(f, JSON.stringify([...a.priv]));
  const raw = fs.readFileSync(f, 'utf8'); assert.ok(!raw.includes('salary'));
  assert.ok(new v.LeakGuard(f).check('fyi my salary at the new company is ninety thousand rupees a month before tax'));
});
test('random members uses names, not ids', async () => {
  const P = p.installPlus({ state: () => ({}), save() {}, groupMembers: async () => ['919000000001@s.whatsapp.net', '919000000002@s.whatsapp.net'], peopleOf: () => [{ number: '919000000001', name: 'Rahul' }] });
  const r = await P.tool('random', { kind: 'order', options: ['members'] }, { chatId: 'x@g.us' }, false);
  assert.match(r.note, /Rahul/); assert.match(r.note, /~0002/); assert.doesNotMatch(r.note, /ined/);
});
test('quiet actions become a reaction', async () => {
  const { quietDone } = await import('./v2.mjs');
  assert.equal(quietDone(new Set(['delete_whatsapp_message']), 'Deleted it.'), '✅');
  assert.equal(quietDone(new Set(['react_message']), 'Reacted!'), 'none');
  assert.equal(quietDone(new Set(['list']), 'shopping:\n1. milk'), '');
  assert.equal(quietDone(new Set(['delete_whatsapp_message', 'web_search']), 'ok'), '');
  assert.equal(quietDone(new Set(), 'hi'), '');
});
test('sticker studio: cut-out, border, pack label', async () => {
  const st = await import('./stickers.mjs'), sharp = (await import('sharp')).default;
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#fafafa"/><circle cx="200" cy="200" r="110" fill="#e33"/></svg>');
  const w = await st.staticSticker(await sharp(svg).png().toBuffer(), { caption: 'hi' });
  const m = await sharp(w).metadata(), px = await sharp(w).raw().toBuffer();
  assert.equal(m.width, 512); assert.equal(px[3], 0);                   // corner is see-through
  assert.ok(w.length < st.MAX_STATIC); assert.ok(w.includes(Buffer.from('sticker-pack-name')));
  const anim = await sharp(svg).gif().toBuffer();
  assert.ok((await st.animatedSticker(anim)).includes(Buffer.from('PingBot')));
});
test('code map knows files, functions and tools', async () => {
  const { buildCodeMap } = await import('./codemap.mjs');
  const m = buildCodeMap('.', ['v2plus.mjs', 'stickers.mjs']);
  assert.match(m, /## v2plus\.mjs \(\d+ lines\): everyday tools/); assert.match(m, /tool calculate:\d+/); assert.match(m, /staticSticker\(\):\d+/);
});
test('publish refuses secrets and pushes clean files', async () => {
  const { secretProblem, publish } = await import('./selfpub.mjs');
  assert.equal(secretProblem('const k = "sk-' + 'Qx7Lm2Np9Rt4Vw8Yz3Bc6Df' + '"'), 'an API key');
  assert.equal(secretProblem('call 9198' + '12345678'), 'a phone number');
  assert.equal(secretProblem('x.cloudapp' + '.azure.com'), 'a server address');
  assert.equal(secretProblem("fetch('http://127.0.0.1:3001') at 1766000000000 for 919000000001"), '');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-')); fs.writeFileSync(path.join(d, 'a.mjs'), 'ok');
  const calls = [], f = async (u, o = {}) => { calls.push(o.method || 'GET'); return { ok: true, json: async () => o.method ? { commit: { html_url: 'https://github.com/x/commit/1' } } : { sha: 'abc' } }; };
  assert.deepEqual(await publish(d, ['a.mjs'], 'test', 't', 'x/y', f), { ok: true, url: 'https://github.com/x/commit/1' });
  assert.deepEqual(calls, ['GET', 'PUT']);
  fs.writeFileSync(path.join(d, 'b.mjs'), 'ghp_' + 'Qx7Lm2Np9Rt4Vw8Yz3Bc6Df5Gh');
  assert.equal((await publish(d, ['b.mjs'], 'x', 't', 'x/y', f)).ok, false);
});
test('json digest filters rows', async () => {
  const { jsonDigest } = await import('./web.mjs');
  const d = jsonDigest('t.json', { tracker: [['Salesforce', 'open'], ['NXP', 'unclear']] }, 'nxp');
  assert.match(d, /2 rows, 1 match "nxp"/); assert.match(d, /NXP/); assert.doesNotMatch(d, /Salesforce/);
});
test('spots pages that need a browser', async () => {
  const { looksEmpty } = await import('./web.mjs');
  assert.ok(looksEmpty('Internship tracker Loading…')); assert.ok(!looksEmpty('word '.repeat(200)));
});
