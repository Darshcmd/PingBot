// Owner-only powers: reminders, scheduled messages, and self-editing. Pure helpers live here;
// ping.mjs wires them to WhatsApp. Nothing here is ever offered to non-owners.
import { buildCodeMap } from './codemap.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { newId, markDeleted } from './sync-state.mjs';
import { digits } from './rules.mjs';
import { TZ, withZone } from './sense.mjs';
import { EDITABLE } from './selfedit.mjs';

export const OWNER_TOOL_SPECS = [
  { type: 'function', function: {
      name: 'use_browser', description: "Use the owner's shared live browser to do something on websites: open pages, search, compare, fill in forms. Only when the owner asks for browsing that web_search or read_webpage cannot do. Pass the whole goal in the owner's words. It returns the result, or a question to pass on. If it asks for approval, tell the owner exactly how to reply (/ping yes or /ping no).",
      parameters: { type: 'object', properties: { goal: { type: 'string' } }, required: ['goal'] } } },
  { type: 'function', function: {
      name: 'schedule_reminder', description: "Remind the owner later by WhatsApp message in their own chat.",
      parameters: { type: 'object', properties: {
        when: { type: 'string', description: 'Exact local date-time, e.g. 2026-12-02T07:00 (the owner\'s own time zone)' },
        text: { type: 'string', description: 'What to remind them about' },
        every_minutes: { type: 'number', description: 'Only for a repeating reminder: repeat every this many minutes (15 to 10080, e.g. 1440 = daily). Leave out for one time.' } }, required: ['when', 'text'] } } },
  { type: 'function', function: {
      name: 'schedule_message', description: 'Send a WhatsApp message from the owner at a later time. The owner must confirm it first.',
      parameters: { type: 'object', properties: {
        when: { type: 'string', description: 'Exact local date-time, e.g. 2026-12-02T07:00' },
        to: { type: 'string', description: '"#me" for the owner\'s own chat, "this_chat" for the chat the owner is typing in, a saved contact name, or a phone number with country code. Logs, reports, and assistant activity info can only go to #me.' },
        text: { type: 'string', description: 'The exact message to send' } }, required: ['when', 'to', 'text'] } } },
  { type: 'function', function: {
      name: 'save_contact', description: 'Save a name and phone number so messages can be scheduled by name.',
      parameters: { type: 'object', properties: { name: { type: 'string' }, number: { type: 'string', description: 'Phone number with country code' } }, required: ['name', 'number'] } } },
  { type: 'function', function: {
      name: 'edit_own_code', description: "Change this assistant's own behaviour or code (owner request). The change is tested and applied automatically; it rolls back if tests fail.",
      parameters: { type: 'object', properties: { instruction: { type: 'string', description: 'What to change, in plain words' } }, required: ['instruction'] } } },
  { type: 'function', function: {
      name: 'decide_request', description: 'Approve or decline a waiting item by its number (access request, scheduled message or code change).',
      parameters: { type: 'object', properties: { id: { type: 'number' }, approve: { type: 'boolean' } }, required: ['id', 'approve'] } } },
  { type: 'function', function: {
      name: 'manage_access', description: 'remove_main_owner takes the owner role away from the linked WhatsApp account itself (only when the owner explicitly asks; other owners keep theirs); restore_main_owner gives it back (only another owner can ask, since the linked account is no longer an owner). Allow or remove a person, list who can use the assistant, or pause/resume it for others. bypass lets an approved person talk to the assistant in their own chat without /ping (no owner powers). Prefer bypass over make_owner when the owner just wants someone to skip /ping.',
      parameters: { type: 'object', properties: {
        action: { type: 'string', enum: ['allow', 'remove', 'list', 'pause', 'resume', 'make_owner', 'bypass', 'remove_main_owner', 'restore_main_owner'] },
        who: { type: 'string', description: 'Phone number with country code or saved name (for allow/remove/make_owner)' } }, required: ['action'] } } },
  { type: 'function', function: {
      name: 'restart_self', description: 'Restart the assistant (owner request), for example to load new code or clear a stuck state. Back in about 30 seconds.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'undo_last_change', description: 'Undo the most recent change the assistant made to its own code.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'list_waiting', description: 'List items waiting for the owner to approve.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'list_scheduled', description: 'List upcoming reminders and scheduled messages.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'change_scheduled', description: 'Move or reword an existing reminder.',
      parameters: { type: 'object', properties: { id: { type: 'number' }, when: { type: 'string', description: 'New exact local date-time' }, text: { type: 'string' } }, required: ['id'] } } },
  { type: 'function', function: { name: 'check_yourself', description: 'Your own live status: WhatsApp connection, recent events and errors, usage today, your code changes.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'read_own_code', description: 'Read your own source code. No file: a map of every file with its functions and tools (line numbers). With search: the matching lines. With file + from: 120 lines.',
      parameters: { type: 'object', properties: { file: { type: 'string' }, search: { type: 'string' }, from: { type: 'number', description: 'First line to show' } } } } },
  { type: 'function', function: {
      name: 'cancel_scheduled', description: 'Cancel a reminder or scheduled message by its number.',
      parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] } } },
  { type: 'function', function: {
      name: 'read_whatsapp_chat', description: 'Read the recent messages of one WhatsApp chat, only when the owner explicitly asks to read or check a chat. Fetches them on demand (nothing is stored in bulk) and files them into one Orchestra chat for that contact.',
      parameters: { type: 'object', properties: {
        chat: { type: 'string', description: 'Who: a saved contact name, a person\'s name as shown in WhatsApp, a phone number, or "this" for the current chat' },
        count: { type: 'number', description: 'How many recent messages, 10 to 100 (default 40)' } }, required: ['chat'] } } },
  { type: 'function', function: {
      name: 'delete_whatsapp_message', description: 'Delete one specific WhatsApp message (not the whole chat). Only when the owner explicitly asks. Own messages can be deleted for everyone; anyone else\'s only for the owner ("for me"). First call without confirmed to see which message was found and ask the owner; call again with confirmed=true only after a clear yes.',
      parameters: { type: 'object', properties: {
        target: { type: 'string', description: 'Which message: "quoted" (owner replied to it), "last", "me" (owner\'s last message), "assistant" (your last message), or a sender name' },
        chat: { type: 'string', description: 'Which chat: "this" (default) or a contact name / number' },
        scope: { type: 'string', enum: ['everyone', 'me'], description: '"everyone" (only works for the owner\'s or your own messages) or "me" (hide it just for the owner)' },
        confirmed: { type: 'boolean', description: 'true only after the owner explicitly confirmed' } }, required: ['target'] } } },
  { type: 'function', function: {
      name: 'delete_whatsapp_chat', description: 'Delete a whole chat in WhatsApp (only in WhatsApp, never in Orchestra). Only when the owner explicitly asks. First tell the owner which chat you found and ask them to confirm; call again with confirmed=true only after they clearly say yes.',
      parameters: { type: 'object', properties: {
        chat: { type: 'string', description: 'Who: contact name, WhatsApp name, or phone number' },
        confirmed: { type: 'boolean', description: 'true only after the owner explicitly confirmed this deletion' } }, required: ['chat'] } } },
  { type: 'function', function: {
      name: 'react_message', description: 'Add an emoji reaction to a specific message in the current chat (or "" to remove). Use when the owner asks to react to a message.',
      parameters: { type: 'object', properties: {
        emoji: { type: 'string', description: 'Single emoji to react with, e.g. "👍", or "" to remove a reaction' },
        target: { type: 'string', description: 'Which message: "quoted" (if owner replied to a message), "current" (this /ping message), "last" (most recent message), "me" (owner\'s last message), "assistant" (your last message), or sender name/number' } }, required: ['emoji'] } } },
];

export const OWNER_NOTE = () => `\n\nOwner mode: you are talking to Darsh. ` +
  `Reminders and "message X at <time>": schedule_reminder or schedule_message with the owner's local time. You can't ring the phone; a reminder message is the alarm. Anything already scheduled is listed at the top of their message: to move or reword one use change_scheduled once, don't cancel and recreate. ` +
  `To message someone by name they must be saved; if unknown, ask for the number. Logs and activity only ever go to Darsh. ` +
  `Asked for logs, status, usage, errors or why something went wrong: call check_yourself and explain it in plain words. ` +
  `You can read your own code (read_own_code) and change it (edit_own_code) when Darsh asks. ` +
  `Understand plain requests like "approve 12", "who can use you", "pause", "add Rahul". Just /ping or "what can you do": a few short lines.`;

const fmt = (ms) => new Date(ms).toLocaleString('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const LOG_HEADER_RE = /^\s*(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\s+\S+|\[(?:INFO|WARN|WARNING|ERROR|DEBUG|TRACE|LOG|AUDIT)\]|at\s+\S+\s+\((?:file:\/\/|\/|[^)]+\.m?js:\d+)|\*?(?:log|logs|report|reports|activity|audit)\*?\s*:|\*(?:Scheduled message|Request)\s+#\d+\*|Skipped scheduled message #\d+|Allowed:|Can use the assistant:|Changed:|Change #\d+ (?:applied|failed)|Change not applied|Making queued change #\d+)/im;
const LOG_PHRASE_RE = /\b(?:(?:activity|assistant|bot|system|server|app|application|error|debug|audit|access|chat|message|session|sync|gateway|console|process|runtime)\s+(?:logs?|reports?|activity|summary|summaries|history|metrics|stats|status|trace|dump)|(?:daily|weekly|hourly|status|usage|diagnostic|health|incident|security|delivery)\s+reports?|log\s+file|logfile|log\s+output|log\s+entries?|recent\s+logs?|error\s+logs?|assistant(?:'s)?\s+(?:activity|activities|logs?|reports?|status|usage|stats|metrics|history|errors?|queue|jobs?|state)|pending\s+requests?|waiting\s+for\s+approval|allowed\s+users?|can\s+use\s+the\s+assistant|scheduled\s+(?:jobs?|messages?|reminders?)\s+list|dev\s+queue|queued\s+change|self[- ]?edit)\b/i;
const ACTIVITY_COUNT_RE = /\b\d+\s+(?:messages?|requests?|reminders?|jobs?)\s+(?:handled|answered|replied|sent|received|processed|fired|skipped|blocked)\b/i;
const REPORT_INTRO_RE = /\bhere(?:'s| is)\s+(?:the|a|your|my)\s+(?:log|logs|report|activity(?:\s+(?:info|report|summary|log))?|status\s+(?:report|update))\b/i;
const INTERNAL_FILE_RE = /\b(?:state\.json|sent-ids\.json|knowledge\.json|auth\/creds\.json|ping\.mjs|owner\.mjs|rules\.mjs|tools\.mjs|sync-state\.mjs)\b/i;
const LOG_FILENAME_RE = /(?:\.(?:log|logs)$|(?:^|[-_. ])(?:activity|assistant|bot|system|error|debug|audit|status|usage|sync)[-_.]?(?:log|logs|report|reports|activity|summary)(?:\.|$))/i;

/** True when `to` refers to the owner's own #me account rather than a contact or group. */
export function isSelfTarget(to, selfIds = []) {
  const raw = String(to || '').trim();
  if (!raw) return false;
  if (/^(self|me|#me)$/i.test(raw)) return true;
  if (raw.endsWith('@g.us')) return false;
  const d = digits(raw);
  if (!d) return false;
  const own = (Array.isArray(selfIds) ? selfIds : [selfIds]).map(digits).filter(Boolean);
  return own.includes(d);
}

/** True when text or filename looks like a log, report, or assistant activity info. */
export function isLogOrReport(text, fileName = '') {
  const f = String(fileName || '').trim();
  if (f && LOG_FILENAME_RE.test(f)) return true;
  const s = String(text || '');
  if (!s.trim()) return false;
  return LOG_HEADER_RE.test(s) || LOG_PHRASE_RE.test(s) || ACTIVITY_COUNT_RE.test(s) || REPORT_INTRO_RE.test(s) || INTERNAL_FILE_RE.test(s);
}

/** Safeguard: prevent sending logs, reports, or assistant activity info to anyone except #me. */
export function guardOutgoingSend({ to, text, fileName = '', selfIds = [] } = {}) {
  if (isSelfTarget(to, selfIds)) return { allowed: true, blocked: false };
  if (isLogOrReport(text, fileName)) {
    return { allowed: false, blocked: true, reason: 'logs, reports, and assistant activity info can only be sent to #me' };
  }
  return { allowed: true, blocked: false };
}

/** Pick the target WAMessageKey to react to from recent chat entries (no message text is stored). */
export function findReactionTarget(recent = [], { target, currentMsgId, currentKey, quoted, contacts = {}, allowed = {} } = {}) {
  const t = String(target || '').trim();
  if (/^(the\s+)?current(\s+message)?$/i.test(t)) {
    return recent.find(e => e?.key?.id === currentMsgId)?.key || currentKey || null;
  }
  const list = recent.filter(e => e?.key?.id && e.key.id !== currentMsgId);
  const findById = (id) => list.find(e => e.key.id === id)?.key || null;

  if (!t || /^(the\s+)?(quoted|this|that|replied|reply)(\s+message)?$/i.test(t)) {
    if (quoted?.stanzaId) return findById(quoted.stanzaId) || quoted.key;
    if (!t) return list.at(-1)?.key || null;
    return null;
  }
  if (/^(the\s+)?(last|latest|recent|previous|above)(\s+message)?$/i.test(t)) return list.at(-1)?.key || null;
  if (/^(the\s+)?(me|my|mine|self|owner)(['’]s)?(\s+(last\s+)?message)?$/i.test(t)) {
    return [...list].reverse().find(e => e.fromMe && !e.isAssistant)?.key || null;
  }
  if (/^(you|your|assistant|bot)(['’]s)?(\s+(last\s+)?message)?$/i.test(t)) {
    return [...list].reverse().find(e => e.isAssistant)?.key || null;
  }

  const q = t
    .replace(/^(the\s+)?((last|latest|recent)\s+)?(message\s+)?from\s+/i, '')
    .replace(/['’]s(\s+(last\s+)?message)?$/i, '')
    .replace(/\s+(last\s+)?message$/i, '')
    .trim()
    .toLowerCase();
  if (!q) return list.at(-1)?.key || null;
  const knownNums = new Set();
  for (const [name, num] of Object.entries(contacts)) {
    const d = String(num).replace(/\D/g, '');
    if (d && (name.toLowerCase() === q || name.toLowerCase().includes(q))) knownNums.add(d);
  }
  for (const [num, v] of Object.entries(allowed)) {
    const d = String(num).replace(/\D/g, '');
    if (d && v?.name && (v.name.toLowerCase() === q || v.name.toLowerCase().includes(q))) knownNums.add(d);
  }
  const qDigits = q.replace(/\D/g, '');
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.senderNumber && knownNums.has(e.senderNumber)) return e.key;
    if (qDigits.length >= 6 && e.senderNumber && e.senderNumber.endsWith(qDigits)) return e.key;
    if (e.senderName && e.senderName.toLowerCase().includes(q)) return e.key;
  }
  return null;
}

/** Validate a time string; returns ms or throws a short reason. */
export function parseWhen(when, now = Date.now()) {
  const t = Date.parse(withZone(when, now));
  if (Number.isNaN(t)) throw new Error('could not read that time');
  if (t < now - 60_000) throw new Error('that time is in the past');
  if (t > now + 366 * 86_400_000) throw new Error('that is more than a year away');
  return t;
}

export function addJob(state, job, instance = 1) {
  state.jobs ||= [];
  const id = newId(state, instance);
  state.jobs.push({ id, created: Date.now(), ...job });
  return id;
}

export function describeJobs(state) {
  const js = (state.jobs || []).filter(j => j.status !== 'done').sort((a, b) => a.at - b.at);
  if (!js.length) return 'Nothing scheduled.';
  return js.map(j => `#${j.id} ${fmt(j.at)} · ${j.type === 'reminder' ? 'remind you' : 'to ' + j.toLabel}: ${j.text}${j.status === 'awaiting' ? ' (waiting for your y)' : ''}`).join('\n');
}

/**
 * Jobs to fire now; marks them done. Messages more than 30 min late are skipped, not sent.
 * Two machines: a job is fired at once by the machine that created it (isMine); the other one
 * waits `graceMs` and fires only if it never saw the first one send it (wasSent).
 */
export function takeDue(state, now = Date.now(), isMine = () => true, wasSent = () => false, graceMs = 120_000, selfIds = []) {
  const fire = [], skipped = [], blocked = [];
  for (const j of state.jobs || []) {
    if (j.status !== 'active' || j.at > now) continue;
    if (!isMine(j)) {
      if (wasSent(j)) { j.status = 'done'; continue; }          // the other machine handled it
      if (now - j.at < graceMs) continue;                       // give it time
    }
    j.status = 'done';
    if (j.type === 'message' && guardOutgoingSend({ to: j.to, text: j.text, selfIds }).blocked) {
      j.blocked = true;
      blocked.push(j);
    } else if (j.type === 'message' && now - j.at > 30 * 60_000) skipped.push(j);
    else fire.push(j);
  }
  for (const j of state.jobs || []) if (j.status === 'done' && now - j.at >= 86_400_000) markDeleted(state, 'job', j.id);
  state.jobs = (state.jobs || []).filter(j => j.status !== 'done' || now - j.at < 86_400_000);
  return { fire, skipped, blocked };
}

export { fmt, EDITABLE };

// ---------------- self-editing ----------------
/** Ping's own source, for the owner only. Keys and state live in other files that are never listed here. */
export function readOwnCode(dir, { file, search, from } = {}) {
  const names = [...new Set([...EDITABLE, 'guard.mjs', 'selfedit.mjs'])].filter(f => fs.existsSync(path.join(dir, f)));
  const lines = f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
  if (file && !names.includes(file)) return `No such file. Files: ${names.join(', ')}`;
  if (search) {
    const q = String(search).toLowerCase(), hits = (file ? [file] : names).flatMap(f => lines(f).map((l, i) => [f, i + 1, l]).filter(([, , l]) => l.toLowerCase().includes(q)));
    return hits.slice(0, 30).map(([f, n, l]) => `${f}:${n} ${l.trim().slice(0, 200)}`).join('\n') || 'No matching lines.';
  }
  if (!file) return 'Map of your code (file: what it does, then function/tool:line). Read a file with file + from.\n' + buildCodeMap(dir, names.filter(f => f.endsWith('.mjs')));
  const all = lines(file), a = Math.max(1, Number(from) || 1);
  return `${file}, lines ${a} to ${Math.min(all.length, a + 119)} of ${all.length}:\n` + all.slice(a - 1, a + 119).map(l => l.slice(0, 300)).join('\n').slice(0, 8000);
}

/** Step 1 of a self change: a short design, written before any code. */
export function designMessages(dir, instruction) {
  const list = EDITABLE.map(f => `${f} (${fs.readFileSync(path.join(dir, f), 'utf8').split('\n').length} lines)`).join(', ');
  return [
    { role: 'system', content: 'You plan a change to the source of a WhatsApp assistant (Node.js ESM): yourself. Files: ' + list + '.\nMap of the code:\n' + buildCodeMap(dir, EDITABLE.filter(f => f.endsWith('.mjs'))) + '\n' +
      'Reply in plain text, at most 8 short lines: what will change, which files, and which test in test.mjs will prove it works. No code. Never use the em dash character.' },
    { role: 'user', content: `Change requested: ${instruction}` },
  ];
}

/** Step 2: the code. A design and the last failure (if any) are passed in so a retry can fix it. */
export function buildMessages(dir, instruction, design, lastFailure) {
  const m = devMessages(dir, instruction);
  m[1].content = `Change requested: ${instruction}\n\nDesign to follow:\n${design}\n\nAlways add or update a test in test.mjs that proves the change.` +
    (lastFailure ? `\n\nYour previous attempt failed the checks with: ${lastFailure}\nFix that this time.` : '') + m[1].content.slice(m[1].content.indexOf('\n\nCurrent files:'));
  return m;
}

export function devMessages(dir, instruction) {
  const files = EDITABLE.map(f => `=== FILE: ${f} ===\n${fs.readFileSync(path.join(dir, f), 'utf8')}`).join('\n\n');
  return [
    { role: 'system', content:
      'You edit the source of a WhatsApp assistant (Node.js ESM, Baileys). Make the smallest change that does what the owner asks. ' +
      'The owner has fully unlocked you: you may change any listed file, including guard.mjs, selfedit.mjs, the privacy rule (only messages starting with /ping or /darsh are read), owner checks and approvals, but only exactly as the owner asks. ' +
      'Never add code that sends data to new hosts. Keep tests passing; add a test if it fits. Never use the em dash character. ' +
      'Never touch how keys are hidden or how changes are tested. ' +
      'Reply with ONLY a JSON object: {"summary": "one or two plain sentences", "edits": [{"path": "<one of the given files>", "old": "<exact text that occurs once in that file>", "new": "<replacement>"}]}. ' +
      'Keep each "old" short but unique, copied exactly. To add a new test, replace the last test with itself plus the new one.' },
    { role: 'user', content: `Change requested: ${instruction}\n\nCurrent files:\n\n${files}` },
  ];
}

export function parseDevReply(text, dir) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('the model did not return a change');
  const j = JSON.parse(m[0]), now = new Map();
  for (const f of j.files || []) { if (typeof f.content !== 'string') throw new Error('a file had no content'); now.set(f.path, f.content); }
  for (const p of [...now.keys(), ...(j.edits || []).map(e => e.path)]) if (!EDITABLE.includes(p)) throw new Error(`refused to edit ${p}`);
  for (const e of j.edits || []) {
    const cur = now.get(e.path) ?? fs.readFileSync(path.join(dir, e.path), 'utf8');
    if (!e.old || cur.split(e.old).length !== 2) throw new Error(`could not place an edit in ${e.path}, try wording the change differently`);
    now.set(e.path, cur.split(e.old).join(String(e.new ?? '')));
  }
  if (!now.size) throw new Error('no files changed');
  return { summary: String(j.summary || 'Code change'), files: [...now].map(([p, content]) => ({ path: p, content })) };
}

export function diffStat(dir, change) {
  return change.files.map(f => {
    const old = fs.existsSync(path.join(dir, f.path)) ? fs.readFileSync(path.join(dir, f.path), 'utf8').split('\n').length : 0;
    return `${f.path} (${old} → ${f.content.split('\n').length} lines)`;
  }).join(', ');
}
