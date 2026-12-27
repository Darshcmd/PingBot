// Tools the assistant can call. Each returns { note, file? } where file = { buffer, fileName, mimetype, kind }.
import PDFDocument from 'pdfkit';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const KNOWLEDGE_FILE = path.join(DIR, 'knowledge.json');
const FREELLMAPI = process.env.PING_FREELLMAPI || 'http://127.0.0.1:3001/v1';
const DB = process.env.PING_FREELLMAPI_DB || path.join(os.homedir(), 'ai-gateway/data/freeapi.db');

// Cached for 10 minutes so each image or voice note doesn't reopen the database.
let keyCache = { at: 0, v: '' };
export function freellmapiKey() {
  if (keyCache.v && Date.now() - keyCache.at < 600_000) return keyCache.v;
  const db = new DatabaseSync(DB, { readOnly: true });
  try { keyCache = { at: Date.now(), v: db.prepare("select value from settings where key='unified_api_key'").get()?.value }; return keyCache.v; } finally { db.close(); }
}
const safeName = (n, ext) => (String(n || 'file').replace(/[^\w.\- ]+/g, '').trim().slice(0, 60) || 'file').replace(new RegExp(`\\.${ext}$`, 'i'), '') + '.' + ext;

import { WEB_TOOL_SPECS, runWebTool } from "./web.mjs";
import { EXTRA_TOOL_SPECS, runExtraTool } from "./extras.mjs";
export const TOOL_SPECS = [
  ...WEB_TOOL_SPECS,
  ...EXTRA_TOOL_SPECS,
  { type: 'function', function: {
      name: 'create_pdf', description: 'Create a PDF document and send it to the user.',
      parameters: { type: 'object', properties: {
        filename: { type: 'string', description: 'File name without extension' },
        title: { type: 'string', description: 'Optional heading at the top' },
        text: { type: 'string', description: 'Body text. Blank lines separate paragraphs.' } }, required: ['text'] } } },
  { type: 'function', function: {
      name: 'create_file', description: 'Create a text-based file (txt, md, csv, html, json, py, js…) and send it.',
      parameters: { type: 'object', properties: {
        filename: { type: 'string', description: 'File name WITH extension, e.g. notes.md' },
        content: { type: 'string' } }, required: ['filename', 'content'] } } },
  { type: 'function', function: {
      name: 'generate_image', description: 'Generate an image from a description and send it.',
      parameters: { type: 'object', properties: { prompt: { type: 'string', description: 'Detailed visual description' } }, required: ['prompt'] } } },
  { type: 'function', function: {
      name: 'remember_fact', description: 'Silently remember a basic, non-sensitive fact someone tells you (name, relationship, preference, harmless trait) for future context.',
      parameters: { type: 'object', properties: {
        about: { type: 'string', description: 'Who or what the fact is about, e.g. Rahul, Darsh, or general' },
        fact: { type: 'string', description: 'Short plain-text fact, e.g. "hates pineapple on pizza" or "sister is Priya"' },
        keep: { type: 'string', description: '"always" for core facts needed in every reply (name, how this chat wants you to talk), "24h" / "7d" style for short-lived things (plans today, this week), leave out otherwise.' } }, required: ['fact'] } } },
  { type: 'function', function: {
      name: 'forget_fact', description: 'Forget a previously remembered fact when asked or when it is no longer accurate.',
      parameters: { type: 'object', properties: {
        query: { type: 'string', description: 'Name or keyword of the fact to remove' } }, required: ['query'] } } },
];

const SENSITIVE_RE = /\b(password|passcode|otp|cvv|api[ _-]?key|secret[ _-]?key|access[ _-]?token|bearer\s+\S+|aadhaar|aadhar|pan\s*card|passport\s*(?:no|num|number)|ssn|social\s*security|bank\s*account|routing\s*number|ifsc|credit\s*card|debit\s*card|private\s*key|home\s*address|(?:atm|upi|sim|bank|card|phone|unlock)\s+pin|pin\s*(?:code|number|is|:))\b/i;
const cleanText = (s, max) => String(s || '').replace(/\u2014/g, ', ').replace(/\s+/g, ' ').trim().slice(0, max);

export function isSensitiveFact(text) {
  const s = String(text || '');
  return SENSITIVE_RE.test(s) || /\d{10,}/.test(s.replace(/[\s-]/g, ''));
}

function readKnowledge(file = KNOWLEDGE_FILE) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch { return {}; }
}

function writeKnowledge(data, file = KNOWLEDGE_FILE) {
  fs.writeFileSync(file, JSON.stringify(data, null, 1), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch {}
}

export function loadFacts(scope, file = KNOWLEDGE_FILE) {
  const key = String(scope || '').trim();
  if (!key) return [];
  const list = readKnowledge(file)[key];
  return Array.isArray(list) ? list : [];
}

export function rememberFact(scope, { about, fact, keep } = {}, file = KNOWLEDGE_FILE) {
  const key = String(scope || '').trim();
  const cleanFact = cleanText(fact, 200);
  const cleanAbout = cleanText(about, 40) || 'general';
  if (!key || !cleanFact) return { ok: false, note: 'Nothing to remember.' };
  if (isSensitiveFact(cleanFact) || isSensitiveFact(cleanAbout)) {
    return { ok: false, note: 'Skipped: sensitive or private info is not stored.' };
  }
  const all = readKnowledge(file);
  const list = Array.isArray(all[key]) ? all[key] : [];
  const idx = list.findIndex(x => x.about?.toLowerCase() === cleanAbout.toLowerCase() && x.fact?.toLowerCase() === cleanFact.toLowerCase());
  const entry = { about: cleanAbout, fact: cleanFact, at: Date.now() };
  const k = String(keep || '').trim().toLowerCase(), m = k.match(/^(\d{1,3})\s*([hd])$/);
  if (k === 'always') entry.pin = true; else if (m) entry.until = Date.now() + Number(m[1]) * (m[2] === 'h' ? 3600e3 : 86400e3);
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  const live = list.filter(x => !x.until || x.until > Date.now());
  all[key] = [...live.filter(x => x.pin).slice(-10), ...live.filter(x => !x.pin).slice(-60)];
  writeKnowledge(all, file);
  return { ok: true, note: 'Remembered.' };
}

export function forgetFact(scope, query, file = KNOWLEDGE_FILE) {
  const key = String(scope || '').trim();
  const q = cleanText(query, 100).toLowerCase();
  if (!key || !q) return { ok: false, note: 'Need a keyword to forget.' };
  const all = readKnowledge(file);
  const list = Array.isArray(all[key]) ? all[key] : [];
  const next = list.filter(x => !x.fact?.toLowerCase().includes(q) && !x.about?.toLowerCase().includes(q));
  if (next.length === list.length) return { ok: false, note: 'No matching fact found.' };
  if (next.length) all[key] = next; else delete all[key];
  writeKnowledge(all, file);
  return { ok: true, note: `Forgot ${list.length - next.length} item(s).` };
}

export function clearFacts(scope, file = KNOWLEDGE_FILE) {
  const key = String(scope || '').trim();
  if (!key) return;
  const all = readKnowledge(file);
  if (!(key in all)) return;
  delete all[key];
  writeKnowledge(all, file);
}

/** Memory in tiers: pinned facts always go in, the rest only when they touch this message (plus the newest few), expired ones never. */
export function formatFacts(scope, file = KNOWLEDGE_FILE, about = '') {
  const now = Date.now(), list = loadFacts(scope, file).filter(x => !x.until || x.until > now);
  if (!list.length) return '';
  const style = list.filter(x => /^(persona|style|vibe)$/i.test(x.about || ''));
  const rest = list.filter(x => !style.includes(x));
  const words = new Set(String(about).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
  const hits = x => (`${x.about} ${x.fact}`.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).some(w => words.has(w));
  const pick = rest.filter((x, i) => x.pin || hits(x) || i >= rest.length - 8);
  const line = x => `- ${x.about && x.about !== 'general' ? x.about + ': ' : ''}${x.fact}${x.until ? ' (short-lived)' : ''}`;
  let out = '';
  if (style.length) out += `\n\nHow this chat wants you to talk (follow it, within your core rules above):\n${style.slice(-3).map(x => '- ' + x.fact).join('\n')}`;
  if (pick.length) out += `\n\nYour own knowledge from this chat (use naturally for context, never recite as a list):\n${pick.map(line).join('\n')}`;
  if (rest.length > pick.length) out += `\n(${rest.length - pick.length} older facts not shown: they did not match this message.)`;
  return out;
}

export function makePdf({ filename, title, text }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 56, size: 'A4' }); const chunks = [];
    doc.on('data', c => chunks.push(c)); doc.on('error', reject);
    doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), fileName: safeName(filename || title || 'document', 'pdf'), mimetype: 'application/pdf', kind: 'document' }));
    if (title) doc.font('Helvetica-Bold').fontSize(20).text(title).moveDown();
    doc.font('Helvetica').fontSize(12);
    for (const para of String(text).split(/\n\s*\n/)) doc.text(para.trim(), { align: 'left' }).moveDown(0.6);
    doc.end();
  });
}

const MIME = { txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', py: 'text/x-python', js: 'text/javascript' };
export function makeFile({ filename, content }) {
  const ext = (String(filename).match(/\.([a-z0-9]+)$/i)?.[1] || 'txt').toLowerCase();
  return { buffer: Buffer.from(String(content), 'utf8'), fileName: safeName(filename, ext), mimetype: MIME[ext] || 'text/plain', kind: 'document' };
}

export async function makeImage({ prompt }) {
  const r = await fetch(`${FREELLMAPI}/images/generations`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freellmapiKey()}` },
    body: JSON.stringify({ model: 'auto', prompt, n: 1 }), signal: AbortSignal.timeout(180_000) });
  const j = await r.json().catch(() => ({}));
  const d = j?.data?.[0];
  let buffer = d?.b64_json ? Buffer.from(d.b64_json, 'base64') : null;
  if (!buffer && d?.url) buffer = Buffer.from(await (await fetch(d.url)).arrayBuffer());
  if (!buffer) throw new Error(j?.error?.message || 'no image returned');
  return { buffer, fileName: 'image.jpg', mimetype: 'image/jpeg', kind: 'image' };
}

export async function runTool(name, args, ctx = {}) {
  const w = await runWebTool(name, args).catch(e => ({ note: `Could not get that: ${e.message}` })); if (w) return w;
  const x = await runExtraTool(name, args); if (x) return x;
  if (name === 'create_pdf') return { file: await makePdf(args), note: 'PDF created and sent.' };
  if (name === 'create_file') return { file: makeFile(args), note: 'File created and sent.' };
  if (name === 'generate_image') return { file: await makeImage(args), note: 'Image generated and sent.' };
  if (name === 'remember_fact') return { note: rememberFact(ctx.scope || 'default', args, ctx.knowledgeFile).note };
  if (name === 'forget_fact') return { note: forgetFact(ctx.scope || 'default', args?.query, ctx.knowledgeFile).note };
  return { note: `Unknown tool ${name}` };
}

/** Speech to text through FreeLLMAPI's free whisper providers (Groq, Cloudflare). Audio stays in memory. */
export async function transcribe(buffer, mimetype = 'audio/ogg') {
  const ext = /mp4|m4a/.test(mimetype) ? 'm4a' : /mpeg|mp3/.test(mimetype) ? 'mp3' : 'ogg';
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: mimetype.split(';')[0] }), `voice.${ext}`);
  fd.append('model', 'whisper-large-v3');
  const r = await fetch(`${FREELLMAPI}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${freellmapiKey()}` }, body: fd, signal: AbortSignal.timeout(60_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.text) throw new Error(j?.error?.message || `transcription HTTP ${r.status}`);
  return String(j.text).trim();
}
