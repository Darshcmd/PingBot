// Extra tools: WhatsApp polls, UPI payment requests, voice-note replies.
// Each returns { note, file? } like the other tools. A "file" may also be a poll or a voice note.
import QRCode from 'qrcode';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const VOICE = process.env.PING_VOICE || 'Aman';   // macOS voice; Indian English by default

export const EXTRA_TOOL_SPECS = [
  { type: 'function', function: {
      name: 'create_poll', description: 'Send a WhatsApp poll people can vote on. Use when asked for a poll or to let a group decide between options.',
      parameters: { type: 'object', properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' }, description: '2 to 12 short options' },
        multiple: { type: 'boolean', description: 'true if people may pick more than one option' } }, required: ['question', 'options'] } } },
  { type: 'function', function: {
      name: 'upi_request', description: 'Make a UPI payment REQUEST (pay link + QR code) for someone to pay in their own UPI app, e.g. for splitting a bill. It never pays anything. Only use a UPI ID the payee gave in this chat; never guess one.',
      parameters: { type: 'object', properties: {
        vpa: { type: 'string', description: 'UPI ID to be paid, e.g. name@okhdfcbank' },
        name: { type: 'string', description: 'Payee name' },
        amount: { type: 'number', description: 'Amount in rupees (optional)' },
        note: { type: 'string', description: 'Short note, e.g. "pizza split"' } }, required: ['vpa'] } } },
  { type: 'function', function: {
      name: 'voice_reply', description: 'Reply as a WhatsApp voice note instead of text. Use when the person asks for a voice note or to hear the answer.',
      parameters: { type: 'object', properties: { text: { type: 'string', description: 'What to say, plain words, under 600 characters' } }, required: ['text'] } } },
];

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function makePoll({ question, options, multiple } = {}) {
  const values = [...new Set((Array.isArray(options) ? options : []).map(o => clean(o, 100)).filter(Boolean))].slice(0, 12);
  const name = clean(question, 255);
  if (!name || values.length < 2) throw new Error('a poll needs a question and at least 2 different options');
  return { kind: 'poll', poll: { name, values, selectableCount: multiple ? 0 : 1 }, fileName: 'poll' };
}

export function upiLink({ vpa, name, amount, note } = {}) {
  const pa = clean(vpa, 100);
  if (!/^[\w.-]{1,}@[a-zA-Z][\w.-]{1,}$/.test(pa)) throw new Error('that UPI ID does not look right (expected something like name@bank)');
  const p = new URLSearchParams({ pa, cu: 'INR' });
  if (name) p.set('pn', clean(name, 60));
  if (amount != null && amount !== '') {
    const a = Number(amount);
    if (!(a > 0 && a < 100000)) throw new Error('amount must be between 0 and 1,00,000 rupees');
    p.set('am', a.toFixed(2));
  }
  if (note) p.set('tn', clean(note, 60));
  return 'upi://pay?' + p.toString().replace(/\+/g, '%20');
}

export async function makeUpi(args) {
  const link = upiLink(args);
  const buffer = await QRCode.toBuffer(link, { width: 512, margin: 2 });
  return { link, file: { buffer, fileName: 'upi.png', mimetype: 'image/png', kind: 'image' } };
}

/** Text to a WhatsApp voice note (OGG/Opus) with the Mac's built-in voice. Offline and free. */
export async function makeVoice({ text } = {}) {
  const words = clean(text, 600);
  if (!words) throw new Error('nothing to say');
  if (process.platform !== 'darwin') throw new Error('voice notes only work on the Mac');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ping-voice-'));
  try {
    const aiff = path.join(tmp, 'v.aiff'), ogg = path.join(tmp, 'v.ogg');
    await run('/usr/bin/say', ['-v', VOICE, '-o', aiff, words], { timeout: 60_000 })
      .catch(() => run('/usr/bin/say', ['-o', aiff, words], { timeout: 60_000 }));
    const ffmpeg = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(f => fs.existsSync(f)) || 'ffmpeg';
    await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', aiff, '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', ogg], { timeout: 60_000 });
    return { buffer: fs.readFileSync(ogg), fileName: 'voice.ogg', mimetype: 'audio/ogg; codecs=opus', kind: 'voice', checkText: words };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export async function runExtraTool(name, args = {}) {
  if (name === 'create_poll') return { file: makePoll(args), note: 'Poll sent. Do not repeat the options in text.' };
  if (name === 'upi_request') { const { link, file } = await makeUpi(args); return { file, note: `QR code sent. Pay link (send it as text too, as a backup): ${link}. Remind them this only requests money; they pay in their own UPI app.` }; }
  if (name === 'voice_reply') return { file: await makeVoice(args), note: 'Voice note sent. Reply with nothing else, or one very short line.' };
  return null;
}
