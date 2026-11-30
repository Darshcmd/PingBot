// Ping — WhatsApp assistant on the owner's number (Baileys = WhatsApp "Linked device").
// Privacy: every message goes through rules.decide() first; anything not starting with /darsh
// is dropped there — never logged, stored or sent to an AI.
import { makeWASocket, useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestBaileysVersion, jidNormalizedUser, downloadMediaMessage } from 'baileys';
import { TOOL_SPECS, runTool } from './tools.mjs';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { decide, digits, HELP } from './rules.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const STATE_FILE = path.join(DIR, 'state.json');
const GATEWAY = process.env.PING_GATEWAY || 'http://127.0.0.1:3425/v1/chat/completions';
const GATEWAY_KEY = process.env.PING_GATEWAY_KEY || 'magpie';
const MODEL = process.env.PING_MODEL || 'group/coder';
const HISTORY_TURNS = 6;                    // per person, in memory only, /darsh messages only
const RATE_PER_HOUR = 30;                   // per non-owner person

// Personality lives in personality.md — edit it any time; it's re-read on every request.
const personality = () => { try { return fs.readFileSync(path.join(DIR, 'personality.md'), 'utf8'); } catch { return "You are Darsh's assistant. Be brief."; } };
const log = (...a) => console.log(new Date().toISOString(), ...a);   // never logs message text

// ---- state (allowed people, pending requests) — no message history is persisted ----
let state = { allowed: {}, pending: {}, nextId: 1, paused: false };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
const save = () => { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)); fs.chmodSync(STATE_FILE, 0o600); };

const history = new Map();                  // number -> [{role, content}] (RAM only)
const rate = new Map();                     // number -> [timestamps]
const sentIds = new Set();                  // our own outgoing messages, to avoid loops
const pendingMsgs = new Map();              // request id -> original /darsh message (RAM only, for its attachment)

const TOOLS_NOTE = `\n\nYou can make things with tools: create_pdf (PDF documents), create_file (txt/md/csv/html/code files), generate_image (pictures). When asked for a file or image, call the tool — never say you can't make files. After a tool runs, reply with at most one short line, or nothing.`;

// attachment = { kind: 'text', name, text } | { kind: 'image', dataUrl } (only from /darsh messages)
async function ask(number, question, attachment) {
  const h = history.get(number) || [];
  let userContent = question || 'See the attachment.';
  if (attachment?.kind === 'text') userContent = `${userContent}\n\n[Attached file: ${attachment.name}]\n${attachment.text}`;
  const userMsg = attachment?.kind === 'image'
    ? { role: 'user', content: [{ type: 'text', text: userContent }, { type: 'image_url', image_url: { url: attachment.dataUrl } }] }
    : { role: 'user', content: userContent };
  const messages = [{ role: 'system', content: personality() + TOOLS_NOTE }, ...h, userMsg];
  const files = [];
  for (let round = 0; round < 4; round++) {
    const r = await fetch(GATEWAY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GATEWAY_KEY}` },
      body: JSON.stringify({ model: MODEL, messages, tools: TOOL_SPECS, max_tokens: 1500 }),
      signal: AbortSignal.timeout(240_000),
    });
    const j = await r.json().catch(() => ({}));
    const msg = j?.choices?.[0]?.message;
    if (!msg) throw new Error(j?.error?.message || `gateway HTTP ${r.status}`);
    if (msg.tool_calls?.length) {
      messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
      for (const tc of msg.tool_calls) {
        let note;
        try {
          const out = await runTool(tc.function.name, JSON.parse(tc.function.arguments || '{}'));
          if (out.file) files.push(out.file);
          note = out.note;
        } catch (e) { note = `Failed: ${e.message}`; }
        log('tool', tc.function.name, note.startsWith('Failed') ? 'failed' : 'ok');
        messages.push({ role: 'tool', tool_call_id: tc.id, content: note });
      }
      continue;
    }
    const answer = (msg.content || '').trim().replace(/^\/darsh\b\s*/i, ''); // never echo the trigger (loop guard)
    const summary = typeof userContent === 'string' ? userContent.slice(0, 2000) : question;
    history.set(number, [...h, { role: 'user', content: summary }, { role: 'assistant', content: answer || '(sent a file)' }].slice(-HISTORY_TURNS * 2));
    return { text: answer, files };
  }
  return { text: files.length ? '' : 'That took too many steps. Try asking more simply.', files };
}

// Read an attachment from a /darsh message (called only after the privacy gate passed).
async function readAttachment(msg) {
  const doc = msg.message?.documentMessage || msg.message?.documentWithCaptionMessage?.message?.documentMessage;
  const img = msg.message?.imageMessage;
  if (!doc && !img) return null;
  const buf = await downloadMediaMessage(msg, 'buffer', {});
  if (img) return { kind: 'image', dataUrl: `data:${img.mimetype || 'image/jpeg'};base64,${buf.toString('base64')}` };
  const name = doc.fileName || 'file', mime = doc.mimetype || '';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) {
    const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js');
    return { kind: 'text', name, text: (await pdfParse(buf)).text.slice(0, 30000) };
  }
  if (mime.startsWith('text/') || /\.(txt|md|csv|json|html|py|js|ts)$/i.test(name)) return { kind: 'text', name, text: buf.toString('utf8').slice(0, 30000) };
  return { kind: 'text', name, text: '(This file type can’t be read. Supported: PDF, text, images.)' };
}

function underRate(number) {
  const now = Date.now(), t = (rate.get(number) || []).filter(x => now - x < 3_600_000);
  if (t.length >= RATE_PER_HOUR) return false;
  t.push(now); rate.set(number, t); return true;
}

async function start() {
  const { state: auth, saveCreds } = await useMultiFileAuthState(path.join(DIR, 'auth'));
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  const sock = makeWASocket({
    auth, version, browser: Browsers.macOS('Ping'),
    logger: pino({ level: 'silent' }), markOnlineOnConnect: false, syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,      // never pull old chats
  });
  sock.ev.on('creds.update', saveCreds);

  const send = async (jid, text, quoted) => {
    const m = await sock.sendMessage(jid, { text }, quoted ? { quoted } : undefined);
    if (m?.key?.id) sentIds.add(m.key.id);
  };
  const deliver = async (jid, res, quoted) => {
    for (const f of res.files || []) {
      const content = f.kind === 'image' ? { image: f.buffer, mimetype: f.mimetype } : { document: f.buffer, mimetype: f.mimetype, fileName: f.fileName };
      const m = await sock.sendMessage(jid, content, quoted ? { quoted } : undefined);
      if (m?.key?.id) sentIds.add(m.key.id);
    }
    if (res.text) await send(jid, res.text, quoted);
  };
  const selfJid = () => jidNormalizedUser(sock.user.id);
  const toSelf = (text) => send(selfJid(), text);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      const png = path.join(DIR, 'link-whatsapp.png');
      await QRCode.toFile(png, qr, { width: 420 });
      log('QR ready — scan it: WhatsApp → Settings → Linked devices → Link a device. File:', png);
      if (process.env.PING_OPEN_QR !== '0') execFile('open', [png]);
    }
    if (connection === 'open') {
      fs.rmSync(path.join(DIR, 'link-whatsapp.png'), { force: true });
      log('connected as', digits(sock.user.id).slice(0, 4) + '…');
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log('logged out from the phone — delete ping/auth and relink'); process.exit(2);
      }
      log('connection closed (code', code, ') — reconnecting'); setTimeout(start, 5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        if (!msg.message || sentIds.has(msg.key.id)) continue;
        const mm = msg.message;
        const text = mm.conversation ?? mm.extendedTextMessage?.text ?? mm.imageMessage?.caption ?? mm.documentMessage?.caption
          ?? mm.documentWithCaptionMessage?.message?.documentMessage?.caption ?? null;

        const chatId = msg.key.remoteJid;
        const fromMe = !!msg.key.fromMe;
        const ownNums = [digits(sock.user.id), digits(sock.user.lid)].filter(Boolean);
        const inSelfChat = fromMe && (ownNums.includes(digits(chatId)) || ownNums.includes(digits(msg.key.remoteJidAlt)));
        const isGroup = chatId?.endsWith('@g.us');
        const senderJid = isGroup ? (msg.key.participantAlt || msg.key.participantPn || msg.key.participant)
                                  : (msg.key.remoteJidAlt || chatId);
        const m = { text, fromMe, inSelfChat, senderNumber: digits(senderJid), senderName: msg.pushName, chatId };

        const d = decide(m, state);                     // privacy gate — non-/darsh stops here
        if (d.kind === 'ignore') continue;
        log('action', d.kind);

        switch (d.kind) {
          case 'help': await send(chatId, HELP, msg); break;
          case 'list': {
            const who = Object.entries(state.allowed).map(([n, v]) => `• ${v.name || ''} +${n}`).join('\n') || '(nobody yet)';
            await send(chatId, `Allowed:\n${who}${state.paused ? '\n(paused)' : ''}`, msg); break;
          }
          case 'allow': if (d.number) { state.allowed[d.number] = { name: '', since: new Date().toISOString() }; save(); }
            await send(chatId, `${d.number ? '+' + d.number + ' added.' : 'Give a number: /darsh allow +91…'}`, msg); break;
          case 'revoke': delete state.allowed[d.number]; history.delete(d.number); save();
            await send(chatId, `+${d.number} removed.`, msg); break;
          case 'pause': state.paused = true; save(); await send(chatId, `Paused for everyone except you.`, msg); break;
          case 'resume': state.paused = false; save(); await send(chatId, `Resumed.`, msg); break;

          case 'request': {
            const id = state.nextId++;
            state.pending[id] = { number: d.number, name: d.name, chatId, question: d.question, key: msg.key, at: Date.now() };
            pendingMsgs.set(id, msg);
            save();
            await toSelf(`*Request #${id}*\n${d.name} (+${d.number}) wants to use the assistant${isGroup ? ' in a group' : ''}:\n“${d.question}”\n\nReply *y${id}* to allow (and answer) or *n${id}* to ignore.`);
            break;
          }
          case 'approve': case 'deny': {
            const p = state.pending[d.id];
            if (!p) { await toSelf(`No pending request #${d.id}.`); break; }
            delete state.pending[d.id];
            if (d.kind === 'deny') { save(); await toSelf(`Ignored #${d.id}.`); break; }
            state.allowed[p.number] = { name: p.name, since: new Date().toISOString() }; save();
            await toSelf(`${p.name} (+${p.number}) approved. Answering them now.`);
            const orig = pendingMsgs.get(d.id); pendingMsgs.delete(d.id);
            const att = orig ? await readAttachment(orig).catch(() => null) : null;
            const res = await ask(p.number, p.question, att).catch(e => ({ text: `Sorry, I couldn't do that right now (${e.message}).`, files: [] }));
            await deliver(p.chatId, res, orig || { key: p.key, message: { conversation: '/darsh ' + p.question } });
            break;
          }
          case 'answer': {
            const who = d.owner ? 'owner' : m.senderNumber;
            if (!d.owner && !underRate(who)) { await send(chatId, `Too many messages. Try again later.`, msg); break; }
            await sock.sendPresenceUpdate('composing', chatId).catch(() => {});
            const att = await readAttachment(msg).catch(e => ({ kind: 'text', name: 'file', text: `(Couldn't read the file: ${e.message})` }));
            const res = await ask(who, d.question, att).catch(e => ({ text: `Sorry, I couldn't do that right now (${e.message}).`, files: [] }));
            await deliver(chatId, res, msg);
            break;
          }
        }
      } catch (e) { log('error', e.message); }
    }
  });
}

start();
