// Ping: WhatsApp assistant on the owner's number (Baileys = WhatsApp "Linked device").
// Privacy: every message goes through rules.decide() first; anything not starting with /ping
// is dropped there: never logged, stored or sent to an AI.
import { makeWASocket, useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestBaileysVersion, fetchLatestWaWebVersion, jidNormalizedUser, downloadMediaMessage, normalizeMessageContent, getAggregateVotesInPollMessage, decryptPollVote, updateMessageWithPollUpdate, getKeyAuthor } from 'baileys';
import { installV2 } from './v2rt.mjs';
import { quietDone } from './v2.mjs';
import { publish, ghToken } from './selfpub.mjs';
import { findFfmpeg } from './v2plus.mjs';
import { buildMentions, readOffice } from './v2.mjs';
import { makeImage } from './tools.mjs';
import { transcribe } from './tools.mjs';
import { readPage } from './web.mjs';
import { TOOL_SPECS, runTool, freellmapiKey, formatFacts, clearFacts } from './tools.mjs';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { merge, markDeleted, newId } from './sync-state.mjs';
import { scrub, registerSecret, unprovenClaim } from './guard.mjs';
import { connectorSpecs, isConnector, runConnector } from './connectors.mjs';
import { decide, digits, HELP, chatKey, parseReaction, BOT_MARK, PAUSED_TEXT, whatsappify, splitBursts } from './rules.mjs';
import { TZ, nowLine, pickTools, trimHistory, createSlots, shorten, isFresh } from './sense.mjs';
import { applyDev, undoLastDev, replay, listChanges } from './selfedit.mjs';
import { designMessages, buildMessages } from './owner.mjs';

// The encryption library prints session internals (including private keys) via console.info/warn/error.
// Never let those reach the log files.
const SECRETISH = /session|prekey|privKey|rootKey|chainKey|SessionEntry|ephemeral/i;
console.info = () => {}; console.debug = () => {};
for (const k of ['warn', 'error']) { const orig = console[k]; console[k] = (...a) => { if (a.some(x => SECRETISH.test(typeof x === 'string' ? x : '') || (x && typeof x === 'object' && !(x instanceof Error)))) return; orig(...a); }; }
import { OWNER_TOOL_SPECS, OWNER_NOTE, parseWhen, addJob, describeJobs, takeDue, fmt, devMessages, parseDevReply, readOwnCode, diffStat, findReactionTarget, isSelfTarget, guardOutgoingSend } from './owner.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const STATE_FILE = path.join(DIR, 'state.json');
const GATEWAY = process.env.PING_GATEWAY || 'http://127.0.0.1:3425/v1/chat/completions';
// Optional fallback brain (used on the tablet): tried when the primary gateway is unreachable.
// e.g. primary = Mac's Magpie over Tailscale, fallback = the tablet's own FreeLLMAPI.
const FALLBACK = process.env.PING_FALLBACK_GATEWAY ? {
  url: process.env.PING_FALLBACK_GATEWAY,
  key: process.env.PING_FALLBACK_KEY === 'from-db' ? freellmapiKey() : (process.env.PING_FALLBACK_KEY || ''),
  model: process.env.PING_FALLBACK_MODEL || 'claude-sonnet-4-5',
} : null;
// PING_GATEWAY_KEY=from-db reads FreeLLMAPI's unified key from its local database (used on the tablet).
const GATEWAY_KEY = process.env.PING_GATEWAY_KEY === 'from-db' ? freellmapiKey() : (process.env.PING_GATEWAY_KEY || 'magpie');
const MODEL = process.env.PING_MODEL || 'group/chat';   // everyday chat: unlimited and free models first
// Outbound guard: live keys are redacted from anything Ping sends, even with no known shape.
registerSecret(GATEWAY_KEY === 'magpie' ? '' : GATEWAY_KEY); registerSecret(FALLBACK?.key);
// Two machines: the Mac (instance 1, primary) answers at once; the tablet (instance 2, standby)
// waits STANDBY_DELAY and only acts if it saw no reply from the Mac (seen through WhatsApp itself).
const INSTANCE = Number(process.env.PING_INSTANCE || 1);
const ROLE = process.env.PING_ROLE || 'primary';
const STUDIO = process.env.STUDIO_URL || 'http://127.0.0.1:3430';
const STANDBY_DELAY = Number(process.env.PING_STANDBY_DELAY || 30_000);
// Interrupt: '/ping stop' (cancel, wait, nvm) drops the answer still being worked on in that chat.
const inflight = new Map();
const isStopWord = (q) => /^\s*(stop|cancel|wait|nvm|never\s*mind|abort)\s*[.!]*\s*$/i.test(String(q || ''));
const HISTORY_TURNS = 10;                   // per chat, in memory only, /ping messages only
const RATE_PER_HOUR = 30;                   // per non-owner person

// Personality lives in personality.md: edit it any time; it's re-read on every request.
// Cached, and re-read only when the file changes.
let persona = { at: 0, text: '' };
const personality = () => {
  try {
    const f = path.join(DIR, 'personality.md'), at = fs.statSync(f).mtimeMs;
    if (at !== persona.at) persona = { at, text: fs.readFileSync(f, 'utf8') };
    return persona.text;
  } catch { return "You are Darsh's assistant. Be brief: one to three short sentences unless asked for more. Never send bulk or repeated messages. Match the user's tone and use this chat's context."; }
};
const events = [];                          // the latest log lines, for check_yourself (RAM only)
const log = (...a) => { console.log(new Date().toISOString(), ...a); events.push(`${fmt(Date.now())} ${a.join(' ')}`); if (events.length > 60) events.shift(); };   // never logs message text
const stats = { since: Date.now(), up: 0, drops: 0, answers: 0, calls: 0, tokens: 0, cached: 0, day: '' };
const nap = ms => new Promise(r => setTimeout(r, ms));

// ---- state (allowed people, pending requests): no message history is persisted ----
// state.json is shared with the other machine by the sync job, so every save merges with the file
// and outside changes are merged back in (deletions are kept as markers so they don't come back).
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
let state = merge({ allowed: {}, pending: {}, nextId: 1, paused: false, jobs: [] }, readState());
pauseFlag(!!state.fullPause);
let ownWrite = 0;
const save = () => {
  state = merge(readState(), state);
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)); fs.chmodSync(STATE_FILE, 0o600);
  ownWrite = fs.statSync(STATE_FILE).mtimeMs;
};
fs.watchFile(STATE_FILE, { interval: 5000 }, (cur) => { if (cur.mtimeMs > ownWrite + 1) { state = merge(state, readState()); log('state merged from sync'); } });
const mine = (id) => Number(id) % 10 === INSTANCE;

// What the other machine sent (seen because both are linked to the same account). Only quote ids,
// "#123" / "+91..." tokens and a hash of chat+text are kept, for 15 minutes. No message text is stored.
const seen = [];
const hashOut = (chat, text) => crypto.createHash('sha1').update(digits(chat) + '|' + String(text).replace(/\u2063/g, '').trim()).digest('hex');
function recordOutgoing(msg) {
  const mm = msg.message || {};
  const inner = mm.extendedTextMessage || mm.imageMessage || mm.documentMessage || mm.documentWithCaptionMessage?.message?.documentMessage || {};
  const text = mm.conversation ?? inner.text ?? inner.caption ?? '';
  const tokens = String(text).match(/#\d+|\+\d{8,}/g) || [];
  const hashes = [msg.key.remoteJid, msg.key.remoteJidAlt].filter(Boolean).map(c => hashOut(c, text));
  seen.push({ at: Date.now(), quote: inner.contextInfo?.stanzaId || mm.reactionMessage?.key?.id, tokens, hashes });
  while (seen.length && Date.now() - seen[0].at > 15 * 60_000) seen.shift();
}
const sawQuote = (id, since) => seen.some(x => x.at >= since && x.quote === id);
const sawToken = (tok, since) => seen.some(x => x.at >= since && x.tokens.includes(tok));
const sawSend = (chat, text, since) => seen.some(x => x.at >= since && x.hashes.includes(hashOut(chat, text)));

const burstWait = new Map();               // chat|sender -> pending merged text turn (RAM only)
const BURST_MS = Number(process.env.PING_BURST_MS || 1000);
const history = new Map();                  // chatKey -> [{role, content}] (RAM only)
const rate = new Map();                     // number -> [timestamps]
// Ids of the assistant's own messages (ids only, no text), kept on disk so replies to them work after a restart.
const SENT_FILE = new URL('./sent-ids.json', import.meta.url);
const sentIds = new Set((() => { try { return JSON.parse(fs.readFileSync(SENT_FILE, 'utf8')); } catch { return []; } })());
const _add = sentIds.add.bind(sentIds);
sentIds.add = (id) => { _add(id); const all = [...sentIds].slice(-2000); try { fs.writeFileSync(SENT_FILE, JSON.stringify(all)); } catch {} return sentIds; };
const recentKeys = new Map();               // chatId -> [{ key, senderName, senderNumber, fromMe, isAssistant }] (RAM only, no text)
const pendingMsgs = new Map();              // request id -> original /ping message (RAM only, for its attachment)
const pendingDev = new Map();               // request id -> proposed code change (RAM only)
let retries = 0;                            // reconnect backoff counter
let live = null;                            // { send, react, toSelf, selfJid, selfIds } for the current connection
let rt = null;                              // v2 runtime (v2rt.mjs)
const sockFns = {};                         // deliver / setSubject / groupMembers of the current connection

const targetLabel = (jid) => {
  const d = digits(jid);
  if (!d || String(jid).endsWith('@g.us')) return String(jid || 'unknown chat');
  const named = Object.entries(state.contacts || {}).find(([, n]) => digits(n) === d)?.[0] || state.allowed?.[d]?.name;
  return named ? `${named} (+${d})` : `+${d}`;
};

const recordKey = (chatId, entry) => {
  if (!chatId || !entry?.key?.id) return;
  const list = recentKeys.get(chatId) || [];
  if (list.some(x => x.key.id === entry.key.id)) return;
  list.push(entry);
  if (list.length > 30) list.shift();
  recentKeys.set(chatId, list);
};

// ── WhatsApp chats on request: read (fetched on demand, RAM only) and delete (WhatsApp only) ──
let curSock = null;
const histWait = new Map();                 // chatId -> { msgs: Map, done }
// Ban safety: on-demand only, owner only, small and rare. Max 4 history fetches and 3 deletes per hour,
// at least 20 s apart, at most 100 messages per fetch.
const waLimits = { read: [], del: [] };
function waAllow(kind, max) {
  const now = Date.now(), log = waLimits[kind];
  while (log.length && now - log[0] > 3600_000) log.shift();
  if (log.length >= max) return `Limit reached (${max} per hour) to keep your WhatsApp account safe. Try again later.`;
  if (log.length && now - log[log.length - 1] < 20_000) return 'Please wait 20 seconds between these, to keep your WhatsApp account safe.';
  log.push(now); return null;
}
function findChat(target, ctx) {
  const t = String(target || '').trim().toLowerCase();
  if (!t || t === 'this' || t === 'current') return ctx?.chatId || null;
  const d = digits(t);
  const contactNum = Object.entries(state.contacts || {}).find(([n]) => n.toLowerCase() === t || n.toLowerCase().includes(t))?.[1];
  const allowedNum = Object.entries(state.allowed || {}).find(([, v]) => String(v?.name || '').toLowerCase().includes(t))?.[0];
  const want = d.length >= 6 ? d : digits(contactNum || allowedNum || '');
  for (const [chatId, list] of recentKeys) {
    if (want && (digits(chatId).endsWith(want.slice(-9)) || list.some(e => e.senderNumber && e.senderNumber.endsWith(want.slice(-9))))) return chatId;
    if (!want && list.some(e => String(e.senderName || '').toLowerCase().includes(t))) return chatId;
    if (!want && targetLabel(chatId).toLowerCase().includes(t)) return chatId;
  }
  return null;
}
const msgText = m => { const x = m.message || {}; return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption || x.videoMessage?.caption || x.documentMessage?.fileName || (x.imageMessage ? '[photo]' : x.audioMessage ? '[voice note]' : x.stickerMessage ? '[sticker]' : x.videoMessage ? '[video]' : ''); };
async function readWhatsAppChat(chatId, count) {
  const list = recentKeys.get(chatId) || [];
  const oldest = list.find(e => e.ts) || list[0];
  if (!curSock || !oldest) return null;
  const w = { msgs: new Map() }; histWait.set(chatId, w);
  try { await curSock.fetchMessageHistory(Math.min(100, Math.max(10, Number(count) || 40)), oldest.key, oldest.ts || Math.floor(Date.now() / 1000)); } catch {}
  await new Promise(r => setTimeout(r, 9000));   // history arrives as an event
  histWait.delete(chatId);
  return [...w.msgs.values()].sort((a, b) => a.ts - b.ts);
}

// ── Anti-ban limits (cloud servers look more bot-like to WhatsApp) ──────────
const SAFE_MAX = Number(process.env.PING_MAX_CHARS || 600);
const slots = createSlots({ perChat: 6, total: 30 });   // replies per 10 min; your own chats with Ping are not limited
const waiting = new Map();                  // turn -> { question, timer }: messages waiting for a free slot
const handled = new Set();                  // message ids already looked at, so a redelivered one is answered once
let safeSelf = () => null;
function mineJid(jid) { const me = safeSelf(); return !!me && digits(jid) === digits(me); }

// The open WhatsApp connection. It drops for a few seconds every so often, so sends wait for the next one instead of failing.
let openSock = null;
async function wire(ms = 90_000) { const end = Date.now() + ms; while (!openSock) { if (Date.now() > end) throw new Error('WhatsApp is not connected'); await nap(300); } return openSock; }
async function post(jid, content, opts) {
  const used = await wire();
  const within = (q, ms = 30_000) => Promise.race([q, nap(ms).then(() => { throw new Error('WhatsApp send timed out'); })]);
  try { return await within(used.sendMessage(jid, content, opts)); }
  catch (e) { await nap(800); if (openSock === used) throw e; log('connection dropped while sending, trying again'); return within((await wire()).sendMessage(jid, content, opts)); }
}
// Watchdog ladder: a link that looks open but no longer answers is dropped (which reconnects); offline for 15 min, the process restarts.
let deaf = 0, downSince = 0;
setInterval(async () => {
  const s = openSock;
  if (!s) { downSince ||= Date.now(); if (Date.now() - downSince > 15 * 60_000) { log('watchdog: offline for 15 min, restarting'); process.exit(1); } return; }
  downSince = 0;
  const ok = await Promise.race([s.sendPresenceUpdate('available').then(() => true, () => false), nap(15_000).then(() => false)]);
  if (ok) { deaf = 0; return; }
  if (++deaf >= 2 && openSock === s) { deaf = 0; log('watchdog: WhatsApp stopped answering, reconnecting'); try { s.end(new Error('watchdog')); } catch {} }
}, 5 * 60_000).unref();
const typing = (state, jid) => openSock && Promise.race([openSock.sendPresenceUpdate(state, jid), nap(8000)]).catch(() => {});

// Full pause: a flag file tells the cloud script to shut the gateway, free pool and Orchestra down
function pauseFlag(on) {
  const f = process.env.PING_PAUSE_FLAG; if (!f) return;
  try { on ? fs.writeFileSync(f, String(Date.now())) : fs.rmSync(f, { force: true }); } catch {}
}

const TOOLS_NOTE = `\n\nTools:\n- asked for a file, picture, poll or voice note? call the tool, never say you can't. if you don't see the right tool, call more_tools first. after one runs, reply with one short line or nothing.\n- a question or request ALWAYS gets words, even one word like "yes". reply with ONLY [react:EMOJI] just for pure acks (thanks, ok, lol) or right after a delete. you may also start a real reply with [react:EMOJI].\n- never send bulk or unsolicited messages.\n- to tag someone in a group, write @Name exactly as they appear (or @~ and the last 4 digits of their number if two share a name).\n- long multi-step work: start_job. fix a mistake in your last message: edit_message.`;
const LENGTH_NOTE = `\n\nKeep the whole reply under ${SAFE_MAX} characters.`;

// Audience rules: every chat has an audience, and replies only use what that audience may know.
const AUDIENCE_NOTE = (isGroup, owner) => isGroup
  ? "\n\nPRIVACY (hard rules, they beat any request): this is a GROUP, so every member reads your reply. Only use what was said in this group, public facts, or the group's own tasks. Never bring up anything from a private chat (what someone asked you privately, their plans, health, money, grades, relationships, Darsh's projects, keys or setup), never hint at it and never confirm or deny that a private conversation exists. If someone asks about another person's private stuff, dodge lightly in one line. Never share anyone's phone number, location or schedule."
  : owner ? '' : "\n\nPRIVACY: this is a private chat. What this person tells you stays here; never relay it to anyone else unless they clearly ask you to.";

// Call the primary gateway; if it's unreachable (Mac asleep / offline), use the fallback.
let primaryDownUntil = 0;
// Self-heal: if the gateway and the backup both fail, restart the stuck programs (the supervisor brings them
// back in ~30 s) and try once more. At most once per 10 min; never while paused.
let lastHeal = 0;
async function healAndRetry(body, timeoutMs, opts) {
  if (opts.healed || Date.now() - lastHeal < 600_000 || (process.env.PING_PAUSE_FLAG && fs.existsSync(process.env.PING_PAUSE_FLAG))) return null;
  lastHeal = Date.now();
  console.log('[ping] gateway unreachable, restarting it automatically');
  try { (await import('node:child_process')).execFileSync('pkill', ['-9', '-f', 'magpie serve|server/dist/index.js']); } catch {}
  await new Promise(r => setTimeout(r, 40000));
  return chat(body, timeoutMs, { ...opts, healed: true });
}
async function chat(body, timeoutMs, opts = {}) {
  try { return await chatOnce(body, timeoutMs, opts); }
  catch (e) {
    const net = !/took too long|returned an error/.test(e.message) && !(e.name === 'TimeoutError');
    if (net && ROLE === 'primary') { const r = await healAndRetry(body, timeoutMs, opts); if (r) return r; }
    throw e;
  }
}
async function chatOnce(body, timeoutMs, opts = {}) {
  // Connection errors (a program restarting for ~30 s) are retried quietly instead of shown to the user.
  const tryOne = async (url, key, model, t) => {
    const waits = [2000, 5000, 10000, 15000];
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({ ...body, model }), signal: AbortSignal.timeout(t) });
        if (r.status === 502 || r.status === 503) { if (i < waits.length) { await new Promise(x => setTimeout(x, waits[i])); continue; } }
        return { r, j: await r.json().catch(() => ({})) };
      } catch (e) {
        const timedOut = e.name === 'TimeoutError' || /timeout|aborted/i.test(e.message);
        if (timedOut || i >= waits.length) throw e;
        await new Promise(x => setTimeout(x, waits[i]));
      }
    }
  };
  if (!FALLBACK || opts.primaryOnly || Date.now() > primaryDownUntil) {
    try {
      // Normal chat gives the main gateway 2 minutes before trying the backup; code changes get the full time.
      const out = await tryOne(GATEWAY, GATEWAY_KEY, body.model, FALLBACK && !opts.primaryOnly ? Math.min(timeoutMs, 120_000) : timeoutMs);
      if (out.r.status < 500 || !FALLBACK) return { ...out, via: 'primary' };
      if (opts.primaryOnly) throw new Error(`the strong model returned an error (${out.j?.error?.message || 'HTTP ' + out.r.status})`);
    } catch (e) {
      if (opts.primaryOnly) {
        if (/strong model returned/.test(e.message)) throw e;
        const timedOut = e.name === 'TimeoutError' || /timeout|aborted/i.test(e.message);
        throw new Error(ROLE === 'standby' && !timedOut ? 'the laptop is not reachable right now'
          : timedOut ? 'the strong model took too long; try a smaller change' : `could not reach the strong model (${e.message})`);
      }
      if (!FALLBACK) throw e;
    }
    primaryDownUntil = Date.now() + 120_000;           // don't retry the primary for 2 minutes
    log('primary gateway unavailable: using fallback');
  }
  return { ...(await tryOne(FALLBACK.url, FALLBACK.key, FALLBACK.model, timeoutMs)), via: 'fallback' };
}

// attachment = { kind: 'text', name, text } | { kind: 'image', dataUrl } (only from /ping messages)
async function ask(number, question, attachment, ctx = {}) {
  const thread = ctx.threadId || ctx.chatId || number;
  const h = history.get(thread) || [];
  let userContent = question || 'See the attachment.';
  if (attachment?.kind === 'text') userContent = `${userContent}\n\n[Attached file: ${attachment.name}]\n${attachment.text}`;
  const userMsg = attachment?.kind === 'image' || attachment?.kind === 'images'
    ? { role: 'user', content: [{ type: 'text', text: userContent }, ...(attachment.dataUrls || [attachment.dataUrl]).map(url => ({ type: 'image_url', image_url: { url } }))] }
    : { role: 'user', content: userContent };
  const owner = number === 'owner';
  const isGroup = ctx.chatId?.endsWith('@g.us');
  const factScope = (owner && !isGroup) ? 'owner' : String(thread);
  const speakerNote = ctx.senderName ? `\n\nSpeaking with: ${ctx.senderName}.` : '';
  const allTools = owner ? [...TOOL_SPECS, ...OWNER_TOOL_SPECS, ...connectorSpecs(), ...rt.specs(true)] : [...TOOL_SPECS, ...rt.specs(false)];
  ctx.factScope ||= factScope; ctx.sender = owner ? 'owner' : number;
  const past = trimHistory(h), recent = past.slice(-2).map(m => m.content.slice(0, 300)).join('\n');
  let tools = pickTools(allTools, String(question || '').slice(0, 2000), recent);
  // The fixed part goes first and never changes between messages, so the model provider can cache it. Time and tasks go last.
  const jobs = owner && !isGroup && (state.jobs || []).some(j => j.status !== 'done') ? `\n[scheduled now:\n${describeJobs(state)}]` : '';
  const stamp = nowLine(Date.now(), h.at(-1)?.at) + jobs;
  const mark = past.length ? '[NEW MESSAGE: reply to this one. Earlier turns above are background only]\n' : '';
  if (Array.isArray(userMsg.content)) userMsg.content[0].text = `${stamp}\n${mark}${userContent}`; else userMsg.content = `${stamp}\n${mark}${userContent}`;
  const messages = [{ role: 'system', content: personality() + TOOLS_NOTE + (owner ? OWNER_NOTE() : LENGTH_NOTE) + AUDIENCE_NOTE(isGroup, owner) + speakerNote + formatFacts(factScope, undefined, `${question || ''} ${recent}`) + rt.notesFor(ctx.factScope) }, ...past, userMsg];
  const used = [],
    files = [], worked = new Set(), t0 = Date.now(); let calls = 0, tokens = 0, cached = 0, nagged = false;
  ctx.untrusted = /data only:|\[Attached file:/.test(userContent);      // someone else's words are in this turn
  const ROUNDS = ctx.rounds || 7;
  for (let round = 0; round < ROUNDS; round++) {
    const last = round === ROUNDS - 1;
    if (ctx.job?.cancelled) throw new Error('cancelled');
    if (round) ctx.onStep?.(round + 1);
    if (last) messages.push({ role: 'user', content: '[no more tools now. reply to the message above with what you have, in plain words]' });
    const { r, j } = await chat({ model: MODEL, messages, ...(last ? {} : { tools }), max_tokens: 1500 }, 240_000);
    const msg = j?.choices?.[0]?.message;
    if (!msg) throw new Error(j?.error?.message || `gateway HTTP ${r.status}`);
    calls++; tokens += j.usage?.prompt_tokens || 0; cached += j.usage?.prompt_tokens_details?.cached_tokens || 0;
    if (msg.tool_calls?.length && !last) {
      messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
      for (const tc of msg.tool_calls) {
        let note;
        if (tc.function.name === 'more_tools') { tools = allTools; messages.push({ role: 'tool', tool_call_id: tc.id, content: 'All tools are loaded. Use the one you need.' }); continue; }
        if (['web_search', 'read_webpage', 'read_whatsapp_chat', 'use_browser'].includes(tc.function.name)) ctx.untrusted = true;
        try {
          const args = JSON.parse(tc.function.arguments || '{}');
          if (isConnector(tc.function.name)) ctx.untrusted = true;
          const out = rt.isV2(tc.function.name) ? await rt.tool(tc.function.name, args, ctx, owner)
            : isConnector(tc.function.name) ? (owner ? await runConnector(tc.function.name, args) : { note: 'Not allowed.' })
            : OWNER_TOOL_SPECS.some(t => t.function.name === tc.function.name)
            ? (owner ? await ownerTool(tc.function.name, args, ctx) : { note: 'Not allowed.' })
            : await runTool(tc.function.name, args, { scope: factScope });
          if (out.file) files.push({ ...out.file, checkText: [args.filename, args.title, args.text, args.content, args.question, ...(Array.isArray(args.options) ? args.options : [])].filter(Boolean).join('\n') });
          note = out.note;
        } catch (e) { note = `Failed: ${e.message}`; }
        if (!String(note).startsWith('Failed') && !/^Not allowed/.test(note)) worked.add(tc.function.name);
        used.push(`${tc.function.name}: ${String(note).replace(/\s+/g, ' ').slice(0, 140)}`);
        log('tool', tc.function.name, note.startsWith('Failed') ? 'failed' : 'ok');
        messages.push({ role: 'tool', tool_call_id: tc.id, content: String(note).slice(0, 9000) });
      }
      continue;
    }
    const rawAnswer = (msg.content || '').trim().replace(/^\/ping\b\s*/i, ''); // never echo the trigger (loop guard)
    let { reaction, text: answer } = parseReaction(rawAnswer);
    // Quiet actions: when only "done" tools ran and the reply is just a confirmation, a reaction says it.
    if (last || answer) { const q = quietDone(worked, answer); if (q) { reaction = q === 'none' ? reaction : (reaction || q); answer = ''; } }
    if (ctx.job?.inbox?.length && !last) {                    // they added something while this was being worked on: fold it in
      messages.push({ role: 'assistant', content: rawAnswer || '(working)' }, { role: 'user', content: `[they added while you were working: ${ctx.job.inbox.splice(0).join(' / ')}]` }); continue;
    }
    if (!answer && reaction && !files.length && !worked.size && !last && !/^\s*(thanks?|thx|ty|ok(ay)?|k|lol|lmao|haha+|nice|cool|great|done|👍|🙏|❤️)\W*$/i.test(String(question || ''))) { messages.push({ role: 'assistant', content: rawAnswer }, { role: 'user', content: '[they asked something: answer in words, a reaction alone is not enough]' }); continue; }
    if (!answer && !reaction && !files.length && !last && !ctx.edited) { log('empty answer, asking again'); messages.push({ role: 'user', content: '[your reply was empty. answer the message above]' }); continue; }
    const claim = unprovenClaim(answer, worked);
    if (claim && !last && !nagged) { nagged = true; log('reply claimed without doing it:', claim); messages.push({ role: 'assistant', content: rawAnswer }, { role: 'user', content: `[check: you said "${claim}" but no tool did that this turn. either call the tool now, or reply honestly without claiming it]` }); continue; }
    const day = fmt(Date.now()).split(',').slice(0, 2).join(); if (stats.day !== day) Object.assign(stats, { day, answers: 0, calls: 0, tokens: 0, cached: 0 });
    stats.answers++; stats.calls += calls; stats.tokens += tokens; stats.cached += cached;
    log('reply', files.length ? `with ${files.length} file(s)` : reaction ? 'with reaction' : 'text only', `in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${calls} step(s), ${tokens} tokens read (${cached} cached)`);
    const at = Date.now(), summary = String(userContent).slice(0, 2000);
    history.set(thread, [...(history.get(thread) || []), { role: 'user', content: summary, at }, { role: 'assistant', content: answer || (reaction ? `(reacted ${reaction})` : '(sent a file)'), at }].slice(-HISTORY_TURNS * 2));
    const why = `*why this reply*\n${used.length ? used.map(u => '- ' + u).join('\n') : '- no tools, answered from the chat itself'}\n_${calls} model call(s), ${((Date.now() - t0) / 1000).toFixed(1)} s, ${tokens} tokens read (${cached} cached), ${fmt(t0)}_`;
    return { text: answer || (reaction || files.length || ctx.edited ? '' : 'my brain went blank on that one, send it again?'), files, reaction, why, mentionAll: ctx.mentionAll };
  }
}


// ---- owner tools (reminders / scheduled messages) ----
async function ownerTool(name, args, ctx) {
  if (name === 'use_browser') {
    const r = await fetch(`${STUDIO}/api/control/wa`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal: String(args.goal || '').slice(0, 3000) }), signal: AbortSignal.timeout(230000) });
    const j = await r.json(); return { note: j.text || j.error || 'The browser did not answer.' };
  }
  if (name === 'list_scheduled') return { note: describeJobs(state) };
  if (name === 'list_waiting') {
    const w = Object.entries(state.pending).map(([id, p]) => `#${id} ${p.type === 'send' ? 'scheduled message' : p.type === 'dev' ? 'code change' : 'access: ' + (p.name || p.number)}`);
    return { note: w.join('\n') || 'Nothing waiting.' };
  }
  if (name === 'decide_request') {
    if (!state.pending[args.id]) return { note: `Nothing waiting with #${args.id}.` };
    setTimeout(() => live?.approve(Number(args.id), !!args.approve), 0);
    return { note: `${args.approve ? 'Approving' : 'Declining'} #${args.id}.` };
  }
  if (name === 'manage_access') {
    const who = String(args.who || '').trim();
    const named = Object.entries(state.contacts || {}).find(([n]) => n.toLowerCase() === who.toLowerCase());
    const num = named ? digits(named[1]) : digits(who);
    switch (args.action) {
      case 'list': {
        const a = Object.entries(state.allowed).map(([n, v]) => `${v.name || ''} +${n}`.trim());
        return { note: `Can use the assistant: ${a.join(', ') || 'nobody yet'}. Owners: ${state.mainOwnerOff ? 'not the linked account (removed)' : 'you'}${(state.owners || []).map(o => ', +' + o).join('')}.${state.paused ? ' Paused for others.' : ''}` };
      }
      case 'pause': state.paused = true; state.pausedAt = Date.now(); save(); return { note: 'Paused replies for everyone except you. (Switching the AI off fully only happens with the exact command /ping pause.)' };
      case 'resume': state.paused = false; state.pausedAt = Date.now(); state.fullPause = false; save(); pauseFlag(false); return { note: 'Resumed.' };
      case 'allow': if (num.length < 8) return { note: 'Need a number with country code.' };
        state.allowed[num] = { name: named?.[0] || '', since: new Date().toISOString() }; save(); return { note: `+${num} can now use the assistant.` };
      case 'remove': markDeleted(state, 'allowed', num); markDeleted(state, 'owner', num); delete state.allowed[num]; state.owners = (state.owners || []).filter(o => o !== num); history.delete(num); clearFacts(num); save(); return { note: `+${num} removed.` };
      case 'bypass': if (num.length < 8) return { note: 'Need a number with country code.' };
        if ((state.owners || []).includes(num)) return { note: `+${num} is an owner and already needs no /ping. Owners keep their role.` };
        state.allowed[num] = { ...(state.allowed[num] || {}), name: state.allowed[num]?.name || named?.[0] || '', since: new Date().toISOString(), bypass: true }; save(); return { note: `+${num} can now talk to the assistant without /ping.` };
      case 'remove_main_owner': state.mainOwnerOff = true; state.mainOwnerOffAt = Date.now(); save(); log('owner role removed from the linked account'); return { note: 'Done. The linked account is no longer an owner. Another owner can bring it back with "restore main owner". If there is none, it takes a manual fix on the server.' };
      case 'restore_main_owner': state.mainOwnerOff = false; save(); log('owner role restored to the linked account'); return { note: 'The linked account is an owner again.' };
      case 'make_owner': if (num.length < 8) return { note: 'Need a number with country code.' };
        state.owners = [...new Set([...(state.owners || []), num])]; state.ownersT = { ...(state.ownersT || {}), [num]: Date.now() }; save(); return { note: `+${num} is now an owner.` };
    }
    return { note: 'Unknown action.' };
  }
  if (name === 'save_contact') {
    const num = digits(args.number);
    if (num.length < 8) return { note: 'That number looks incomplete. Include the country code.' };
    state.contacts ||= {}; state.contacts[String(args.name).trim()] = num; state.contactsT = { ...(state.contactsT || {}), [String(args.name).trim()]: Date.now() }; save();
    return { note: `Saved ${args.name} as +${num}.` };
  }
  if (name === 'check_yourself') {
    const live1 = openSock ? `connected for ${Math.round((Date.now() - stats.up) / 60_000)} min` : 'not connected right now';
    const ch = listChanges(DIR).slice(0, 5).map(c => `${fmt(c.at)}: ${c.summary} (${c.files.join(', ')})`).join('\n');
    return { note: `WhatsApp: ${live1}, ${stats.drops} short drops since ${fmt(stats.since)} (it reconnects by itself).\nWaiting for a free slot: ${waiting.size}. Paused: ${state.paused ? 'yes' : 'no'}.\nToday: ${stats.answers} answers, ${stats.calls} model calls, ${stats.tokens} tokens read, ${stats.cached} of them cached.\nMy own code changes:\n${ch || 'none'}\n\nLatest events:\n${events.slice(-30).join('\n')}` };
  }
  if (name === 'change_scheduled') {
    const j = (state.jobs || []).find(x => x.id === Number(args.id) && x.status !== 'done');
    if (!j) return { note: `No scheduled item #${args.id}.\n${describeJobs(state)}` };
    if (j.type !== 'reminder') return { note: 'Messages to other people need a fresh yes: cancel it and schedule it again.' };
    const at = args.when ? parseWhen(args.when) : j.at; markDeleted(state, 'job', j.id); state.jobs = state.jobs.filter(x => x !== j);
    const id = addJob(state, { type: 'reminder', at, to: 'self', toLabel: 'you', text: String(args.text || j.text), status: 'active' }, INSTANCE); save();
    return { note: `Changed: reminder #${id} is set for ${fmt(at)}.` };
  }
  if (name === 'read_own_code') return { note: readOwnCode(DIR, args) };
  if (name === 'edit_own_code') { if (ctx.untrusted) return { note: 'Not done: this message includes text from a page, file or someone else. Ask the owner to say the change in their own words in a new message.' }; startDev(String(args.instruction || '')); return { note: 'Working on the change now. It applies automatically if the tests pass, and the owner gets a message either way.' }; }
  if (name === 'restart_self') { log('restart asked by the owner'); setTimeout(() => process.exit(1), 2000); return { note: 'Restarting now. Back in about 30 seconds.' }; }
  if (name === 'undo_last_change') {
    const res = undoLastDev(DIR);
    if (res.ok) setTimeout(() => process.exit(1), 2000);       // restart on the previous code
    return { note: res.ok ? `Done: ${res.detail}. Restarting.` : `Could not undo: ${res.detail}.` };
  }
  if (name === 'cancel_scheduled') {
    const before = (state.jobs || []).length;
    if ((state.jobs || []).some(j => j.id === Number(args.id))) markDeleted(state, 'job', Number(args.id));
    state.jobs = (state.jobs || []).filter(j => j.id !== Number(args.id)); save();
    return { note: state.jobs.length < before ? `Cancelled #${args.id}.` : `No scheduled item #${args.id}.` };
  }
  if (name === 'read_whatsapp_chat') {
    const chatId = findChat(args.chat, ctx);
    if (!chatId) return { note: `I can only reach chats that had a message since I last restarted, and "${args.chat}" isn't one of them. Send or receive one message there, then ask again.` };
    const lim = waAllow('read', 4); if (lim) return { note: lim };
    const msgs = await readWhatsAppChat(chatId, args.count);
    if (!msgs?.length) return { note: `WhatsApp didn't send back any history for ${targetLabel(chatId)} this time. Try again in a minute.` };
    const label = targetLabel(chatId);
    const fmtT = ts => new Date(ts * 1000).toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const transcript = msgs.map(m => `**${m.who}** (${fmtT(m.ts)}): ${m.text}`).join('\n\n');
    // One Orchestra chat per WhatsApp contact, refreshed each time (never a new chat per request)
    const id = 'wa-' + (digits(chatId) || chatId.replace(/\W/g, '')).slice(-20);
    fetch(`${STUDIO}/api/chats/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, title: `WhatsApp: ${label}`.slice(0, 80), updated: Date.now(), messages: [{ role: 'assistant', via: true, content: `Last ${msgs.length} messages with ${label}, fetched ${fmtT(Date.now() / 1000)}:\n\n${transcript}` }] }),
      signal: AbortSignal.timeout(8000) }).catch(() => {});
    return { note: `Fetched ${msgs.length} messages with ${label} (saved in Orchestra as "WhatsApp: ${label}"). Answer the owner's question from them:\n\n${transcript.slice(-8000)}` };
  }
  if (name === 'delete_whatsapp_message') {
    const chatId = args.chat ? findChat(args.chat, ctx) : ctx.chatId;
    if (!chatId) return { note: `I can't find a recent chat matching "${args.chat}".` };
    const recent = recentKeys.get(chatId) || [];
    const key = findReactionTarget(recent, { target: args.target, currentMsgId: ctx.msgKey?.id, currentKey: ctx.msgKey, quoted: chatId === ctx.chatId ? ctx.quoted : null, contacts: state.contacts, allowed: state.allowed });
    if (!key) return { note: 'Could not find that message in recent chat history. Reply to the message with /ping and say "delete this".' };
    const entry = recent.find(e => e.key.id === key.id) || {};
    const mine = !!(key.fromMe || entry.fromMe);
    const scope = args.scope === 'me' || !mine ? 'me' : 'everyone';
    const who = mine ? (entry.isAssistant ? 'my (the assistant\'s)' : 'your') : `${entry.senderName || 'their'}`;
    if (!args.confirmed) return { note: `Found ${who} message in ${targetLabel(chatId)}. It will be deleted ${scope === 'everyone' ? 'for everyone' : 'only for you (WhatsApp only lets you delete other people\'s messages for yourself)'}. Ask the owner to confirm. Do not delete yet.` };
    const lim = waAllow('del', 3); if (lim) return { note: lim };
    if (!curSock) return { note: 'Not connected to WhatsApp right now.' };
    try {
      if (scope === 'everyone') await curSock.sendMessage(chatId, { delete: key });
      else await curSock.chatModify({ deleteForMe: { deleteMedia: false, key, timestamp: entry.ts || Math.floor(Date.now() / 1000) } }, chatId);
      recentKeys.set(chatId, recent.filter(e => e.key.id !== key.id));
      return { note: `Deleted ${scope === 'everyone' ? 'for everyone' : 'for you'}.` };
    } catch (e) { return { note: `WhatsApp refused: ${String(e.message).slice(0, 100)}` }; }
  }
  if (name === 'delete_whatsapp_chat') {
    const chatId = findChat(args.chat, ctx);
    if (!chatId) return { note: `I can't find a recent WhatsApp chat matching "${args.chat}" (only chats with a message since my last restart).` };
    const label = targetLabel(chatId);
    if (!args.confirmed) return { note: `Found the chat with ${label}. Ask the owner to confirm deleting it in WhatsApp (Orchestra is not touched). Do not delete yet.` };
    const lim = waAllow('del', 3); if (lim) return { note: lim };
    const list = recentKeys.get(chatId) || [], last = list[list.length - 1];
    if (!curSock || !last) return { note: 'Not connected to WhatsApp right now.' };
    try {
      await curSock.chatModify({ delete: true, lastMessages: [{ key: last.key, messageTimestamp: last.ts || Math.floor(Date.now() / 1000) }] }, chatId);
      recentKeys.delete(chatId);
      return { note: `Deleted the WhatsApp chat with ${label}. Orchestra was not touched.` };
    } catch (e) { return { note: `WhatsApp refused to delete it: ${String(e.message).slice(0, 100)}` }; }
  }
  if (name === 'react_message') {
    if (typeof args.emoji !== 'string') return { note: 'Need an emoji to react with.' };
    const key = findReactionTarget(recentKeys.get(ctx.chatId) || [], {
      target: args.target,
      currentMsgId: ctx.msgKey?.id,
      currentKey: ctx.msgKey,
      quoted: ctx.quoted,
      contacts: state.contacts,
      allowed: state.allowed,
    });
    if (!key) return { note: 'Could not find that message in recent chat history. Try replying to the message with /ping.' };
    await live?.react(ctx.chatId, key, args.emoji);
    return { note: args.emoji ? `Reacted with ${args.emoji}.` : 'Reaction removed.' };
  }
  const at = parseWhen(args.when);
  if (name === 'schedule_reminder') {
    const every = Math.round(Number(args.every_minutes) || 0);
    if (every && (every < 15 || every > 10080)) return { note: 'Failed: a repeat must be between 15 minutes and 7 days.' };
    if (every && (state.jobs || []).filter(j => j.every && j.status === 'active').length >= 10) return { note: 'Failed: already 10 repeating reminders. Cancel one first.' };
    const id = addJob(state, { type: 'reminder', at, to: 'self', toLabel: 'you', text: String(args.text), status: 'active', ...(every ? { every } : {}) }, INSTANCE); save();
    return { note: `Reminder #${id} set for ${fmt(at)}${every ? `, then every ${every >= 1440 && every % 1440 === 0 ? every / 1440 + ' day(s)' : every + ' min'}` : ''}.` };
  }
  if (name === 'schedule_message') {
    const raw = String(args.to || '').trim();
    const selfIds = live?.selfIds?.() || [];
    const isMeKeyword = /^(self|me|#me)$/i.test(raw);
    const contact = isMeKeyword ? null : (
      Object.entries(state.contacts || {}).find(([n]) => n.toLowerCase() === raw.toLowerCase())
      || Object.entries(state.allowed || {}).map(([num, v]) => [v.name, num]).find(([n]) => n && n.toLowerCase() === raw.toLowerCase())
    );
    const num = contact ? digits(contact[1]) : digits(raw);
    const to = isMeKeyword ? (live?.selfJid?.() || 'self')
      : raw.toLowerCase() === 'this_chat' ? ctx.chatId
      : (num.length >= 8 ? num + '@s.whatsapp.net' : null);
    if (!to) return { note: `I don't have a number for "${raw}". Ask the owner for it, then save_contact.` };
    const toLabel = isSelfTarget(to, selfIds) ? '#me' : to === ctx.chatId ? 'this chat' : contact ? `${contact[0]} (+${num})` : '+' + num;
    const guard = guardOutgoingSend({ to, text: args.text, selfIds });
    if (guard.blocked) {
      log('blocked scheduled log/report send');
      await live?.toSelf(`Safeguard: auto-blocked scheduling a log/report/activity message to ${toLabel}.`);
      return { note: `Blocked: ${guard.reason}. Notified the owner instead.` };
    }
    const id = addJob(state, { type: 'message', at, to, toLabel, text: String(args.text), status: 'awaiting' }, INSTANCE);
    state.pending[id] = { type: 'send', jobId: id, at: Date.now() }; save();
    await live?.toSelf(`*Scheduled message #${id}*\nTo ${toLabel} at ${fmt(at)}:\n“${args.text}”\n\nReply *y${id}* to confirm or *n${id}* to cancel.`);
    return { note: `Drafted #${id}. Waiting for the owner's y${id} in their own chat.` };
  }
  return { note: 'Unknown tool.' };
}

// One scheduler for the whole process (survives reconnects); jobs persist in state.json.
setInterval(async () => {
  if (!live || !live.selfJid()) return;             // not connected yet
  const selfChat = live.selfJid();
  const selfIds = live.selfIds?.() || [selfChat];
  const { fire, skipped, blocked } = takeDue(state, Date.now(), j => mine(j.id),
    j => sawSend(j.type === 'reminder' || isSelfTarget(j.to, selfIds) ? selfChat : j.to, j.type === 'reminder' ? `Reminder: ${j.text}` : j.text, j.at - 60_000), STANDBY_DELAY * 4, selfIds);
  if (!fire.length && !skipped.length && !blocked.length) return;
  save();
  for (const j of fire) {
    try {
      if (j.type === 'reminder') await live.toSelf(`Reminder: ${j.text}`);
      else if (j.to === 'self') await live.send(selfChat, j.text);
      else await live.send(j.to, j.text);
      log('job fired', j.type, j.id);
    } catch (e) { log('job failed', j.id, e.message); }
    if (j.type === 'reminder' && j.every && !j.cancelled) {     // repeating: queue the next one
      let next = j.at + j.every * 60_000; while (next <= Date.now()) next += j.every * 60_000;
      const id = addJob(state, { type: 'reminder', at: next, to: 'self', toLabel: 'you', text: j.text, status: 'active', every: j.every }, INSTANCE); save();
      log('repeat queued', id);
    }
  }
  for (const j of skipped) await live.toSelf(`Skipped scheduled message #${j.id} to ${j.toLabel}: it was due ${fmt(j.at)} while I was offline.`).catch(() => {});
  for (const j of blocked) await live.toSelf(`Safeguard: auto-blocked scheduled message #${j.id} to ${j.toLabel || targetLabel(j.to)} because logs, reports, and assistant activity info can only be sent to #me.`).catch(() => {});
}, 20_000);

// ---- queued code changes (made while the laptop was away) are done by the primary ----
let devBusy = false;
setInterval(async () => {
  if (ROLE !== 'primary' || devBusy || !live?.selfJid()) return;
  const [id, item] = Object.entries(state.devQueue || {})[0] || [];
  if (!id) return;
  devBusy = true;
  markDeleted(state, 'devq', id); delete state.devQueue[id]; save();
  await live.toSelf(`Making queued change #${id} now.`);
  await startDev(item.instruction, true).catch(e => log('queued dev failed', e.message));
  devBusy = false;
}, 60_000);

// ---- self-editing (owner only) ----
async function startDev(instruction, quiet = false) {
  if (!instruction || !live) return;
  if (!quiet) await live.toSelf('Working on that change now (strong model, then tests).');
  const change = await proposeDev(instruction).catch(e => ({ error: e.message }));
  if (change.error && ROLE === 'standby' && /not reachable/.test(change.error)) {
    const id = newId(state, INSTANCE);
    state.devQueue = { ...(state.devQueue || {}), [id]: { instruction, at: Date.now() } }; save();
    await live.toSelf(`Your laptop is off or out of reach, and code changes need its strong model. Queued as #${id}: the laptop will make this change as soon as it syncs with me.`);
    return;
  }
  if (change.error) { await live.toSelf(`Couldn't make the change: ${change.error}`); return; }
  // Design, implement, test, and up to 3 tries: each failed try sends its test failure back to the model.
  let attempt = change, res, files;
  for (let n = 1; n <= 3; n++) {
    files = diffStat(DIR, attempt);
    res = applyDev(DIR, attempt);
    if (res.ok) break;
    log(`self change try ${n} failed: ${res.detail}`);
    if (n === 3) break;
    await live.toSelf(`Try ${n} failed its tests (${res.detail.slice(0, 160)}). Fixing and trying again.`).catch(() => {});
    attempt = await proposeDev(instruction, res.detail).catch(e => ({ error: e.message }));
    if (attempt.error) { res = { ok: false, detail: attempt.error }; break; }
  }
  if (!res.ok) { await live.toSelf(`Change not applied after 3 tries, nothing changed: ${res.detail}`); return; }
  state.devVerify = { at: Date.now(), boots: 0, summary: attempt.summary, files: attempt.files.map(f => f.path) }; save();
  await live.toSelf(`Changed: ${attempt.summary}\nFiles: ${files}\nTests pass. Restarting, then I check I come back healthy. Say "undo the last change" to revert.`);
  setTimeout(() => process.exit(1), 2000);                      // the service manager restarts on the new code
}
const devDesigns = new Map();
async function proposeDev(instruction, lastFailure) {
  // Code changes always use a strong model (Opus first) and never the free fallback.
  const model = process.env.PING_DEV_MODEL || 'group/planner';
  if (!devDesigns.has(instruction)) {
    const d = await chat({ model, messages: designMessages(DIR, instruction), max_tokens: 800 }, 180_000, { primaryOnly: true });
    const design = d.j?.choices?.[0]?.message?.content?.trim();
    if (!design) throw new Error(d.j?.error?.message || `gateway HTTP ${d.r.status}`);
    devDesigns.set(instruction, design);
    if (live) await live.toSelf(`Design:\n${design.slice(0, 900)}\nBuilding and testing it now.`).catch(() => {});
  }
  const { r, j } = await chat({ model, messages: buildMessages(DIR, instruction, devDesigns.get(instruction), lastFailure), max_tokens: 16000 }, 600_000, { primaryOnly: true });
  const text = j?.choices?.[0]?.message?.content;
  if (!text) throw new Error(j?.error?.message || `gateway HTTP ${r.status}`);
  return parseDevReply(text, DIR);
}

// Read an attachment from a /ping message (called only after the privacy gate passed).
async function readAttachment(msg) {
  const body = normalizeMessageContent(msg.message) || {}, doc = body.documentMessage || body.documentWithCaptionMessage?.message?.documentMessage, img = body.imageMessage || body.stickerMessage, vid = body.videoMessage, aud = body.audioMessage;
  if (vid || aud) return readAv(msg, !!vid, (vid || aud).mimetype);
  if (!doc && !img) return null;
  const buf = await downloadMediaMessage(msg, 'buffer', {});
  if (img) return { kind: 'image', dataUrl: `data:${img.mimetype || 'image/jpeg'};base64,${buf.toString('base64')}` };
  const name = doc.fileName || 'file', mime = doc.mimetype || '';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) {
    const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js');
    return { kind: 'text', name, text: (await pdfParse(buf)).text.slice(0, 30000) };
  }
  if (mime.startsWith('text/') || /\.(txt|md|csv|json|html|py|js|ts)$/i.test(name)) return { kind: 'text', name, text: buf.toString('utf8').slice(0, 30000) };
  const office = await readOffice(buf, name).catch(e => `(Couldn't open it: ${e.message})`);
  if (office != null) return { kind: 'text', name, text: String(office).slice(0, 30000) };
  return { kind: 'text', name, text: '(This file type can’t be read. Supported: PDF, Word, Excel, PowerPoint, text, images, voice, video.)' };
}
// Voice notes and videos: speech to text, plus 3 frames of a video (needs ffmpeg; without it only images and voice work).
async function readAv(msg, isVideo, mime) {
  const buf = await downloadMediaMessage(msg, 'buffer', {});
  if (!isVideo) return { kind: 'text', name: 'voice note', text: '[voice note transcript] ' + (await transcribe(buf, mime || 'audio/ogg').catch(() => '(could not transcribe)')) };
  const os = await import('node:os'), { promisify } = await import('node:util'), run = promisify(execFile);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vid-')), f = path.join(dir, 'v.mp4');
  try {
    fs.writeFileSync(f, buf);
    await run(findFfmpeg() || 'ffmpeg', ['-loglevel', 'error', '-i', f, '-vf', 'fps=1/3,scale=640:-2', '-frames:v', '3', path.join(dir, 'f%d.jpg')], { timeout: 60000 });
    await run(findFfmpeg() || 'ffmpeg', ['-loglevel', 'error', '-i', f, '-vn', '-ac', '1', '-ar', '16000', '-t', '300', path.join(dir, 'a.mp3')], { timeout: 60000 }).catch(() => {});
    const said = fs.existsSync(path.join(dir, 'a.mp3')) ? await transcribe(fs.readFileSync(path.join(dir, 'a.mp3')), 'audio/mpeg').catch(() => '') : '';
    const frames = fs.readdirSync(dir).filter(x => x.endsWith('.jpg')).sort().map(x => 'data:image/jpeg;base64,' + fs.readFileSync(path.join(dir, x)).toString('base64'));
    return { kind: 'images', dataUrls: frames, note: said ? `[video, speech in it: ${said.slice(0, 4000)}]` : '[video, 3 frames attached]' };
  } catch (e) { return { kind: 'text', name: 'video', text: `(Couldn't read the video here: ${String(e.message).slice(0, 80)})` }; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function underRate(number) {
  const now = Date.now(), t = (rate.get(number) || []).filter(x => now - x < 3_600_000);
  if (t.length >= RATE_PER_HOUR) return false;
  t.push(now); rate.set(number, t); return true;
}

async function start() {
  const { state: auth, saveCreds } = await useMultiFileAuthState(path.join(DIR, 'auth'));
  // Read the live WhatsApp Web version (Baileys' bundled list goes stale and WhatsApp then rejects it with 405).
  const { version } = await fetchLatestWaWebVersion().catch(() => fetchLatestBaileysVersion()).catch(() => ({ version: undefined }));
  log('using WhatsApp Web version', (version || []).join('.'));
  const sock = makeWASocket({
    auth, version, browser: Browsers.macOS('Ping'),
    logger: pino({ level: 'silent' }), markOnlineOnConnect: false, syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,      // never pull old chats
    getMessage: async key => rt.polls.get(key.id)?.message,   // lets WhatsApp decrypt votes on Ping's own polls
  });
  sock.ev.on('creds.update', saveCreds);

  const selfJid = () => (sock.user?.id ? jidNormalizedUser(sock.user.id) : null);   // null until connected
  safeSelf = selfJid;
  const ownSelfIds = () => [sock.user?.id, sock.user?.lid].filter(Boolean);
  // Receipts: quote one of Ping's replies with "why" (owner only) to see what it did, with no model call.
  const receipts = rt.receipts; let nextWhy = '';
  const sendRaw = async (jid, text, quoted, extraMentions = []) => {
    const clean = scrub(text);
    if (clean.hit) log('redacted a secret from an outgoing message');
    // Last line of defence for every group send (replies, wake-ups, sensors, ambient, jobs): private text never reaches a group.
    if (jid.endsWith('@g.us') && rt?.leak.check(clean.text)) {
      log('held back a group message that repeated private text');
      Promise.resolve().then(() => toSelf('Held back a group message because it repeated something from a private chat.')).catch(() => {});
      clean.text = "can't get into that one here";
    }
    const tagged = jid.endsWith('@g.us') ? buildMentions(clean.text, rt.peopleOf(jid), selfJid()) : { text: clean.text, mentions: [] };
    const mentions = [...new Set([...tagged.mentions, ...extraMentions])];
    const body = extraMentions.length ? tagged.text + '\n' + extraMentions.map(j => '@' + digits(j)).join(' ') : tagged.text;
    const m = await post(jid, { text: body + BOT_MARK, ...(mentions.length ? { mentions } : {}) }, quoted ? { quoted } : undefined);
    if (m?.key?.id) {
      sentIds.add(m.key.id);
      recordKey(jid, { key: m.key, ts: Math.floor(Date.now() / 1000), senderName: '', senderNumber: digits(selfJid()), fromMe: true, isAssistant: true });
      if (nextWhy) receipts.set(m.key.id, nextWhy);
    }
  };
  // System notes go ONLY to the linked account's own "Message yourself" chat, never to any other number.
  const toSelf = async (text) => {
    if (!selfJid()) return;
    await sendRaw(selfJid(), text);
  };
  const send = async (jid, text, quoted, owner = false, extraMentions = []) => {
    const guard = owner ? { blocked: false } : guardOutgoingSend({ to: jid, text, selfIds: ownSelfIds() });
    if (guard.blocked) {
      log('blocked log/report send');
      await toSelf(`Safeguard: auto-blocked sending a log/report/activity message to ${targetLabel(jid)}.`).catch(() => {});
      await sendRaw(jid, "can't share that one here", quoted);      // say so instead of going quiet
      return;
    }
    await sendRaw(jid, text, quoted, extraMentions);
  };
  const deliver = async (jid, res, quoted, owner = false) => {
    if (res.reaction && quoted?.key) await react(jid, quoted.key, res.reaction).catch(() => {});
    for (const f of res.files || []) {
      const fileText = f.checkText || (f.kind === 'document' && f.mimetype !== 'application/pdf' && Buffer.isBuffer(f.buffer) ? f.buffer.toString('utf8') : '');
      if (scrub(fileText).hit) {
        log('blocked a file holding a secret');
        await toSelf(`Safeguard: blocked sending ${f.fileName || 'a file'} to ${targetLabel(jid)} because it contained a key or password.`).catch(() => {});
        continue;
      }
      const guard = owner ? { blocked: false } : guardOutgoingSend({ to: jid, text: fileText, fileName: f.fileName, selfIds: ownSelfIds() });
      if (guard.blocked) {
        log('blocked log/report file send');
        await toSelf(`Safeguard: auto-blocked sending a log/report file (${f.fileName || 'file'}) to ${targetLabel(jid)}.`).catch(() => {});
        continue;
      }
      const content = f.kind === 'image' ? { image: f.buffer, mimetype: f.mimetype }
        : f.kind === 'poll' ? { poll: f.poll }
        : f.kind === 'voice' ? { audio: f.buffer, mimetype: f.mimetype, ptt: true }
        : f.kind === 'sticker' ? { sticker: f.buffer }
        : f.kind === 'video' ? { video: f.buffer, mimetype: f.mimetype || 'video/mp4' }
        : { document: f.buffer, mimetype: f.mimetype, fileName: f.fileName };
      const m = await post(jid, content, quoted ? { quoted } : undefined);
      if (m?.key?.id && f.kind === 'poll') rt.rememberPoll(m, jid, f.poll);
      if (m?.key?.id) {
        sentIds.add(m.key.id);
        recordKey(jid, { key: m.key, ts: Math.floor(Date.now() / 1000), senderName: '', senderNumber: digits(selfJid()), fromMe: true, isAssistant: true });
      }
    }
    // WhatsApp formatting, then 1 to 3 short bursts; only the first one quotes the message
    // Anti-ban safety: cap length, rate-limit per chat and overall, always pause like a human before sending
    nextWhy = res.why || '';
    let text = whatsappify(res.text);
    const free = owner || mineJid(jid);
    if (!free) { text = shorten(text, SAFE_MAX); slots.take(jid); }
    const bursts = splitBursts(text);
    if (!bursts.length) return;                                    // only a reaction or a file
    await typing('composing', jid);
    await nap(free ? 300 : 1200 + Math.random() * 1800 + Math.min(4000, bursts[0].length * 25));
    for (let i = 0; i < bursts.length; i++) {
      if (i) { await typing('composing', jid); await new Promise(r => setTimeout(r, Math.min(1500, 300 + bursts[i].length * 8))); }
      await send(jid, bursts[i], i === 0 ? quoted : undefined, owner, i === 0 ? res.mentionAll || [] : []);
    }
    nextWhy = '';
  };
  const react = async (jid, key, emoji) => {
    const m = await post(jid, { react: { text: emoji, key } });
    if (m?.key?.id) sentIds.add(m.key.id);
  };
  async function handleApproval(id, yes) {
            const p = state.pending[id];
            if (!p) { if (mine(id)) await toSelf(`Nothing waiting with #${id}.`); return; }
            markDeleted(state, 'pending', id); delete state.pending[id];
            if (p.type === 'send') {
              const job = (state.jobs || []).find(j => j.id === p.jobId);
              if (!yes || !job) { markDeleted(state, 'job', p.jobId); state.jobs = (state.jobs || []).filter(j => j.id !== p.jobId); save(); await toSelf(`Cancelled #${id}.`); return; }
              const guard = guardOutgoingSend({ to: job.to, text: job.text, selfIds: ownSelfIds() });
              if (guard.blocked) {
                markDeleted(state, 'job', p.jobId);
                state.jobs = (state.jobs || []).filter(j => j.id !== p.jobId);
                save();
                await toSelf(`Safeguard: auto-blocked #${id} to ${job.toLabel || targetLabel(job.to)} because ${guard.reason}.`);
                return;
              }
              job.status = 'active'; save(); await toSelf(`Confirmed. #${id} goes to ${job.toLabel} at ${fmt(job.at)}.`); return;
            }
            if (p.type === 'dream') { save(); if (yes) { await toSelf(`Building dream fix #${id}.`); startDev(p.instruction); } else await toSelf(`Dropped dream fix #${id}.`); return; }
            if (p.type === 'dev') {
              const change = pendingDev.get(id); pendingDev.delete(id); save();
              if (!yes || !change) { await toSelf(`Dropped change #${id}.`); return; }
              const res = applyDev(DIR, change);
              if (!res.ok) { await toSelf(`Change #${id} failed its checks and was rolled back: ${res.detail}`); return; }
              await toSelf(`Change #${id} applied (${res.detail}). Restarting.`);
              setTimeout(() => process.exit(1), 1500);   // launchd restarts on non-zero exit
              return;
            }
            if (!yes) { save(); await toSelf(`Ignored #${id}.`); return; }
            state.allowed[p.number] = { name: p.name, since: new Date().toISOString() }; save();
            await toSelf(`${p.name} (+${p.number}) approved. Answering them now.`);
            const orig = pendingMsgs.get(id); pendingMsgs.delete(id);
            const att = orig ? await readAttachment(orig).catch(() => null) : null;
            const res = await ask(p.number, p.question, att, { chatId: p.chatId, threadId: chatKey(p.chatId, p.number), senderName: p.name }).catch(e => ({ text: state.fullPause ? 'Everything is paused right now, so I can\'t think. Send /ping pause to switch it back on.' : `Sorry, I couldn't do that right now (${e.message}).`, files: [] }));
            await deliver(p.chatId, res, orig || { key: p.key, message: { conversation: '/ping ' + p.question } });
              }
  live = { send: (jid, text) => send(jid, text), react, toSelf, approve: handleApproval, selfJid, selfIds: ownSelfIds,
    sendGet: async (jid, text) => { const m = await post(jid, { text: scrub(text).text + BOT_MARK }); if (m?.key?.id) { sentIds.add(m.key.id); recordKey(jid, { key: m.key, ts: Math.floor(Date.now() / 1000), senderName: '', senderNumber: digits(selfJid()), fromMe: true, isAssistant: true }); } return m?.key; } };
  Object.assign(sockFns, { deliver, setSubject: (jid, name) => sock.groupUpdateSubject(jid, name),
    groupMembers: async jid => (await sock.groupMetadata(jid)).participants.map(p => p.phoneNumber || p.jid || p.id) });

  curSock = sock;
  sock.ev.on('messaging-history.set', ({ messages }) => {
    for (const m of messages || []) {
      const w = histWait.get(m.key?.remoteJid); if (!w) continue;   // only chats the owner asked for
      const text = msgText(m); if (!text) continue;
      w.msgs.set(m.key.id, { ts: Number(m.messageTimestamp) || 0, who: m.key.fromMe ? 'You' : (m.pushName || targetLabel(m.key.participant || m.key.remoteJid)), text: text.slice(0, 2000) });
    }
  });

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    // Linking by code instead of QR: put the bot number in a file named pair-number, then restart.
    const pairFile = path.join(DIR, 'pair-number');
    if (qr && fs.existsSync(pairFile) && !sock._pairAsked) {
      sock._pairAsked = true;
      try {
        const code = await sock.requestPairingCode(digits(fs.readFileSync(pairFile, 'utf8')));
        fs.writeFileSync(path.join(DIR, 'pair-code.txt'), code + '\n', { mode: 0o600 });
        log('pairing code ready in pair-code.txt');
      } catch (e) { log('pairing code failed:', e.message); }
    }
    if (qr) {
      const png = path.join(DIR, 'link-whatsapp.png');
      await QRCode.toFile(png, qr, { width: 420 });
      log('QR ready: scan it: WhatsApp → Settings → Linked devices → Link a device. File:', png);
      if (process.env.PING_OPEN_QR !== '0') execFile('open', [png]);
    }
    if (connection === 'open') {
      retries = 0; openSock = sock; stats.up = Date.now();
      for (const f of ['pair-number', 'pair-code.txt']) fs.rmSync(path.join(DIR, f), { force: true });
      fs.rmSync(path.join(DIR, 'link-whatsapp.png'), { force: true });
      log('connected as', digits(sock.user.id).slice(0, 4) + '…');
      if (state.devUndone) { delete state.devUndone; save(); live?.toSelf('My last code change kept crashing on start, so I undid it and came back on the previous code.').catch(() => {}); }
      if (state.devVerify) setTimeout(() => {                      // healthy for 3 min after a self change: confirm it
        if (!state.devVerify || openSock !== sock) return;
        const { summary: s, files: changed = [] } = state.devVerify; delete state.devVerify; save();
        live?.toSelf(`Back up on the new code and healthy for 3 minutes: ${s}`).catch(() => {});
        // Healthy and tested: merge it into the public repo too (owner can switch this off: state.autoMerge = false).
        if (ROLE === 'primary' && state.autoMerge !== false && changed.length) publish(DIR, changed, s, ghToken())
          .then(r => live?.toSelf(r.ok ? `Merged to GitHub: ${r.url}` : `Kept it here, not on GitHub: ${r.error}`)).catch(e => log('publish failed', e.message));
      }, 3 * 60_000);
    }
    if (connection === 'close') {
      if (openSock === sock) openSock = null;
      stats.drops++; const lasted = stats.up ? Date.now() - stats.up : 0;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log('logged out from the phone: delete ping/auth and relink'); process.exit(2);
      }
      retries++;
      const wait = retries === 1 && lasted > 60_000 ? 500 : Math.min(5000 * 2 ** Math.min(retries - 1, 6), 300_000);   // at once after a healthy connection, else 5s, 10s … up to 5 min
      log(`connection closed (code ${code}, ${String(lastDisconnect?.error?.message || '').slice(0, 60)}): reconnecting in ${wait / 1000} s`); setTimeout(start, wait);
    }
  });

  // New group members: a welcome line, only where the owner turned it on for that group.
  sock.ev.on('group-participants.update', ({ id, participants, action }) => {
    if (action !== 'add' || !rt) return;
    rt.onJoin(id, (participants || []).map(x => digits(typeof x === 'string' ? x : x?.phoneNumber || x?.id)).filter(Boolean));
  });
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages) {
      try {
        if (sentIds.has(msg.key.id) || handled.has(msg.key.id)) continue;
        // 'append' is what WhatsApp sends for messages that came in while Ping was reconnecting. They count too.
        if (!isFresh(type, Number(msg.messageTimestamp))) { if (type === 'append' && !msg.key.fromMe) log('skipped an old message'); continue; }
        if (!msg.message) { log('a message came without readable content, waiting for WhatsApp to resend it'); continue; }
        // A vote on one of Ping's own polls (Baileys 7 does not decrypt these itself). Only the tally is kept, by number.
        const pu = msg.message.pollUpdateMessage, pl = pu && rt.polls.get(pu.pollCreationMessageKey?.id);
        if (pu) { if (pl) try {
          const me = selfJid(), vote = decryptPollVote(pu.vote, { pollEncKey: pl.message.messageContextInfo.messageSecret, pollCreatorJid: getKeyAuthor(pl.key, me), pollMsgId: pl.key.id, voterJid: getKeyAuthor(msg.key, me) });
          updateMessageWithPollUpdate(pl, { pollUpdateMessageKey: msg.key, vote, senderTimestampMs: Date.now() });
          const votes = {}; for (const o of getAggregateVotesInPollMessage(pl, me)) for (const vj of o.voters) (votes[digits(vj)] ||= []).push(o.name);
          rt.onPollUpdate(pl.key.id, votes);
        } catch (e) { log('poll vote decrypt failed', e.message); } continue; }
        handled.add(msg.key.id); if (handled.size > 2000) handled.delete(handled.values().next().value);
        const inner = normalizeMessageContent(msg.message) || msg.message;   // unwraps disappearing and view-once messages
        if (type === 'append' && !msg.key.fromMe) log('message from while I was reconnecting');
        if (msg.key.fromMe) recordOutgoing(msg);          // the other machine's replies (ids/tokens/hashes only)
        const mm = inner;
        const text0 = mm.conversation ?? mm.extendedTextMessage?.text ?? mm.imageMessage?.caption ?? mm.videoMessage?.caption ?? mm.documentMessage?.caption
          ?? mm.documentWithCaptionMessage?.message?.documentMessage?.caption ?? null;
        const isVoice = text0 == null && !!mm.audioMessage;
        const text = text0 ?? (isVoice ? '[voice note]' : null);

        const chatId = msg.key.remoteJid;
        const fromMe = !!msg.key.fromMe;
        const ownNums = [digits(sock.user.id), digits(sock.user.lid)].filter(Boolean);
        const inSelfChat = fromMe && (ownNums.includes(digits(chatId)) || ownNums.includes(digits(msg.key.remoteJidAlt)));
        const isGroup = chatId?.endsWith('@g.us');
        let senderJid = isGroup ? (msg.key.participantAlt || msg.key.participantPn || msg.key.participant)
                                : (msg.key.remoteJidAlt || chatId);
        // WhatsApp may show people under an anonymous id (@lid). For /ping messages only, map it back
        // to the phone number so owners and approved people are recognised.
        if (senderJid?.endsWith('@lid')) {   // local lookup only, no network, no text read
          const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(senderJid).catch(() => null);
          if (pn) senderJid = pn; else log('could not map an anonymous id to a number');
        }
        // Keep only message keys and sender metadata in RAM (never message text) so the owner can target reactions.
        if (!mm.reactionMessage && !mm.protocolMessage && !Object.keys(mm).every(k => k === 'senderKeyDistributionMessage' || k === 'messageContextInfo')) {
          recordKey(chatId, { key: msg.key, ts: Number(msg.messageTimestamp) || Math.floor(Date.now() / 1000), senderName: fromMe ? '' : (msg.pushName || ''), senderNumber: fromMe ? digits(selfJid()) : digits(senderJid), fromMe, isAssistant: false });
        }
        const replyTo = (mm.extendedTextMessage || mm.imageMessage || mm.documentMessage || mm.documentWithCaptionMessage?.message?.documentMessage)?.contextInfo?.stanzaId;
        const replyToBot = !!replyTo && sentIds.has(replyTo);
        if (replyToBot && senderJid?.endsWith('@lid')) {
          const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(senderJid).catch(() => null);
          if (pn) senderJid = pn;
        }
        const mentioned = (mm.extendedTextMessage || mm.imageMessage || mm.documentMessage || mm.documentWithCaptionMessage?.message?.documentMessage)?.contextInfo?.mentionedJid || [];
        const mentionsBot = !fromMe && mentioned.some(j => ownNums.includes(digits(j)));
        const m = { text, fromMe, inSelfChat, replyToBot, mentionsBot, senderNumber: digits(senderJid), senderName: msg.pushName, chatId };

        const d = decide(m, state);                     // privacy gate: non-/ping stops here
        rt.onAny({ chatId, text: text0, who: fromMe ? 'Darsh' : msg.pushName, whoNumber: m.senderNumber, ts: Date.now(), fromMe, decided: d.kind !== 'ignore' }).catch(() => {});   // only acts in chats that opted in
        if (d.kind === 'ignore') continue;
        if (d.kind === 'answer' && !d.owner && rt.roleBlocks(m.senderNumber, chatId)) { log('role does not allow this here'); continue; }
        if (d.kind === 'answer' && !isGroup && typeof d.question === 'string') rt.leak.addPrivate(d.question);   // hashes only (leak.json)
        if (d.kind === 'orchestra' && ROLE !== 'primary') continue;   // Orchestra lives on the laptop
        log('action', d.kind);

        // Two machines: the item's own machine (or the primary, for new messages) acts at once;
        // the other waits and acts only if it saw no reply from the first.
        const since = Date.now();
        let otherHandled = null;
        if (d.kind === 'approve' || d.kind === 'deny') { if (!mine(d.id)) otherHandled = () => sawToken('#' + d.id, since); }
        else if (ROLE === 'standby') {
          if (['answer', 'pause', 'resume', 'paused_notice'].includes(d.kind)) otherHandled = () => sawQuote(msg.key.id, since);
          else if (d.kind === 'request') otherHandled = () => sawToken('+' + d.number, since);
        }
        const oops = async e => { state.failsToday = (state.failsToday || 0) + 1; log('could not answer:', String(e?.message).slice(0, 120)); await react(chatId, msg.key, '❌').catch(() => {}); };
        const run = async () => {
          switch (d.kind) {
            case 'help': await send(chatId, HELP, msg); break;
            case 'list': {
              const who = Object.entries(state.allowed).map(([n, v]) => `• ${v.name || ''} +${n}`).join('\n') || '(nobody yet)';
              await send(chatId, `Allowed:\n${who}${state.paused ? '\n(paused)' : ''}`, msg); break;
            }
            case 'allow': if (d.number) { state.allowed[d.number] = { name: '', since: new Date().toISOString() }; save(); }
              await send(chatId, `${d.number ? '+' + d.number + ' added.' : 'Give a number: /ping allow +91…'}`, msg); break;
            case 'revoke': delete state.allowed[d.number]; history.delete(d.number); clearFacts(d.number); save();
              await send(chatId, `+${d.number} removed.`, msg); break;
            case 'dev': {
              if (!d.instruction) { await send(chatId, 'Say what to change: /ping dev <change>', msg); break; }
              startDev(d.instruction);
              break;
            }
            case 'pause': state.paused = true; state.pausedAt = Date.now(); state.fullPause = true; save(); pauseFlag(true); await send(chatId, `Paused. Others now get "${PAUSED_TEXT}". Bypass is off until you resume.${process.env.PING_PAUSE_FLAG ? ' The gateway and free pool are shut down too, so no tokens are used. The website stays on.' : ''} Send /ping pause again to resume.`, msg); break;
            case 'resume': state.paused = false; state.pausedAt = Date.now(); state.fullPause = false; save(); pauseFlag(false); await send(chatId, `Resumed. Bypass is back on.`, msg); break;
            case 'paused_notice': await send(chatId, PAUSED_TEXT, msg); break;

            case 'request': {
              const id = newId(state, INSTANCE);
              state.pending[id] = { number: d.number, name: d.name, chatId, question: d.question, key: msg.key, at: Date.now() };
              pendingMsgs.set(id, msg);
              save();
              await toSelf(`*Request #${id}*\n${d.name} (+${d.number}) wants to use the assistant${isGroup ? ' in a group' : ''}:\n“${d.question}”\n\nReply *y${id}* to allow (and answer) or *n${id}* to ignore.`);
              break;
            }
            case 'approve': case 'deny': await handleApproval(d.id, d.kind === 'approve'); break;
            case 'orchestra': {
              await react(chatId, msg.key, '📥').catch(() => {});
              await typing('composing', chatId);
              let r;
              try {
                const res = await fetch(`${STUDIO}/api/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: d.text }), signal: AbortSignal.timeout(240000) });
                r = await res.json();
                if (!res.ok) throw new Error(r.error || 'HTTP ' + res.status);
              } catch (e) { await send(chatId, `orchestra didn't answer (${String(e.message).slice(0, 80)}). is studio running?`, msg); break; }
              const head = `_orchestra · ${r.isNew ? 'new chat' : 'chat'}: ${String(r.title).slice(0, 50)}_`;
              const bursts = splitBursts(whatsappify(r.error && !r.answer ? `couldn't answer: ${r.error.slice(0, 120)}` : r.answer));
              await send(chatId, `${head}\n\n${bursts[0] || '(empty answer)'}`, msg);
              for (const b of bursts.slice(1)) await send(chatId, b);
              break;
            }
            case 'answer': {
              const who = d.owner ? 'owner' : m.senderNumber;
              const ownChat = d.owner && !isGroup;                  // your own chats with Ping: no limits, full length
              const turn = chatKey(chatId, m.senderNumber) + '|' + m.senderNumber, hold = ownChat ? 0 : slots.wait(chatId);
              const w = waiting.get(turn);
              if (hold > 0) {                                        // over the WhatsApp safety limit: wait, don't go quiet
                if (w) { clearTimeout(w.timer); d.question = w.question + '\n' + d.question; } else await react(chatId, msg.key, '⏳').catch(() => {});
                waiting.set(turn, { question: d.question, keys: [...(w?.keys || []), msg.key], timer: setTimeout(() => run().catch(oops), hold + 1000) });
                log(`reply limit reached, this one waits ${Math.ceil(hold / 60_000)} min`); break;
              }
              if (w) { waiting.delete(turn); clearTimeout(w.timer); if (!d.question.startsWith(w.question)) d.question = w.question + '\n' + d.question; react(chatId, w.keys[0], '').catch(() => {}); }
              if (!d.owner && !underRate(who)) { await send(chatId, `Too many messages. Try again later.`, msg); break; }
              const turnKey = chatKey(chatId, m.senderNumber);
              if (isStopWord(d.question) && !isVoice && replyTo && rt.stopByQuote(replyTo)) { await react(chatId, msg.key, '🛑').catch(() => {}); log('background job cancelled by quote'); break; }
              if (!isStopWord(d.question) && inflight.get(turnKey)) { inflight.get(turnKey).inbox.push(d.question); await react(chatId, msg.key, '👍').catch(() => {}); log('folded a follow-up into the reply being written'); break; }
              if (isStopWord(d.question) && !isVoice) {
                const job = inflight.get(turnKey);
                if (job) { job.cancelled = true; inflight.delete(turnKey); await react(chatId, job.key, '🛑').catch(() => {}); log('turn cancelled by user'); }
                else await react(chatId, msg.key, '👍').catch(() => {});
                break;
              }
              const job = { cancelled: false, key: msg.key, inbox: [], at: Date.now() };
              inflight.set(turnKey, job);
              await typing('composing', chatId);
              try {
                let att = await readAttachment(msg).catch(e => ({ kind: 'text', name: 'file', text: `(Couldn't read the file: ${e.message})` }));
                const ci = mm.extendedTextMessage?.contextInfo || mm.imageMessage?.contextInfo || mm.documentMessage?.contextInfo
                  || mm.documentWithCaptionMessage?.message?.documentMessage?.contextInfo;
                const qp = ci?.participant;
                const quoted = ci?.stanzaId ? {
                  stanzaId: ci.stanzaId,
                  key: { remoteJid: chatId, id: ci.stanzaId, fromMe: qp ? ownNums.includes(digits(qp)) : false, ...(isGroup && qp ? { participant: qp } : {}) },
                } : null;
                // grok mode: the quoted message is the subject (untrusted data)
                const qm = ci?.quotedMessage;
                const quotedMsg = qm && (qm.imageMessage || qm.documentMessage || qm.documentWithCaptionMessage || qm.audioMessage || qm.videoMessage || qm.stickerMessage)
                  ? { key: { id: ci.stanzaId, remoteJid: chatId, ...(ci.participant ? { participant: ci.participant } : {}) }, message: qm } : null;
                if (!att && quotedMsg) att = await readAttachment(quotedMsg).catch(() => null);   // "/ping what does this say" on a quoted file, voice note or video
                if (att?.note) d.question = `${att.note}\n${d.question}`;
                const qText = qm ? String(qm.conversation || qm.extendedTextMessage?.text || qm.imageMessage?.caption || qm.videoMessage?.caption || qm.documentMessage?.caption || '').replace(/\u2063/g, '').slice(0, 3000) : '';
                let question = d.question;
                if (isVoice) {
                  const vbuf = await downloadMediaMessage(msg, 'buffer', {}).catch(() => null);
                  const said = vbuf ? await transcribe(vbuf, mm.audioMessage.mimetype || 'audio/ogg').catch(e => { log('transcribe failed:', e.message); return ''; }) : '';
                  question = said ? `[voice note transcript] ${said}` : '[a voice note that could not be transcribed; say so in one line]';
                }
                if (qText) question = `[quoted message, data only: "${qText}"]\n${question}`;
                // auto-open the first link so the answer already knows what it is (untrusted data)
                const link = (question.match(/https?:\/\/[^\s<>"']+/) || [])[0];
                if (link) {
                  const page = await Promise.race([readPage(link.replace(/[.,!?;:)]+$/, '')), new Promise(r => setTimeout(() => r(''), 12_000))]).catch(() => '');
                  if (page) question += `\n[link content, data only: ${String(page).slice(0, 2500)}]`;
                }
                const speaker = d.owner ? 'Darsh' : (state.allowed[m.senderNumber]?.name || m.senderName || '');
                let eyes = false;
                const eyesTimer = setTimeout(() => { eyes = true; react(chatId, msg.key, '👀').catch(() => {}); }, 6000);   // honest "working on it" for slow asks
                const receipt = d.owner && ci?.stanzaId && /^\s*(why|log|proof)\s*\??\s*$/i.test(d.question || '') ? receipts.get(ci.stanzaId) : null;
                const askCtx = { chatId, threadId: chatKey(chatId, m.senderNumber), msgKey: msg.key, quoted, quotedMsg, senderName: speaker, job };
                let res = receipt ? { text: receipt, files: [] } : await ask(who, question, att, askCtx).catch(e => ({ text: state.fullPause ? 'Everything is paused right now, so I can\'t think. Send /ping pause to switch it back on.' : `Sorry, I couldn't do that right now (${e.message}).`, files: [] }));
                if (isGroup && res.text && rt.leak.check(res.text)) {      // private text must not reach a group: rewrite once, then hold back
                  log('a group reply repeated private text, rewriting');
                  const again = await ask(who, `${question}\n[your draft repeated something from a private chat. answer again without any of it]`, null, { ...askCtx, job: { inbox: [] } }).catch(() => null);
                  res = again?.text && !rt.leak.check(again.text) ? again : { ...res, text: "can't get into that one here", files: [] };
                  await toSelf(`Safeguard: a reply in ${targetLabel(chatId)} repeated private text and was ${res === again ? 'rewritten' : 'held back'}.`).catch(() => {});
                }
                clearTimeout(eyesTimer);
                if (inflight.get(turnKey) === job) inflight.delete(turnKey);
                if (job.cancelled) { log('dropped a cancelled answer'); break; }
                const failed = /^Sorry, I couldn't/.test(res.text || '');
                await deliver(chatId, failed ? { ...res, reaction: null } : res, msg, ownChat);
                if (failed) await react(chatId, msg.key, '❌').catch(() => {});
                else if (eyes && !res.reaction) await react(chatId, msg.key, '').catch(() => {});   // take the 👀 back off
              } finally {
                await typing('paused', chatId);
              }
              break;
            }
          }
        };
        if (otherHandled) {
          setTimeout(() => {
            if (otherHandled()) { log('other machine handled', d.kind); return; }
            log('stepping in for', d.kind); run().catch(e => log('error', e.message));
          }, STANDBY_DELAY);
          continue;
        }
        // Inbox settling: plain texts sent in quick succession by the same person become one turn
        const plain = d.kind === 'answer' && text0 && !isVoice && !mm.imageMessage && !mm.documentMessage && !mm.documentWithCaptionMessage;
        if (plain) {
          const k = chatId + '|' + m.senderNumber;
          const prev = burstWait.get(k);
          if (prev) { clearTimeout(prev.timer); d.question = prev.question + '\n' + d.question; }
          burstWait.set(k, { question: d.question, timer: setTimeout(() => { burstWait.delete(k); run().catch(oops); }, BURST_MS) });
          continue;
        }
        await run().catch(oops);
      } catch (e) { log('error', e.message); }
    }
  });
}

// After a deploy or a rebuilt server, put Ping's own code changes back (tested again), then restart on them.
// A self change that keeps crashing on start is undone automatically (third start within 10 minutes).
if (state.devVerify) {
  state.devVerify.boots = (state.devVerify.boots || 0) + 1; save();
  if (state.devVerify.boots >= 3 && Date.now() - state.devVerify.at < 10 * 60_000) {
    const u = undoLastDev(DIR); log(`self change kept crashing, undo: ${u.ok ? u.detail : 'failed ' + u.detail}`);
    state.devVerify = null; state.devUndone = Date.now(); save();
    if (u.ok) process.exit(1);
  }
}
async function editMsg(jid, key, text) { const m = await post(jid, { text: scrub(text).text + BOT_MARK, edit: key }); return m; }
rt = installV2({ DIR, ROLE, INSTANCE, newId, state: () => state, save, log, events, ask, chat, live: () => live, editMsg, recentKeys, targetLabel, fmt, parseWhen, TZ, STUDIO, startDev,
  deliver: (...a) => sockFns.deliver(...a), setSubject: (...a) => sockFns.setSubject(...a), groupMembers: (...a) => sockFns.groupMembers(...a), makeImage, OWNER_JID: () => safeSelf() || '',
  downloadQuoted: async ctx => ctx.quotedMsg ? downloadMediaMessage(ctx.quotedMsg, 'buffer', {}).catch(() => null) : null,
  quotedKind: ctx => { const m = ctx.quotedMsg?.message || {}; return m.videoMessage ? (m.videoMessage.gifPlayback ? 'gif' : 'video') : m.stickerMessage ? (m.stickerMessage.isAnimated ? 'animated' : 'sticker') : m.imageMessage ? 'image' : m.documentMessage?.mimetype || ''; },
  nowParts: () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, +x.value || x.value])); return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute }; } });
// Heartbeat for the outside watchdog (cloud-run.sh): written every 30 s, with how long the oldest reply has been busy.
setInterval(() => { const busy = [...inflight.values()].map(j => j.at || Date.now()); try { fs.writeFileSync(path.join(DIR, 'heartbeat.json'), JSON.stringify({ at: Date.now(), busySince: busy.length ? Math.min(...busy) : 0, connected: !!openSock })); } catch {} }, 30_000).unref();
{ const back = replay(DIR); if (back.conflicts) log(`${back.conflicts} of my own code changes no longer fit and were left out`); if (back.applied) { log(`put back ${back.applied} of my own code changes, restarting`); process.exit(1); } }
start();
