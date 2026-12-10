// Ping's privacy + permission rules, kept pure (no WhatsApp, no network) so they can be tested.
//
// THE PRIVACY RULE: a message is only looked at if its text starts with the trigger.
// Anything else returns { kind: 'ignore' } before the text is stored, logged or sent anywhere.

export const PAUSED_TEXT = 'Bot has been paused by darsh';
export const TRIGGER = '/darsh';
/** Owner-only: "/ping <text>" (or "/darsh /ping <text>") goes straight to an Orchestra chat. */
export const ORCHESTRA_TRIGGER = '/ping';
export function stripOrchestra(text) {
  if (typeof text !== 'string') return null;
  const m = text.trimStart().match(/^\/ping(?:\s+([\s\S]*))?$/i);   // "/pingpong" is not the trigger
  return m ? (m[1] || '').trim() : null;
}
/** Invisible mark at the end of every assistant message, so neither machine answers the other's replies. */
export const BOT_MARK = '⁣';

/** Strip the trigger; returns the rest, or null if the message isn't for Ping. */
export function stripTrigger(text) {
  if (typeof text !== 'string') return null;
  const t = text.trimStart();
  if (t.slice(0, TRIGGER.length).toLowerCase() !== TRIGGER) return null;
  const rest = t.slice(TRIGGER.length);
  if (rest !== '' && !/^\s/.test(rest)) return null;        // "/darshan" is not the trigger
  return rest.trim();
}

/** Digits only, so "+91 98765-43210" and "919876543210@s.whatsapp.net" compare equal. */
export function digits(s) {
  return String(s ?? '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

/** Key for per-chat thread context: group JID for groups, normalized peer number for DMs. */
export function chatKey(chatId, senderNumber) {
  return chatId?.endsWith('@g.us') ? chatId : (digits(senderNumber) || chatId);
}

const EMOJI_RE = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3]/u;
const GRAPHEME = new Intl.Segmenter('en', { granularity: 'grapheme' });

function firstEmoji(s) {
  const clean = String(s || '').trim();
  if (!clean || !EMOJI_RE.test(clean) || /[a-z]{2,}/i.test(clean)) return null;
  for (const { segment } of GRAPHEME.segment(clean)) {
    if (EMOJI_RE.test(segment)) return segment;
  }
  return null;
}

/** Extract an optional [react:EMOJI] prefix or suffix from an assistant reply. */
export function parseReaction(text) {
  const s = String(text ?? '').trim();
  const pre = s.match(/^\[react:\s*([^\]]+)\]\s*([\s\S]*)$/i);
  if (pre) return { reaction: firstEmoji(pre[1]), text: pre[2].trim() };
  const suf = s.match(/^([\s\S]*?)\s*\[react:\s*([^\]]+)\]$/i);
  if (suf) return { reaction: firstEmoji(suf[2]), text: suf[1].trim() };
  return { reaction: null, text: s };
}

/**
 * Decide what to do with one incoming message.
 * m = { text, fromMe, inSelfChat, senderNumber, senderName, chatId }
 * state = { allowed: {number: {...}}, pending: {id: {...}}, paused }
 */
export function decide(m, state) {
  const isOwner = !!m.fromMe || (state.owners || []).includes(digits(m.senderNumber));

  // Approval replies without the trigger are only read in the linked account's own "Message yourself" chat.
  if (m.fromMe && m.inSelfChat && typeof m.text === 'string') {
    const a = m.text.trim().match(/^(y|yes|n|no)\s*#?(\d+)$/i);
    if (a) return { kind: /^y/i.test(a[1]) ? 'approve' : 'deny', id: Number(a[2]) };
  }

  // A reply to one of the assistant's own messages counts as talking to it, no trigger needed.
  if (typeof m.text === 'string' && m.text.endsWith(BOT_MARK)) return { kind: 'ignore' };   // the assistant's own words
  let body = stripTrigger(m.text);
  // Owner's private chats with the assistant ("Message yourself", or an owner number's DM): everything is for it.
  const ownerChat = isOwner && !String(m.chatId || '').endsWith('@g.us') && (m.inSelfChat || !m.fromMe);
  if (body === null && ownerChat && typeof m.text === 'string' && m.text.trim()) body = m.text.trim();
  // "Bypass" people: in their own chat with the assistant, no trigger needed. No owner powers.
  const n0 = digits(m.senderNumber);
  if (body === null && !isOwner && !m.fromMe && !state.paused && state.allowed?.[n0]?.bypass && !String(m.chatId || '').endsWith('@g.us') && typeof m.text === 'string' && m.text.trim()) body = m.text.trim();
  if (body === null && m.replyToBot && typeof m.text === 'string' && m.text.trim()) body = m.text.trim();
  if (body === null) {
    // "/ping ..." is the owner's line to Orchestra; anyone else's /ping is never read.
    const o = isOwner ? stripOrchestra(m.text) : null;
    return o ? { kind: 'orchestra', text: o } : { kind: 'ignore' };
  }               // privacy: never look further

  if (isOwner) {
    const o = stripOrchestra(body);
    if (o !== null) return o ? { kind: 'orchestra', text: o } : { kind: 'answer', question: 'help', owner: true };
    if (/^(pause|stop)$/i.test(body)) return { kind: state.paused ? 'resume' : 'pause' };   // /darsh pause toggles
    if (/^(resume|unpause|start)$/i.test(body)) return { kind: 'resume' };
    const a = body.match(/^(y|yes|n|no)\s*#?(\d+)$/i);       // "/darsh y12" works from any owner number
    if (a) return { kind: /^y/i.test(a[1]) ? 'approve' : 'deny', id: Number(a[2]) };
    return { kind: 'answer', question: body || 'help', owner: true };   // everything else: the assistant decides
  }

  if (state.paused) return body ? { kind: 'paused_notice' } : { kind: 'ignore' };   // everyone else hears it is paused
  if (!body) return { kind: 'ignore' };
  const n = digits(m.senderNumber);
  if (n && state.allowed[n]) return { kind: 'answer', question: body, owner: false };
  const already = Object.values(state.pending).some(p => p.number === n);
  if (already) return { kind: 'ignore' };                     // one request at a time
  return { kind: 'request', number: n, name: m.senderName || n, question: body };
}

export const HELP = `Commands (owner only)
/darsh <question>: ask anywhere
/darsh allow <number>: let someone use the assistant
/darsh revoke <number>: remove them
/darsh list: who can use it
/darsh pause | resume: off/on for others
/darsh dev <change>: edit my own code (asks you first, tests, then restarts)
/ping <text>: send it to your Orchestra chats (it picks the right chat) and get the answer here
Ask naturally for reminders or scheduled messages, e.g. /darsh remind me at 7am to call mom
In this chat: y<id> approves a request, n<id> ignores it.
Your own chats with me need no /darsh. Elsewhere, only /darsh messages and replies to me are read.`;

/** WhatsApp-native formatting: code stays exact; **bold** -> *bold*, # header -> *header*, [label](url) -> label (url), no em dashes. */
export function whatsappify(text) {
  const parts = String(text ?? '').split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts.map((seg, i) => i % 2 ? seg : seg
    .replace(/\[([^\]\n]{1,120})\]\((https?:\/\/(?:[^\s()]+|\([^\s()]*\))+)\)/g, (_, l, u) => (l.trim() === u.trim() ? u : `${l.trim()} (${u})`))
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/\s*\u2014\s*/g, ', ')
    .replace(/\u2013/g, '-')).join('').trim();
}

/** Split a reply into chat-sized bursts (blank-line separated), at most `max`; code blocks stay whole. */
export function splitBursts(text, max = 3) {
  const s = String(text ?? '').trim();
  if (!s) return [];
  if (s.includes('```') || s.length > 1500) return [s];
  const parts = s.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  if (parts.length <= max) return parts;
  return [...parts.slice(0, max - 1), parts.slice(max - 1).join('\n\n')];
}

// ---- reliability helpers (pure, no WhatsApp; network is only whatever `fn` does) ----

/** HTTP statuses worth one more try: rate limits and gateway/proxy hiccups. */
const RETRY_STATUS = new Set([408, 425, 429, 502, 503, 504]);
/**
 * True when an error (or HTTP status) is a blip worth retrying: Node's "fetch failed", connection
 * resets/refusals while the gateway restarts, DNS hiccups. Timeouts are NOT retried: they already
 * waited the full time, and retrying would just double the wait.
 */
export function isTransient(e) {
  if (typeof e === 'number') return RETRY_STATUS.has(e);
  if (!e || e.name === 'TimeoutError' || e.name === 'AbortError') return false;
  const code = e.code || e.cause?.code || '';
  return /fetch failed|socket hang up|other side closed|ECONNRESET|ECONNREFUSED|EAI_AGAIN|EPIPE|UND_ERR_SOCKET|UND_ERR_CONNECT/i
    .test(`${e.message || ''} ${code}`);
}

/**
 * Run `fn` up to `tries` times with exponential backoff (delayMs, 2x, 4x...).
 * Retries when it throws an error `retryError` accepts, or returns a value `retryValue` accepts.
 * The last attempt's result (or error) is returned as-is.
 */
export async function withRetry(fn, { tries = 3, delayMs = 1500, retryError = isTransient, retryValue = () => false,
  onRetry = () => {}, sleep = (ms) => new Promise(r => setTimeout(r, ms)) } = {}) {
  for (let i = 1; ; i++) {
    let v;
    try { v = await fn(i); }
    catch (e) {
      if (i >= tries || !retryError(e)) throw e;
      onRetry(i, e); await sleep(delayMs * 2 ** (i - 1)); continue;
    }
    if (i < tries && retryValue(v)) { onRetry(i, null); await sleep(delayMs * 2 ** (i - 1)); continue; }
    return v;
  }
}

/** A short, human reason for a failed answer, instead of raw "fetch failed" / stack-ish text. */
export function friendlyError(e) {
  const msg = String(e?.message || e || '');
  if (e?.name === 'TimeoutError' || /timeout|timed out|aborted/i.test(msg)) return 'the AI took too long, try again';
  if (isTransient(e)) return "couldn't reach the AI right now, try again in a minute";
  if (/\b429\b|rate.?limit|quota/i.test(msg)) return 'the AI is rate limited right now, try again in a bit';
  return msg.slice(0, 120) || 'unknown error';
}
