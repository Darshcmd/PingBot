// Ping's privacy + permission rules, kept pure (no WhatsApp, no network) so they can be tested.
//
// THE PRIVACY RULE: a message is only looked at if its text starts with the trigger.
// Anything else returns { kind: 'ignore' } before the text is stored, logged or sent anywhere.

export const TRIGGER = '/darsh';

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

/**
 * Decide what to do with one incoming message.
 * m = { text, fromMe, inSelfChat, senderNumber, senderName, chatId }
 * state = { allowed: {number: {...}}, pending: {id: {...}}, paused }
 */
export function decide(m, state) {
  // Approval replies are only read in the owner's own "Message yourself" chat.
  if (m.fromMe && m.inSelfChat && typeof m.text === 'string') {
    const a = m.text.trim().match(/^([yn])\s*#?(\d+)$/i);
    if (a) return { kind: a[1].toLowerCase() === 'y' ? 'approve' : 'deny', id: Number(a[2]) };
  }

  const body = stripTrigger(m.text);
  if (body === null) return { kind: 'ignore' };               // privacy: never look further

  if (m.fromMe) {
    const [cmd, ...args] = body.split(/\s+/);
    switch ((cmd || '').toLowerCase()) {
      case 'allow':  return { kind: 'allow', number: digits(args.join('')) };
      case 'revoke': return { kind: 'revoke', number: digits(args.join('')) };
      case 'list':   return { kind: 'list' };
      case 'dev':    return { kind: 'dev', instruction: args.join(' ') };
      case 'pause':  return { kind: 'pause' };
      case 'resume': return { kind: 'resume' };
      case 'help': case '': return { kind: 'help' };
      default:       return { kind: 'answer', question: body, owner: true };
    }
  }

  if (state.paused) return { kind: 'ignore' };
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
Ask naturally for reminders or scheduled messages, e.g. /darsh remind me at 7am to call mom
In this chat: y<id> approves a request, n<id> ignores it.
Only messages starting with /darsh are ever read.`;
