// Ping's everyday sense, kept pure so it can be tested: the owner's local time, which tools a message needs,
// how much of the chat to carry along, and when a reply has to wait.
export const TZ = process.env.PING_TZ || 'Asia/Kolkata';

/** "+05:30" for the owner's time zone at that moment. */
export function tzOffset(t = Date.now(), tz = TZ) {
  const n = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date(t)).find(p => p.type === 'timeZoneName').value.replace('GMT', '');
  return n || '+00:00';
}
const partOfDay = h => h < 5 ? 'late night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night';
const ago = ms => { const m = Math.round(ms / 60_000); return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} hours` : `${Math.round(m / 1440)} days`; };

/** One line telling the model what time it is for the owner, and how long the chat has been quiet. */
export function nowLine(t = Date.now(), lastAt = 0, tz = TZ) {
  const d = new Date(t), hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(d));
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d).toLowerCase();
  return `[now: ${day}, ${time} (${partOfDay(hour)}), ${tz}, UTC${tzOffset(t, tz)}${lastAt && t - lastAt > 30 * 60_000 ? `; their last message here was ${ago(t - lastAt)} ago` : ''}]`;
}

/** A time without an offset is the owner's local time, never the server's. */
export function withZone(when, now = Date.now(), tz = TZ) {
  const s = String(when ?? '').trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) return when;
  const guess = Date.parse(s.replace(/T(\d):/, 'T0$1:') + tzOffset(now, tz));
  return Number.isNaN(guess) ? when : new Date(Date.parse(s.replace(/T(\d):/, 'T0$1:') + tzOffset(guess, tz))).toISOString();
}

// ── Tools: a few every time, the rest only when the message is about them (each one costs tokens on every step) ──
export const CORE = new Set(['web_search', 'read_webpage', 'remember_fact', 'schedule_reminder', 'list_scheduled', 'change_scheduled', 'cancel_scheduled', 'check_yourself']);
const WHEN = {
  search_papers: /paper|research|study|studies|journal|citation|doi|literature|survey/i, search_arxiv: /arxiv|preprint|paper/i,
  github_read: /github|\brepo|issue|pull request|\bpr\b|commit/i,
  notion_search: /notion/i, notion_read: /notion/i, notion_create_page: /notion/i,
  airtable_bases: /airtable/i, airtable_records: /airtable/i, airtable_add: /airtable/i,
  get_weather: /weather|rain|temperature|forecast|humid|garmi|barish|mausam/i,
  create_pdf: /\bpdf\b|document|resume|\bcv\b|letter/i, create_file: /\bfile\b|\.(txt|md|csv|html|json|py|js)\b|\bcsv\b|script|\bcode\b|program/i,
  generate_image: /image|picture|photo|\bpic\b|draw|logo|poster|wallpaper|sticker|meme/i, create_poll: /\bpoll\b|vote/i, upi_request: /\bupi\b|split|\bpay|rupee|₹|\brs\b/i,
  voice_reply: /voice|\baudio\b|speak|say it|bol ke/i, forget_fact: /forget|remove that|don'?t remember|bhool/i,
  use_browser: /browser|website|\bsite\b|open |log ?in|book|order|fill|form|cart|\bbuy\b/i,
  schedule_message: /schedul|message|\bmsg\b|text |send|tell |wish|bhej/i, save_contact: /contact|save|number/i,
  edit_own_code: /\bcode\b|your(self|\s+own)|behav|change (how|your|the way)|fix|bug|update|add (a |an )?(feature|command)|upgrade/i, read_own_code: /\bcode\b|source|how do you|your(self|\s+own)|\bfix\b|bug/i, undo_last_change: /undo|revert|roll ?back/i,
  decide_request: /approve|decline|reject|allow|deny|#\d|request/i, list_waiting: /waiting|pending|request|approv/i, manage_access: /access|allow|remove|bypass|owner|who can|pause|resume|\badd\b|block/i,
  read_whatsapp_chat: /\bchat|messages?\b|conversation|read|said|kya bola/i, delete_whatsapp_message: /delete|remove|unsend/i, delete_whatsapp_chat: /delete|clear/i, react_message: /react|emoji/i,
};
export const MORE_TOOL = { type: 'function', function: { name: 'more_tools', description: 'Load the rest of your tools when the ones you have cannot do what was asked. Call this before ever saying you cannot do something.', parameters: { type: 'object', properties: {} } } };
/** `recent` is the last exchange, so "do it" still finds the tool being talked about. */
export function pickTools(all, text, recent = '') {
  const t = `${recent}\n${text}`, on = all.filter(s => CORE.has(s.function.name) || WHEN[s.function.name]?.test(t));
  return on.length === all.length ? all : [...on, MORE_TOOL];
}

/** Newest turns that fit, starting at a user turn. Long old messages are shortened. */
export function trimHistory(h, { chars = 6000, each = 1200, turns = 10 } = {}) {
  const out = []; let left = chars;
  for (const m of [...h].slice(-turns * 2).reverse()) {
    const c = m.content.length > each ? m.content.slice(0, each) + ' …' : m.content;
    if (c.length > left) break; left -= c.length; out.unshift({ role: m.role, content: c });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

// ── Ban safety: at most `perChat` replies per chat and `total` overall every 10 minutes. Over that a message waits its turn, it is never dropped ──
export function createSlots({ perChat = 6, total = 30, win = 600_000 } = {}) {
  let log = [];
  const clean = now => { log = log.filter(e => now - e.t < win); };
  return {
    take(jid, now = Date.now()) { clean(now); log.push({ t: now, jid }); },
    /** ms until this chat may get another reply; 0 = now */
    wait(jid, now = Date.now()) {
      clean(now); const own = log.filter(e => e.jid === jid);
      const a = own.length >= perChat ? own[own.length - perChat].t + win - now : 0, b = log.length >= total ? log[log.length - total].t + win - now : 0;
      return Math.max(0, a, b);
    },
  };
}

/** Cut at the end of a sentence, so a long reply never stops mid-thought. */
export function shorten(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max), end = Math.max(cut.lastIndexOf('\n'), ...[...cut.matchAll(/[.!?](?=\s)/g)].map(m => m.index + 1));
  return (end > max * .4 ? cut.slice(0, end) : cut.replace(/\s+\S*$/, '') + ' …').trim();
}

/** Messages that arrived while Ping was reconnecting are answered too, unless they are old. */
export const isFresh = (type, ts, now = Date.now()) => type === 'notify' || (type === 'append' && ts > 0 && now - ts * 1000 < 30 * 60_000);
