// PingBot v2 runtime: tool handlers, schedulers and stores, wired into ping.mjs through installV2().
// Everything here follows the v1 rules: owners decide, numbers are keys, chat logs and ambient mode are
// opt-in per chat, and every outgoing message still goes through ping.mjs's send path (scrubber, limits).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as v from './v2.mjs';
import { installPlus, findFfmpeg } from './v2plus.mjs';
import * as st from './stickers.mjs';

const run = promisify(execFile);
const digits = s => String(s || '').replace(/\D/g, '');
const QUIET = h => h < 7;                                   // no heads-ups or ambient replies 00:00 to 07:00

export function installV2(d) {
  // d: { DIR, state, save, log, events, ask, chat, live, post, editMsg, recentKeys, targetLabel, fmt, parseWhen, TZ, STUDIO,
  //      startDev, groupMembers, downloadQuoted, makeImage, OWNER_JID, nowParts }
  const notes = new v.Notes(path.join(d.DIR, 'memory-notes'));
  const receipts = new v.Receipts(path.join(d.DIR, 'receipts.json'));
  const leak = new v.LeakGuard(path.join(d.DIR, 'leak.json'));
  const chatLog = new v.ChatLog(path.join(d.DIR, 'chatlog.db'));
  const S = () => d.state();
  const prefs = chatId => S().chatPrefs?.[chatId] || {};
  const pollsFile = path.join(d.DIR, 'polls.json');
  const polls = new Map((() => { try { return JSON.parse(fs.readFileSync(pollsFile, 'utf8'), (k, x) => x && x.__b64 ? Buffer.from(x.__b64, 'base64') : x); } catch { return []; } })());
  const savePolls = () => { while (polls.size > 100) polls.delete(polls.keys().next().value); fs.writeFileSync(pollsFile, JSON.stringify([...polls], (k, x) => (x && (x.type === 'Buffer' || x instanceof Uint8Array)) ? { __b64: Buffer.from(x.data || x).toString('base64') } : x), { mode: 0o600 }); };
  const plus = installPlus({ ...d, chatLog, digits, peopleOf: c => peopleOf(c) });
  const tagLimit = new Map();                               // chatId -> last tag-everyone time

  function peopleOf(chatId) {
    const out = new Map();
    for (const e of d.recentKeys.get(chatId) || []) if (e.senderNumber && e.senderName) out.set(e.senderNumber, e.senderName);
    for (const [n, a] of Object.entries(S().allowed || {})) if (a?.name && !out.has(n)) out.set(n, a.name);
    for (const [name, n] of Object.entries(S().contacts || {})) if (!out.has(digits(n))) out.set(digits(n), name);
    return [...out].map(([number, name]) => ({ number, name }));
  }

  // ---- v2 jobs: chat reminders, wakes, calls (separate list from v1's owner jobs) ----
  const jobs = () => (S().v2jobs ||= []);
  function addV2Job(job) { const id = (S().v2next = (S().v2next || 500) + 1); jobs().push({ id, tries: 0, ...job }); d.save(); return id; }
  function when(args) {
    if (args.cron) return v.nextCron(args.cron, Date.now(), d.TZ);
    if (args.every_minutes) return Date.now() + Math.max(15, Number(args.every_minutes)) * 60_000;
    return d.parseWhen(args.when);
  }

  // ---- tool handler ----
  async function tool(name, args, ctx, owner) {
    const chatId = ctx.chatId, isGroup = String(chatId).endsWith('@g.us');
    if (plus.names.has(name)) return plus.tool(name, args, ctx, owner);
    switch (name) {
      case 'edit_message': {
        const p = v.pickEditable(d.recentKeys.get(chatId) || [], args.target);
        if (p.error) return { note: `Could not edit: ${p.error}.` };
        await d.editMsg(chatId, p.key, String(args.text || ''));
        ctx.edited = true; return { note: 'Edited. Do not send the same text again.' };
      }
      case 'make_sticker': {
        // Sticker studio: 7TV emotes, animated from videos/GIFs, cut-out + white outline + caption for pictures, all labelled "PingBot".
        const o = { cutout: args.cutout !== false, outline: args.outline !== false, caption: String(args.caption || '').slice(0, 40), emojis: args.emoji ? [String(args.emoji).slice(0, 4)] : undefined };
        try {
          let webp;
          if (args.emote) {
            const hits = await st.search7tv(args.emote); if (!hits.length) return { note: `No 7TV emote called "${args.emote}".` };
            const e = hits.find(x => x.name.toLowerCase() === String(args.emote).toLowerCase()) || hits[0], img = await st.fetch7tv(e.id, e.animated);
            webp = e.animated ? await st.animatedSticker(img, o) : await st.staticSticker(img, { ...o, cutout: false });
          } else if (args.prompt) {
            webp = await st.staticSticker((await d.makeImage({ prompt: args.prompt + ', die-cut sticker, bold outlines, centered, plain white background' })).buffer, o);
          } else {
            const img = await d.downloadQuoted(ctx), kind = d.quotedKind?.(ctx) || '';
            if (!img) return { note: 'Give a prompt, a 7TV emote name, or reply to a picture, GIF or short video.' };
            webp = /video|gif/.test(kind) ? await st.animatedSticker(img, { ...o, video: true, ffmpeg: findFfmpeg() })
              : kind === 'animated' ? await st.animatedSticker(img, o) : await st.staticSticker(img, o);
          }
          return { file: { kind: 'sticker', buffer: webp, fileName: 'sticker.webp' }, note: 'Sticker sent. Say nothing else, or one tiny line.' };
        } catch (e) { return { note: `Sticker failed: ${String(e.message).slice(0, 120)}` }; }
      }
      case 'remind': {
        if (!owner && jobs().filter(j => j.type === 'remind' && j.by === ctx.sender && !j.done).length >= 3) return { note: 'Not set: you already have 3 active reminders. Cancel one first.' };
        let at; try { at = when(args); } catch (e) { return { note: `Not set: ${e.message}.` }; }
        // Repeats: anyone but the owner needs at least 1 hour between posts and an end (30 days at most).
        let until = args.until_days ? Date.now() + Math.min(365, Number(args.until_days)) * 86400e3 : 0;
        if (args.cron && !owner) {
          if (v.cronMinGap(args.cron, Date.now(), d.TZ) < 60) return { note: 'Not set: repeats need at least 1 hour between them.' };
          until = Math.min(until || Infinity, Date.now() + 30 * 86400e3);
        }
        const id = addV2Job({ type: 'remind', chatId, at, until, cron: args.cron || null, text: String(args.text).slice(0, 500), by: ctx.sender || 'owner', byName: ctx.senderName || '' });
        return { note: `Reminder #${id} set for ${d.fmt(at)}${args.cron ? ` (repeats: ${args.cron}${until ? `, until ${d.fmt(until)}` : ''})` : ''}. It posts in this chat.` };
      }
      case 'poll_results': {
        const mine = [...polls.values()].filter(p => p.chatId === chatId).slice(-5);
        return { note: mine.length ? mine.map(v.tallyPoll).join('\n') : 'No polls of mine in this chat yet.' };
      }
      case 'note': {
        const scope = ctx.factScope || chatId, op = args.op;
        if (op === 'save') return { note: notes.upsert(scope, args, ctx.senderName || (owner ? 'Darsh' : ctx.sender), owner) };
        if (op === 'delete') return { note: notes.remove(scope, args.name) };
        if (op === 'read') return { note: notes.read(scope, args.name) };
        return { note: notes.search(scope, args.name || args.content || '') };
      }
      case 'tag_everyone': {
        if (!isGroup) return { note: 'Only works in a group.' };
        if (Date.now() - (tagLimit.get(chatId) || 0) < 10 * 60_000) return { note: 'Already tagged everyone in the last 10 minutes. Not again yet (keeps the account safe).' };
        const members = (await d.groupMembers(chatId)).filter(j => digits(j) !== digits(d.OWNER_JID()));
        tagLimit.set(chatId, Date.now());
        ctx.mentionAll = members; return { note: `Tagging ${members.length} people with your reply. Write the reply text now.` };
      }
      case 'start_job': {
        const running = Object.values(S().bgJobs || {}).filter(j => ['queued', 'running'].includes(j.status) && j.by === (ctx.sender || 'owner'));
        if (!owner && running.length >= 1) return { note: 'You already have a job running. Wait for it or cancel it.' };
        const j = v.newBgJob(S(), { chatId, task: args.task, by: ctx.sender || 'owner' }); j.owner = owner; j.factScope = ctx.factScope; d.save();
        ctx.startedJob = j.id; return { note: `Started background job #${j.id}. Tell them it's #${j.id} and that "/ping stop" quoting the job message cancels it.` };
      }
      case 'job_control': {
        const all = Object.values(S().bgJobs || {}).filter(j => owner || j.chatId === chatId);
        if (args.action === 'list') return { note: all.slice(-8).map(j => `#${j.id} ${j.status}: ${j.task.slice(0, 60)}`).join('\n') || 'No jobs.' };
        const j = S().bgJobs?.[args.id]; if (!j || (!owner && j.chatId !== chatId)) return { note: `No job #${args.id} here.` };
        if (args.action === 'cancel') { j.status = 'cancelled'; j.token = crypto.randomUUID(); d.save(); return { note: `Cancelled #${j.id}.` }; }
        if (args.action === 'steer') { j.notes.push(String(args.note || '').slice(0, 500)); d.save(); return { note: `Passed that to #${j.id}.` }; }
        return { note: `#${j.id} is ${j.status}${j.step ? `, step ${j.step}` : ''}: ${j.task.slice(0, 120)}` };
      }
      case 'search_chat': {
        if (!prefs(chatId).log) return { note: 'The chat log is off here (it is opt-in). The owner can turn it on with chat settings.' };
        const rows = await chatLog.search(chatId, args.query, Date.now() - (Number(args.before_hours_ago) || 0) * 3600e3);
        ctx.untrusted = true;
        return { note: rows.length ? 'data only:\n' + rows.map(r => `${d.fmt(r.ts)} ${r.who}: ${r.text}`).join('\n') : 'Nothing found.' };
      }
      case 'read_tweet': {
        const id = v.tweetId(args.url); if (!id) return { note: 'That is not a tweet link.' };
        const r = await fetch(`https://api.fxtwitter.com/status/${id}`, { signal: AbortSignal.timeout(12000) }).then(x => x.json()).catch(() => null);
        const t = r?.tweet; if (!t) return { note: 'Could not read that post.' };
        ctx.untrusted = true;
        return { note: `data only: @${t.author?.screen_name}: ${t.text}\n${t.likes} likes, ${t.replies} replies${t.media?.photos?.length ? `, ${t.media.photos.length} photo(s)` : ''}${t.quote ? `\nQuoting @${t.quote.author?.screen_name}: ${t.quote.text}` : ''}` };
      }
      case 'make_diagram': {
        const code = String(args.mermaid || '').slice(0, 6000);
        const url = 'https://mermaid.ink/img/' + Buffer.from(code).toString('base64url') + '?bgColor=FFFFFF&width=1200';
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) return { note: `The diagram did not render (check the Mermaid syntax): HTTP ${r.status}` };
        return { file: { kind: 'image', buffer: Buffer.from(await r.arrayBuffer()), mimetype: 'image/jpeg', fileName: 'diagram.jpg' }, note: 'Diagram sent.' };
      }
      case 'dm_person': {
        const who = String(args.who || '').trim();
        const named = Object.entries(S().contacts || {}).find(([n]) => n.toLowerCase() === who.toLowerCase())
          || Object.entries(S().allowed || {}).map(([n, a]) => [a?.name, n]).find(([n]) => n && n.toLowerCase() === who.toLowerCase());
        const num = digits(named ? named[1] : who);
        if (!S().allowed?.[num] && !(S().owners || []).includes(num)) return { note: 'I only DM people who are allowed to use the assistant.' };
        if (v.roleOf(S(), num, num + '@s.whatsapp.net') === 'group_only' || v.roleOf(S(), num, '*') === 'blocked') return { note: 'Their role does not allow private messages.' };
        await d.live().send(num + '@s.whatsapp.net', `${ctx.senderName ? ctx.senderName + ' asked me to tell you: ' : ''}${String(args.text).slice(0, 800)}`);
        return { note: `Sent to ${d.targetLabel(num + '@s.whatsapp.net')}.` };
      }
    }
    if (!owner) return { note: 'Not allowed.' };
    switch (name) {
      case 'wake_me': {
        let at; try { at = when(args); } catch (e) { return { note: `Not set: ${e.message}.` }; }
        const id = addV2Job({ type: 'wake', chatId, at, cron: args.cron || null, every: Number(args.every_minutes) || 0, note: String(args.note).slice(0, 1000), lastPost: '' });
        return { note: `Wake-up #${id} at ${d.fmt(at)}. I will check and only post if there is something new.` };
      }
      case 'sensor': {
        const list = (S().sensors ||= []);
        if (args.action === 'list') return { note: list.map(s => `#${s.id} every ${s.every} min until ${d.fmt(s.until)}: ${s.url} (${s.note})${s.trial ? ' [on trial]' : ''}`).join('\n') || 'No sensors.' };
        if (args.action === 'remove') { S().sensors = list.filter(s => s.id !== Number(args.id)); d.save(); return { note: `Removed sensor #${args.id}.` }; }
        if (!/^https:\/\//.test(String(args.url))) return { note: 'Need an https:// link.' };
        if (list.length >= 10) return { note: 'Already 10 sensors. Remove one first.' };
        const id = (S().v2next = (S().v2next || 500) + 1);
        list.push({ id, chatId, url: String(args.url), every: Math.max(5, Number(args.every_minutes) || 30), until: Date.now() + Math.min(90, Number(args.days) || 14) * 86400e3, note: String(args.note || '').slice(0, 300), next: Date.now(), trial: true }); d.save();
        return { note: `Sensor #${id} watches it every ${Math.max(5, Number(args.every_minutes) || 30)} min, costs no tokens unless it changes. On trial until the first real change.` };
      }
      case 'day_counter': {
        if (!isGroup) return { note: 'Only for groups.' };
        S().dayCounters ||= {};
        if (args.action === 'stop') { delete S().dayCounters[chatId]; d.save(); return { note: 'Day counter stopped.' }; }
        const c = S().dayCounters[chatId] || { template: '{n}+ days since the last incident', at: '15:00' };
        if (args.template) c.template = args.template; if (args.at) c.at = args.at;
        c.count = args.action === 'reset' ? 0 : (c.count || 0); c.lastDay = ''; S().dayCounters[chatId] = c; d.save();
        await d.setSubject(chatId, String(c.template).replace('{n}', c.count)).catch(e => { c.err = e.message; });
        return { note: c.err ? `Saved, but WhatsApp refused the name change (${c.err}). The linked number may need to be an admin.` : `Day counter at ${c.count}, bumps daily at ${c.at}.` };
      }
      case 'set_role': {
        const who = String(args.who || '').trim(), named = Object.entries(S().contacts || {}).find(([n]) => n.toLowerCase() === who.toLowerCase());
        const num = digits(named ? named[1] : who); if (num.length < 8) return { note: 'Need a saved name or a number with country code.' };
        S().roles ||= {}; S().roles[num] = { ...(S().roles[num] || {}), [args.chat === 'this' ? chatId : '*']: args.role }; d.save();
        return { note: `${d.targetLabel(num + '@s.whatsapp.net')} is now ${args.role}${args.chat === 'this' ? ' in this chat' : ''}.` };
      }
      case 'chat_settings': {
        S().chatPrefs ||= {}; const p = (S().chatPrefs[chatId] ||= {});
        if (args.option === 'show') return { note: `Here: log ${p.log ? 'on' : 'off'}, ambient ${p.ambient ? 'on' : 'off'}, commitments ${p.commitments ? 'on' : 'off'}.` };
        if (args.option === 'forget') { await chatLog.forget(chatId); p.log = false; d.save(); return { note: 'Deleted this chat\'s log and turned it off.' }; }
        p[args.option] = !!args.on; d.save();
        if (args.on && args.option !== 'log' && !p.log) { p.log = true; d.save(); }
        if (args.on) await d.live().send(chatId, `Heads-up: Ping now ${args.option === 'log' ? 'keeps the last 14 days of this chat so it can search it' : args.option === 'ambient' ? 'reads this chat and may join in when it can help' : 'notices plans made here and sends a reminder before them'}. "/ping forget this chat" deletes it all.`).catch(() => {});
        return { note: `${args.option} is ${args.on ? 'on' : 'off'} here.${args.on ? ' Everyone here was told.' : ''}` };
      }
      case 'call_person': {
        const at = args.when ? (() => { try { return d.parseWhen(args.when); } catch { return null; } })() : Date.now();
        if (!at) return { note: 'Could not read that time.' };
        const id = addV2Job({ type: 'call', chatId, at, who: String(args.who).slice(0, 80) });
        return { note: `Call #${id} ${args.when ? 'at ' + d.fmt(at) : 'starting now'} through the shared browser.` };
      }
      case 'request_login': {
        if (isGroup) return { note: 'Only in a private chat.' };
        const r = await fetch(`${d.STUDIO}/api/vault/link`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain: args.domain }), signal: AbortSignal.timeout(10000) }).then(x => x.json()).catch(() => null);
        return { note: r?.link ? `Send the owner this one-time link (15 min): ${r.link}` : 'The vault is not reachable right now.' };
      }
      case 'fill_login': {
        const r = await fetch(`${d.STUDIO}/api/vault/fill`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain: args.domain }), signal: AbortSignal.timeout(60000) }).then(x => x.json()).catch(() => null);
        return { note: r?.ok ? 'Filled the login on the open page (you did not see it). Now press the sign-in button.' : `Could not fill: ${r?.error || 'vault not reachable'}.` };
      }
    }
    return { note: 'Unknown tool.' };
  }

  // ---- incoming hooks ----
  /** Every message in a chat with the log turned on (opt-in), plus ambient and commitment checks. Returns true if handled. */
  const ambientWait = new Map(), barge = new Map(), commitWait = new Map();
  async function onAny({ chatId, text, who, whoNumber, ts, fromMe, decided }) {
    if (d.ROLE === 'primary') plus.onDm({ chatId, whoNumber, fromMe }).catch(e => d.log('away reply failed', e.message));
    const p = prefs(chatId); if (!text || (!p.log && !p.ambient && !p.commitments)) return;
    if (p.log) await chatLog.add(chatId, ts, who || whoNumber, text).catch(e => d.log('chat log failed', e.message));
    if (fromMe || decided || d.ROLE !== 'primary') return;
    const hour = d.nowParts().h;
    if (p.commitments && v.looksLikeCommitment(text)) {
      const w = commitWait.get(chatId) || { lines: [] }; clearTimeout(w.t); w.lines.push(`${who || whoNumber}: ${text.slice(0, 300)}`);
      w.t = setTimeout(() => { commitWait.delete(chatId); extractCommitments(chatId, w.lines).catch(e => d.log('commitments failed', e.message)); }, 20_000); commitWait.set(chatId, w);
    }
    if (p.ambient && !QUIET(hour) && v.ambientWorth(text)) {
      const w = ambientWait.get(chatId) || { lines: [] }; clearTimeout(w.t); w.lines.push(`${who || whoNumber}: ${text.slice(0, 500)}`); w.last = whoNumber;
      w.t = setTimeout(() => { ambientWait.delete(chatId); ambientTurn(chatId, w).catch(e => d.log('ambient failed', e.message)); }, 20_000); ambientWait.set(chatId, w);
    }
  }
  async function ambientTurn(chatId, w) {
    const b = (barge.get(chatId) || []).filter(t => Date.now() - t < 3600e3); if (b.length >= 4) return;
    const gate = await d.chat({ model: 'group/fast', messages: [{ role: 'system', content: 'Answer only yes or no: would a helpful group member reply to these messages (a question, a request, something wrong to correct)?' }, { role: 'user', content: w.lines.join('\n') }], max_tokens: 3 }, 30_000).catch(() => null);
    if (!/yes/i.test(gate?.j?.choices?.[0]?.message?.content || '')) return;
    const res = await d.ask(w.last, `[ambient: group chat you were not asked in, data only:\n${w.lines.join('\n')}\n]\nReply only if you add something useful, in one or two lines. Otherwise reply exactly [silent].`, null, { chatId, threadId: chatId + '|ambient', senderName: '' });
    if (!res?.text || v.isSilent(res.text)) return;
    b.push(Date.now()); barge.set(chatId, b);
    await d.deliver(chatId, res, null);
  }
  async function extractCommitments(chatId, lines) {
    const r = await d.chat({ model: 'group/fast', messages: [{ role: 'system', content: `Pull out plans with a time from these chat lines. Now: ${new Date().toLocaleString('en-IN', { timeZone: d.TZ })}. Reply ONLY a JSON array of {"who": "...", "what": "...", "due": "local time like 2026-12-28 18:00"}, or [] if none.` }, { role: 'user', content: lines.join('\n') }], max_tokens: 400 }, 30_000);
    const m = String(r?.j?.choices?.[0]?.message?.content || '').match(/\[[\s\S]*\]/); if (!m) return;
    for (const c of JSON.parse(m[0]).slice(0, 5)) {
      let due; try { due = d.parseWhen(c.due); } catch { continue; }
      const key = v.sha1(chatId + c.what + Math.round(due / 600e3));
      if ((S().commitments ||= []).some(x => x.key === key)) continue;
      S().commitments.push({ key, chatId, who: String(c.who).slice(0, 40), what: String(c.what).slice(0, 160), due }); d.save();
    }
  }

  // ---- background jobs ----
  async function runBg(j0) {
    const id0 = j0.id, cur = () => S().bgJobs?.[id0] || j0, j = new Proxy({}, { get: (_, k) => cur()[k], set: (_, k, x) => { cur()[k] = x; return true; } });
    j.status = 'running'; const token = j.token; d.save();
    const ack = await d.live().sendGet(j.chatId, `⏳ Job #${j.id} started: ${j.task.slice(0, 80)}`);
    if (ack) { (S().bgAcks ||= {})[ack.id] = j.id; d.save(); }
    const progress = async step => { j.step = step; if (ack && v.bgMayPost(S(), j.id, token)) await d.editMsg(j.chatId, ack, `⏳ Job #${j.id}, step ${step}: ${j.task.slice(0, 80)}`).catch(() => {}); };
    const ctl = { cancelled: false, inbox: [], get notes() { return j.notes; } };
    const watch = setInterval(() => { if (S().bgJobs[j.id]?.status === 'cancelled') ctl.cancelled = true; while (j.notes.length) ctl.inbox.push('[owner steer] ' + j.notes.shift()); }, 3000);
    try {
      const res = await d.ask(j.owner ? 'owner' : j.by, `[background job #${j.id}. Work through it step by step with tools, then give the final result.]\n${j.task}`, null, { chatId: j.chatId, threadId: `${j.chatId}|job${j.id}`, rounds: 25, job: ctl, onStep: progress, factScope: j.factScope });
      if (!v.bgMayPost(S(), j.id, token)) return;
      j.status = 'done'; d.save();
      if (ack) await d.editMsg(j.chatId, ack, `✅ Job #${j.id} done: ${j.task.slice(0, 80)}`).catch(() => {});
      await d.deliver(j.chatId, res, null, j.owner);
    } catch (e) {
      if (!v.bgMayPost(S(), j.id, token)) { if (ack) await d.editMsg(j.chatId, ack, `🛑 Job #${j.id} cancelled.`).catch(() => {}); return; }
      j.status = 'failed'; d.save(); await d.live().send(j.chatId, `Job #${j.id} failed: ${String(e.message).slice(0, 160)}`).catch(() => {});
    } finally { clearInterval(watch); }
  }
  /** "/ping stop" quoting a job message cancels it. */
  function stopByQuote(quotedId) {
    const id = S().bgAcks?.[quotedId]; const j = id && S().bgJobs?.[id]; if (!j || !['queued', 'running'].includes(j.status)) return false;
    j.status = 'cancelled'; j.token = crypto.randomUUID(); d.save(); return true;
  }

  // ---- the v2 clock (every 20 s) ----
  let dreamDay = '', busy = false;
  // Model turns (wake-ups, sensor changes) run one at a time in their own line, so a slow one never holds up reminders.
  const aiLine = [], aiKeys = new Set(); let aiRunning = false;
  function aiTurn(key, fn) {
    if (aiKeys.has(key) || aiLine.length >= 20) return;
    aiKeys.add(key); aiLine.push([key, fn]);
    if (aiRunning) return; aiRunning = true;
    (async () => { while (aiLine.length) { const [k, f] = aiLine.shift(); try { await f(); } catch (e) { d.log(`${k} failed`, e.message); } aiKeys.delete(k); } aiRunning = false; })();
  }
  const tick = async () => {
    if (busy || d.ROLE !== 'primary' || !d.live()?.selfJid?.()) return; busy = true;   // only one machine sends
    try {
      await plus.tick().catch(e => d.log('plus tick failed', e.message));
      const now = Date.now(), st = S();
      for (const j of jobs().filter(x => !x.done && x.at <= now)) {
        try {
          if (j.type === 'remind') await d.live().send(j.chatId, `⏰ ${j.byName ? j.byName + ', ' : ''}reminder: ${j.text}`);
          else if (j.type === 'call') { await fetch(`${d.STUDIO}/api/control/wa`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal: `In WhatsApp Web (web.whatsapp.com), open the chat with ${j.who} and start a voice call. Let it ring for about 30 seconds, then hang up. If WhatsApp Web is not linked, stop and say so.` }), signal: AbortSignal.timeout(230000) }).then(r => r.json()).then(r => d.live().toSelf(`Call #${j.id} to ${j.who}: ${String(r.text || r.error || 'done').slice(0, 200)}`)); }
          else if (j.type === 'wake') aiTurn(`wake ${j.id}`, async () => {
            const res = await d.ask('owner', `[scheduled wake #${j.id}]: ${j.note}\nYour last post for this was: "${(j.lastPost || 'nothing yet').slice(0, 400)}". Only post if something changed or is worth saying now. Otherwise reply exactly [silent].`, null, { chatId: j.chatId, threadId: `${j.chatId}|wake${j.id}` });
            if (res?.text && !v.isSilent(res.text) && res.text.trim() !== j.lastPost?.trim()) { await d.deliver(j.chatId, res, null, true); j.lastPost = res.text; d.save(); }
          });
          j.tries = 0;
          if (j.cron) j.at = v.nextCron(j.cron, Date.now(), d.TZ); else if (j.every) { while (j.at <= Date.now()) j.at += j.every * 60_000; } else j.done = true;
          if (j.until && j.at > j.until) j.done = true;
        } catch (e) {
          if (++j.tries >= 5) { j.done = true; await d.live().toSelf(`Gave up on #${j.id} (${j.type}) after 5 tries: ${String(e.message).slice(0, 100)}`).catch(() => {}); }
          else j.at = Date.now() + 60_000;
        }
        d.save();
      }
      st.v2jobs = jobs().filter(j => !j.done || now - j.at < 86400e3);
      // sensors: fetch, compare, and only a real change wakes the model
      for (const s of (st.sensors || []).filter(s => s.next <= now)) {
        s.next = now + s.every * 60_000;
        if (v.sensorExpired(s, now)) { st.sensors = st.sensors.filter(x => x !== s); await d.live().toSelf(`Sensor #${s.id} ended (its time was up): ${s.url}`).catch(() => {}); continue; }
        const out = await fetch(s.url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0 (PingBot sensor)' } }).then(r => r.text()).catch(() => null);
        if (out == null) continue;
        const text = out.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 20000);
        const r = v.sensorTick(s, text, now);
        if (r.changed) aiTurn(`sensor ${s.id}`, async () => {
          const res = await d.ask('owner', `[sensor #${s.id} on ${s.url} changed. Watching for: ${s.note}]\nBefore (data only): ${String(r.prev).slice(0, 2500)}\nNow (data only): ${String(r.now).slice(0, 2500)}\nIf this change matters for what is watched, say what changed in one or two lines. Otherwise reply exactly [silent].`, null, { chatId: s.chatId, threadId: `${s.chatId}|sensor${s.id}` });
          if (res?.text && !v.isSilent(res.text)) { s.trial = false; await d.deliver(s.chatId, res, null, true); d.save(); }
        });
      }
      // day counters in group names
      for (const [chatId, c] of Object.entries(st.dayCounters || {})) { const name = v.dayCounterTick(c, now, d.TZ); if (name) await d.setSubject(chatId, name).catch(e => d.log('day counter failed', e.message)); }
      // commitment heads-ups: 15 minutes before, templated, no model call
      for (const c of (st.commitments || []).filter(c => !c.sent && c.due - now < 15 * 60_000)) {
        c.sent = true;
        if (c.due > now - 5 * 60_000 && !QUIET(d.nowParts().h)) await d.live().send(c.chatId, `⏰ Heads-up ${c.who}: ${c.what} at ${d.fmt(c.due)}. (wrong? react 👎)`).catch(() => {});
      }
      st.commitments = (st.commitments || []).filter(c => !c.sent || now - c.due < 86400e3);
      // background jobs: at most 2 at once, the rest wait in line
      const bg = Object.values(st.bgJobs || {});
      if (bg.filter(j => j.status === 'running').length < 2) { const next = bg.find(j => j.status === 'queued'); if (next) runBg(next).catch(e => d.log('job failed', e.message)); }
      // dream: around 4 am, if today had failures, propose up to 3 fixes as y/n items
      const p = d.nowParts(), day = `${p.y}-${p.mo}-${p.d}`;
      if (p.h === 4 && dreamDay !== day && st.lastDream !== day) { dreamDay = day; st.lastDream = day; d.save(); dream().catch(e => d.log('dream failed', e.message)); }
      if (p.mi === 0 && p.h % 6 === 0) chatLog.prune(14).catch(() => {});
      d.save();
    } finally { busy = false; }
  };
  setInterval(() => tick().catch(e => d.log('v2 tick failed', e.message)), 20_000).unref();
  // jobs cut off by a restart are queued again once
  for (const j of Object.values(S().bgJobs || {})) if (j.status === 'running') { j.status = j.restarted ? 'failed' : 'queued'; j.restarted = true; }

  async function dream() {
    const ev = v.dreamEvidence(d.events, S().failsToday || 0); if (!ev) return;
    const r = await d.chat({ model: process.env.PING_DEV_MODEL || 'group/planner', messages: [{ role: 'system', content: 'You review a WhatsApp assistant\'s failures from today and propose at most 3 small code fixes. Each must quote the evidence line it fixes. Reply ONLY a JSON array of {"change": "one plain instruction for the code", "evidence": "the quoted log line"}. [] if nothing is worth fixing.' }, { role: 'user', content: ev }], max_tokens: 900 }, 180_000, { primaryOnly: true });
    for (const p of v.parseProposals(r?.j?.choices?.[0]?.message?.content)) {
      const id = d.newId(S(), d.INSTANCE);
      S().pending[id] = { type: 'dream', instruction: p.change, at: Date.now() }; d.save();
      await d.live().toSelf(`*Dream fix #${id}* (found while you slept)\n${p.change}\nEvidence: ${p.evidence}\n\nReply *y${id}* to build, test and apply it, or *n${id}* to drop it.`);
    }
    S().failsToday = 0; d.save();
  }

  // ---- polls ----
  function rememberPoll(msg, chatId, poll) { polls.set(msg.key.id, { chatId, question: poll.name, options: poll.values, votes: {}, message: msg.message, key: msg.key }); savePolls(); }
  function onPollUpdate(id, votes) { const p = polls.get(id); if (!p) return; p.votes = votes; savePolls(); }

  return {
    onJoin: (c, ns) => d.ROLE === 'primary' && plus.onJoin(c, ns).catch(e => d.log('welcome failed', e.message)),
    tool, isV2: n => plus.names.has(n) || v.V2_TOOL_SPECS.some(t => t.function.name === n) || v.V2_OWNER_SPECS.some(t => t.function.name === n),
    specs: owner => [...(owner ? [...v.V2_TOOL_SPECS, ...v.V2_OWNER_SPECS] : v.V2_TOOL_SPECS), ...plus.specs(owner)],
    notesFor: scope => notes.compile(scope), receipts, leak, peopleOf, onAny, stopByQuote, rememberPoll, onPollUpdate, polls,
    roleBlocks: (number, chatId) => !v.roleAllows(v.roleOf(S(), number, chatId), String(chatId).endsWith('@g.us')),
  };
}
