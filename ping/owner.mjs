// Owner-only powers: reminders, scheduled messages, and self-editing. Pure helpers live here;
// ping.mjs wires them to WhatsApp. Nothing here is ever offered to non-owners.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { newId, markDeleted } from './sync-state.mjs';

export const OWNER_TOOL_SPECS = [
  { type: 'function', function: {
      name: 'schedule_reminder', description: "Remind the owner later by WhatsApp message in their own chat.",
      parameters: { type: 'object', properties: {
        when: { type: 'string', description: 'Exact local date-time, ISO 8601 with offset, e.g. 2026-12-02T07:00:00+05:30' },
        text: { type: 'string', description: 'What to remind them about' } }, required: ['when', 'text'] } } },
  { type: 'function', function: {
      name: 'schedule_message', description: 'Send a WhatsApp message from the owner at a later time. The owner must confirm it first.',
      parameters: { type: 'object', properties: {
        when: { type: 'string', description: 'Exact local date-time, ISO 8601 with offset' },
        to: { type: 'string', description: '"this_chat" for the chat the owner is typing in, a saved contact name, or a phone number with country code' },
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
      name: 'manage_access', description: 'Allow or remove a person, list who can use the assistant, or pause/resume it for others.',
      parameters: { type: 'object', properties: {
        action: { type: 'string', enum: ['allow', 'remove', 'list', 'pause', 'resume', 'make_owner'] },
        who: { type: 'string', description: 'Phone number with country code or saved name (for allow/remove/make_owner)' } }, required: ['action'] } } },
  { type: 'function', function: {
      name: 'undo_last_change', description: 'Undo the most recent change the assistant made to its own code.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'list_waiting', description: 'List items waiting for the owner to approve.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'list_scheduled', description: 'List upcoming reminders and scheduled messages.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: {
      name: 'cancel_scheduled', description: 'Cancel a reminder or scheduled message by its number.',
      parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] } } },
];

export const OWNER_NOTE = () => `\n\nOwner mode. Current local time: ${new Date().toString()}. ` +
  `For reminders, alarms or "message X at <time>", call schedule_reminder or schedule_message with an exact ISO time. ` +
  `You cannot ring the phone or make calls; a reminder message is the alarm. ` +
  `To message someone by name they must be saved (save_contact); if the name is unknown, ask for their number. ` +
  `You CAN change your own code and behaviour: when the owner asks for that, call edit_own_code. ` +
  `The owner only knows the /darsh trigger: understand plain requests like "approve 12", "who can use you", "pause", "add Rahul". ` +
  `If they just say /darsh or ask what you can do, list your abilities in a few short lines. Keep confirmations to one line.`;

const fmt = (ms) => new Date(ms).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Validate a time string; returns ms or throws a short reason. */
export function parseWhen(when, now = Date.now()) {
  const t = Date.parse(when);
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
export function takeDue(state, now = Date.now(), isMine = () => true, wasSent = () => false, graceMs = 120_000) {
  const fire = [], skipped = [];
  for (const j of state.jobs || []) {
    if (j.status !== 'active' || j.at > now) continue;
    if (!isMine(j)) {
      if (wasSent(j)) { j.status = 'done'; continue; }          // the other machine handled it
      if (now - j.at < graceMs) continue;                       // give it time
    }
    j.status = 'done';
    if (j.type === 'message' && now - j.at > 30 * 60_000) skipped.push(j); else fire.push(j);
  }
  for (const j of state.jobs || []) if (j.status === 'done' && now - j.at >= 86_400_000) markDeleted(state, 'job', j.id);
  state.jobs = (state.jobs || []).filter(j => j.status !== 'done' || now - j.at < 86_400_000);
  return { fire, skipped };
}

export { fmt };

// ---------------- self-editing ----------------
export const EDITABLE = ['ping.mjs', 'rules.mjs', 'tools.mjs', 'owner.mjs', 'personality.md', 'test.mjs'];

export function devMessages(dir, instruction) {
  const files = EDITABLE.map(f => `=== FILE: ${f} ===\n${fs.readFileSync(path.join(dir, f), 'utf8')}`).join('\n\n');
  return [
    { role: 'system', content:
      'You edit the source of a WhatsApp assistant (Node.js ESM, Baileys). Make the smallest change that does what the owner asks. ' +
      'Never weaken the privacy rule (only messages starting with /darsh are read), the owner-only checks, or the approval flow. ' +
      'Never add code that sends data to new hosts. Keep tests passing; add a test if it fits. Never use the em dash character. ' +
      'Reply with ONLY a JSON object: {"summary": "one or two plain sentences", "files": [{"path": "<one of the given files>", "content": "<full new file content>"}]}. ' +
      'Include only files you changed.' },
    { role: 'user', content: `Change requested: ${instruction}\n\nCurrent files:\n\n${files}` },
  ];
}

export function parseDevReply(text) {
  const m = String(text).match(/\{[\s\S]*\}$/m) || String(text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('the model did not return a change');
  const j = JSON.parse(m[0]);
  if (!Array.isArray(j.files) || !j.files.length) throw new Error('no files changed');
  for (const f of j.files) if (!EDITABLE.includes(f.path) || typeof f.content !== 'string') throw new Error(`refused to edit ${f.path}`);
  return { summary: String(j.summary || 'Code change'), files: j.files };
}

const git = (dir, ...a) => execFileSync('git', ['-c', 'user.name=Ping', '-c', 'user.email=ping@localhost', ...a], { cwd: dir, encoding: 'utf8' });

/** Write files, run checks + tests. On failure restore everything. Returns { ok, detail }. */
export function applyDev(dir, change, node = process.execPath) {
  for (const f of change.files) fs.writeFileSync(path.join(dir, f.path), f.content);
  try {
    for (const f of EDITABLE.filter(f => f.endsWith('.mjs'))) execFileSync(node, ['--check', f], { cwd: dir, stdio: 'pipe' });
    execFileSync(node, ['--test', 'test.mjs'], { cwd: dir, stdio: 'pipe', timeout: 120_000 });
  } catch (e) {
    git(dir, 'checkout', '--', '.');
    const out = String(e.stdout || e.stderr || e.message).split('\n').filter(l => /fail|Error|error/.test(l)).slice(0, 3).join(' | ');
    return { ok: false, detail: out || 'checks failed' };
  }
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', `dev: ${change.summary}`.slice(0, 120));
  return { ok: true, detail: git(dir, 'log', '--oneline', '-1').trim() };
}

/** Revert the latest self-edit (only commits made by self-editing). */
export function undoLastDev(dir, node = process.execPath) {
  const last = git(dir, 'log', '-1', '--format=%s').trim();
  if (!last.startsWith('dev:')) return { ok: false, detail: 'the last change was not one I made' };
  git(dir, 'revert', '--no-edit', 'HEAD');
  try { execFileSync(node, ['--test', 'test.mjs'], { cwd: dir, stdio: 'pipe', timeout: 120_000 }); }
  catch { git(dir, 'reset', '--hard', 'HEAD~1'); return { ok: false, detail: 'tests failed after undo, kept the change' }; }
  return { ok: true, detail: `undid "${last.slice(5, 80)}"` };
}

export function diffStat(dir, change) {
  return change.files.map(f => {
    const old = fs.existsSync(path.join(dir, f.path)) ? fs.readFileSync(path.join(dir, f.path), 'utf8').split('\n').length : 0;
    return `${f.path} (${old} → ${f.content.split('\n').length} lines)`;
  }).join(', ');
}
