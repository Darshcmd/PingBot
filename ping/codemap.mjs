// Ping's map of its own code: what each file is for, its functions and tools with line numbers.
// Rebuilt from the files themselves, so it is never out of date. Used when Ping plans a change to itself.
import fs from 'node:fs';
import path from 'node:path';

const ROLES = {
  'ping.mjs': 'main loop: WhatsApp connection, privacy gate, ask() tool loop, deliver/send, approvals, self-change start',
  'rules.mjs': 'who may talk to Ping and how messages are read (decide, triggers, help text)',
  'guard.mjs': 'safety: secret scrubbing, unproven-claim check, send limits',
  'owner.mjs': 'owner-only tools, reading own code, the design/build prompts for self changes',
  'selfedit.mjs': 'applying a self change: editable files, backups, tests, rollback',
  'tools.mjs': 'core tools: files, PDFs, images, memory facts, speech to text',
  'web.mjs': 'web search, reading pages, weather',
  'extras.mjs': 'polls, UPI requests, voice replies',
  'connectors.mjs': 'papers, arXiv, GitHub read, Notion, Airtable',
  'sense.mjs': 'context: time, mood, what is going on',
  'v2.mjs': 'v2 pure helpers: mentions, cron, notes, receipts, roles, leak guard, chat log, tool specs',
  'v2rt.mjs': 'v2 runtime: tool handlers, 20 s clock (reminders, wake-ups, sensors), background jobs, ambient mode, dream mode',
  'v2plus.mjs': 'everyday tools: calculator, currency, news, lists, expenses, games, memes, videos, mail, away mode',
  'stickers.mjs': 'sticker studio: cut-out, white border, captions, animated, 7TV emotes, pack label',
  'codemap.mjs': 'this map',
  'selfpub.mjs': 'publishing a verified self change to GitHub',
};

/** One file's outline: exports, top-level functions and tool names, each with its line. */
export function outline(src) {
  const out = [];
  src.split('\n').forEach((l, i) => {
    const n = i + 1;
    let m;
    if ((m = l.match(/^export (?:async )?function (\w+)/))) out.push(`${m[1]}():${n}`);
    else if ((m = l.match(/^export (?:const|class|let) (\w+)/))) out.push(`${m[1]}:${n}`);
    else if ((m = l.match(/^(?:async )?function (\w+)/))) out.push(`${m[1]}():${n}`);
    else if ((m = l.match(/^\s+(?:async )?function (\w+)\(/))) out.push(`${m[1]}():${n}`);
    else if ((m = l.match(/^\s*fn\('(\w+)'/)) || (m = l.match(/^\s+name: '(\w+)', description/))) out.push(`tool ${m[1]}:${n}`);
    else if ((m = l.match(/^\s+case '(\w+)': [{t]/))) out.push(`handles ${m[1]}:${n}`);
  });
  return out;
}

export function buildCodeMap(dir, files) {
  const list = (files || fs.readdirSync(dir).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'test.mjs')).filter(f => fs.existsSync(path.join(dir, f)));
  return list.map(f => {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    return `## ${f} (${src.split('\n').length} lines): ${ROLES[f] || ''}\n${outline(src).join(', ')}`;
  }).join('\n').slice(0, 14000);
}
