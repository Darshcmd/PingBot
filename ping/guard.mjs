// Outbound secret guard: secrets never leave Ping, in any chat, in any format.
// Every text Ping sends and every file it attaches goes through here first.

const SECRET = [
  /\bgsk_[A-Za-z0-9]{20,}/g,                         // Groq
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g,         // OpenAI / Anthropic / Codiv style
  /\bAIza[0-9A-Za-z_-]{30,}/g,                       // Google
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,                   // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bnvapi-[A-Za-z0-9_-]{30,}/g,                     // NVIDIA
  /\bthk_[A-Za-z0-9_]{20,}/g,                        // Token Harbor
  /\bgnk-[A-Za-z0-9-]{20,}/g,                        // Gonka
  /\bhf_[A-Za-z0-9]{30,}/g,                          // Hugging Face
  /\bxox[bap]-[A-Za-z0-9-]{20,}/g,                   // Slack
  /\b(?:eyJ[A-Za-z0-9_-]{10,}\.){2}[A-Za-z0-9_-]{10,}/g, // JWTs
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b[A-Fa-f0-9]{64,}\b/g,                           // long hex (encryption keys)
  /(api[_ -]?key|token|secret|password|passwd)\s*[:=]\s*\S{12,}/gi,
];

const runtime = new Set();
/** Remember a live secret (gateway keys etc.) so it is redacted even if it has no known shape. */
export function registerSecret(v) { const s = String(v || ''); if (s.length >= 8) runtime.add(s); }

/** Returns { text, hit }: text with every secret replaced by [redacted]. */
export function scrub(text) {
  let hit = false;
  let t = String(text ?? '');
  for (const re of SECRET) t = t.replace(re, () => { hit = true; return '[redacted]'; });
  for (const s of runtime) if (t.includes(s)) { hit = true; t = t.split(s).join('[redacted]'); }
  return { text: t, hit };
}

/** True when a file's text content holds a secret. Text that can't be checked counts as unsafe. */
export function fileHasSecret(text) {
  if (text == null) return false;
  return scrub(text).hit;
}

// Claims a reply may only make when the matching tool really worked this turn. Free models like to say "done" without doing it.
const CLAIMS = [
  [/\b(reminder (is )?set|i'?ll remind|will remind you|reminding you at|scheduled (it|that|the message|for)|i'?ve scheduled|set a reminder)\b/i, /^(schedule_(reminder|message)|remind|wake_me|birthday)$/],
  [/\b(cancel+ed (it|that|the)|removed the reminder|deleted the reminder)\b/i, /^(cancel_scheduled|job_control|remind|note)$/],
  [/\b(i'?ve (saved|noted|remembered)|i'?ll remember|saved (it|that) to memory|noted that down)\b/i, /^(remember_fact|note|list|birthday|habit)$/],
  [/\b(i'?ve forgotten|forgot (it|that) as asked|removed (it|that) from memory)\b/i, /^(forget_fact|note)$/],
];
/** Returns what the reply claims without proof, or ''. `worked` is the set of tool names that succeeded this turn. */
export function unprovenClaim(text, worked) {
  for (const [say, tool] of CLAIMS) { const m = String(text || '').match(say); if (m && ![...worked].some(n => tool.test(n))) return m[0]; }
  return '';
}
