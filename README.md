<p align="center">
  <img src="assets/banner.jpg" alt="PingBot: a self-hosted AI gateway" width="100%">
</p>

<h1 align="center">PingBot</h1>

<p align="center">
  <b>One endpoint. Many models. Zero subscriptions wasted.</b><br>
  A self-hosted AI gateway that routes every agent and chat through the best model available,<br>
  falls back automatically when one runs out, and answers you on WhatsApp.
</p>

<p align="center">
  <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-yes-0f766e?style=flat-square">
  <img alt="No Docker" src="https://img.shields.io/badge/docker-not%20needed-334155?style=flat-square">
  <img alt="Free tier pool" src="https://img.shields.io/badge/free%20tokens-~721M%2Fmonth-d97706?style=flat-square">
  <img alt="Runs 24/7" src="https://img.shields.io/badge/runs-24%2F7%20on%20an%20old%20tablet-6d28d9?style=flat-square">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square">
</p>

<p align="center">
  <a href="#-what-it-does">What it does</a> ·
  <a href="#-how-it-fits-together">Architecture</a> ·
  <a href="#-roles">Roles</a> ·
  <a href="#-ping-on-whatsapp">Ping on WhatsApp</a> ·
  <a href="#-quick-start">Quick start</a> ·
  <a href="#-faq">FAQ</a>
</p>

---

## ✦ What it does

| | |
|---|---|
| 🔀 **Smart failover** | Each request tries the strongest model first, then drops to the next one the moment a limit hits. You never see "quota exceeded". |
| 🎯 **Right model, right job** | Five roles (planner, coder, fast, reviewer, chat), each with its own ordered list of models. Everyday chat runs on unlimited and free models, so top-model quota is saved for real work. |
| 🆓 **Free pool, stacked** | Google AI Studio, NVIDIA, Z.ai, Groq, Mistral, OpenRouter and more, pooled behind one key. Around 721M free tokens a month. |
| 🧠 **Shared memory** | Every agent reads and writes the same long-term memory, so what one learns, all know. |
| 🔌 **Shared tools** | Live library docs and browser control, plugged in once and shared by every agent. |
| 📱 **WhatsApp assistant** | Ask with `/darsh` from any chat. It answers in short texts or voice notes, makes PDFs, images, polls and UPI requests, and reads what you send it. |
| 🔒 **Leak-proof by design** | Every outgoing message and file is scanned; keys and passwords are redacted before they can leave. |
| 🔋 **24/7 on old hardware** | The free pool runs on a 2017 Android tablet, reachable from anywhere over a private network. |

Built from two existing open-source projects, compiled from source, no Docker:
**[Magpie](https://github.com/yetone/magpie)** (routing, subscriptions, tools, memory) and
**[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi)** (the free-tier pool).

---

## ✦ How it fits together

```mermaid
flowchart TD
    A["Codex · Cline · any OpenAI client"] -->|model = group/role| M
    W["WhatsApp: /darsh ..."] --> P["Ping bot"] --> M
    M["Magpie gateway<br/>roles · failover · MCP hub · memory"]
    M --> S1["ChatGPT (Codex)<br/>GPT-6 Luna · GPT-5.6 Luna"]
    M --> S2["Antigravity · Copilot<br/>Gemini 4 Hydrogen"]
    M --> S3["NVIDIA<br/>Kimi K3.1 Pro · Step 5 · Nemotron Ultra · Mistral Large 4"]
    M --> F1["FreeLLMAPI on the Mac"]
    M -.Tailscale.-> F2["FreeLLMAPI on the tablet (24/7)"]
    F1 --> FP["Google · NVIDIA · Z.ai · Groq · Mistral · OpenRouter"]
    F2 --> FP
```

<details>
<summary><b>Plain-text version of the diagram</b></summary>

```
Codex, Cline, any client        WhatsApp (/darsh)
          │                            │
          └────────► Magpie ◄──── Ping bot
                       │
     ┌─────────────────┼──────────────────────┐
 Antigravity      ChatGPT, Copilot      FreeLLMAPI (Mac + tablet over Tailscale)
 Opus/Sonnet 4.6                         Google · NVIDIA · Z.ai · Groq · Mistral …
```
</details>

---

## ✦ Roles

Point any client at the gateway and pick a role as the model name.

| Model | Job | Tried in this order |
|---|---|---|
| `group/planner` | plans, architecture, specs | GPT-6 Luna → Gemini 4 Hydrogen → GPT-5.6 Luna → free pool → NVIDIA (last resort) |
| `group/coder` | writing and fixing code | GPT-6 Luna → Gemini 4 Hydrogen → GPT-5.6 Luna → Copilot → free pool → NVIDIA (last resort) |
| `group/fast` | tests, lint, docs, commit messages, routing | GPT-OSS 120B (Groq) → Copilot GPT-4.1 → Qwen3.8 27B → GPT-5.6 Luna |
| `group/reviewer` | code review, second opinions | GPT-6 Luna → Gemini 4 Hydrogen → GPT-5.6 Luna → Fusion panel → NVIDIA (last resort) |
| `group/chat` | WhatsApp and everyday chat | Copilot GPT-4.1 → GPT-OSS 120B (Groq) → Copilot auto → GPT-5.6 Luna → Gemini 4 Hydrogen |

<details>
<summary><b>Saving the best models</b></summary>

Models are ordered by three rules, in this order:

1. **Quota first.** Everyday roles (chat, fast) start with models that cost nothing scarce:
   Copilot GPT-4.1 (unlimited, no premium requests) and Groq's GPT-OSS 120B (large daily limit).
   Limited plans such as Codex are only a backup there.
2. **Then quality.** When two options cost the same quota, the stronger model goes first.
3. **Then speed.** Slow providers (NVIDIA's free endpoints often take 10 to 25 seconds) sit at
   the end of every chain, as an emergency backup only.

The heavy roles (planner, coder, reviewer) are where the scarce quota is meant to go, so they
start with the strongest models. Rough monthly capacity on free plans:

| Source | Limit |
|---|---|
| ChatGPT (Codex) free | about 1% of the monthly allowance per 60 short requests |
| Copilot Education | unlimited base models, 200 premium requests |
| NVIDIA | 40 requests a minute per key |
| Free pool | around 700M tokens, spread across about 20 providers |
| OpenCode Zen free models | no account or key needed; DeepSeek V4.1 Flash, MiMo V2.6 Flash and Big Pickle, all with tool calling |

Some free models may use prompts to improve themselves, so OpenCode Zen sits only in the coding
and quick-job chains as a backup. The `chat` chain, which carries WhatsApp messages, never
uses it.
</details>

<details>
<summary><b>Keeping the free pool clean</b></summary>

FreeLLMAPI's catalog lists hundreds of models, and many are not worth a request: safety
classifiers, 70M to 4B toy models, role-play fine-tunes, translation and parsing tools, and
duplicate quantised copies. [`scripts/prune-models.mjs`](scripts/prune-models.mjs) switches them
off as stored overrides, so catalog updates keep them off. Run it with `--dry` first to see the
list; switch any model back on from the dashboard.
</details>

<details>
<summary><b>What "free pool" means here</b></summary>

FreeLLMAPI groups its models into tiers: `tier:pro` (frontier), `tier:mid` (large) and
`tier:normal` (medium and small). Inside a tier it rotates across every provider you hold a key
for. When a whole tier is used up, Magpie moves the request to the next entry in the role.
Provider order is generated by [`scripts/make-order.py`](scripts/make-order.py): your keyed
providers first, ranked by quality and speed, unknown resellers last.
</details>

<details>
<summary><b>Connect a client</b></summary>

| Client type | Base URL | Key | Model |
|---|---|---|---|
| OpenAI-compatible | `http://127.0.0.1:3425/v1` | your Magpie key | `group/coder` |
| Anthropic-compatible | `http://127.0.0.1:3425` | your Magpie key | `group/coder` |

Magpie can also switch supported agents for you: `magpie codex group/coder`, undo with `magpie codex default`.
</details>

---

## ✦ Ping on WhatsApp

Ping is an assistant that lives in your own WhatsApp as a linked device. **Privacy comes first:
it only ever reads messages that start with `/darsh`.** Every other message, in every chat, is
dropped before it is stored, logged or sent anywhere.

```text
Friend:  /darsh what's a good name for a coffee shop?
You (in your own chat):  Request #4 · Rahul wants to use the assistant. Reply y4 or n4
You:     y4
Friend:  ← "Grounds & Co. Short, warm, easy to say."
```

| You send | Ping does |
|---|---|
| `/darsh <question>` | answers in one to three short texts |
| `/darsh make a pdf with ...` | sends a PDF |
| `/darsh make an image of ...` | sends a generated image |
| a PDF or photo with caption `/darsh summarise this` | reads it and answers |
| `/darsh remind me at 7am to call mom` | messages you at 7:00 (your alarm, on WhatsApp) |
| `/darsh send "happy birthday" to +91... at 12am` | drafts it, waits for your `y`, then sends on time |
| `/darsh change your code so ...` | edits its own code, asks you, runs tests, rolls back on failure |
| `/darsh save Rahul as +91...` | saves a contact so you can schedule by name |
| a voice note starting with `/darsh` | transcribes it and answers |
| `/darsh send me a voice note about ...` | replies with a real WhatsApp voice note |
| `/darsh make a poll: pizza, biryani or momos` | sends a WhatsApp poll |
| `/darsh upi request 250 to rahul@okicici for tickets` | sends a pay link and QR (it only requests, never pays) |
| `/darsh stop` while it is still thinking | drops that answer and reacts 🛑 |
| a link | opens it first, so the answer already knows what it is |
| `/ping <text>` (owner only) | sends it to your chat app at `STUDIO_URL`: a fast model files it in the right chat (or starts one), and the answer comes back here too |

<details>
<summary><b>Access rules</b></summary>

- **One command: `/darsh`.** Owners just say what they want in plain words: "approve 12", "who can use you", "pause", "remind me at 7", "change your code so ...". The assistant picks the right action.
- **Owners:** the linked WhatsApp account plus any extra numbers you make owners. Notifications reach every owner number.
- Someone's **first** `/darsh` sends owners a request. Reply `y<id>` in your own chat, or `/darsh approve <id>` from any owner number.
- Approved people can use `/darsh` freely after that. They never get owner powers.
- Reminders, scheduled messages, access changes and code changes are **owner only**. Scheduled messages never send without approval; ones missed while offline are skipped, not sent late.
- **Code changes apply on their own**, using a strong model only (Opus first, never the free fallback). Every change is checked and tested first, committed to a local git history, and rolled back automatically if anything fails. Say "undo the last change" to revert.
</details>

<details>
<summary><b>Personality</b></summary>

Replies follow [`ping/personality.md`](ping/personality.md): it texts like a sharp friend on
WhatsApp. Lowercase, answer first, one to three short bursts, WhatsApp formatting only, and it
mirrors your language (English, Hindi, Hinglish). It reacts with a real emoji when one fits,
shows 👀 on slow asks, and merges messages you send in quick succession into one turn.
Edit the file any time; changes apply on the next message.
</details>

<details>
<summary><b>Safety</b></summary>

- **Secrets never leave.** Every text and file Ping sends passes an outbound guard that redacts API keys, tokens, private keys and the gateway's own live keys. A file holding a secret is blocked and the owner is told in their own chat.
- **Every chat has an audience.** In groups, Ping only uses what was said in that group and never hints at private chats. Private chats stay private.
- **Logs and reports** about the assistant can only be sent to the owner's own chat.
- **Payments:** UPI requests only build a pay link and QR for a human to open; Ping never pays.
</details>

> [!WARNING]
> Ping uses an unofficial WhatsApp connection (Baileys). WhatsApp can ban numbers for
> automation. The approval step keeps Ping quiet, but the risk is not zero.

<details>
<summary><b>Two machines, one assistant</b></summary>

Ping can run on a laptop and an always-on tablet at the same time, both linked to the same WhatsApp.

- The **laptop** (primary) answers at once whenever it is awake.
- The **tablet** (standby) waits about 30 seconds. Every reply appears on both linked devices, so it can see whether the laptop already answered. It only steps in if not. This works even on networks that block Tailscale.
- Scheduled items are fired by the machine that created them; the other fires them two minutes later only if it never saw them go out.
- A **sync job** (`ping/sync.mjs`, every two minutes on the laptop) merges approvals, people, contacts and schedules both ways, and moves self-edits between the machines. Tests run before any code is deployed. When the tablet comes back online, it catches up on the next run.
- Deletions are kept as small markers, so a removal on one machine is never undone by the other.
</details>

---

## ✦ Quick start

<details open>
<summary><b>1. Gateway on a Mac</b></summary>

Full guide: [docs/mac-setup.md](docs/mac-setup.md)

1. Build [Magpie](https://github.com/yetone/magpie) (`make app`) and [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) (`npm install && npm run build`) from source.
2. Run FreeLLMAPI as a login service with [`scripts/run-freellmapi.sh`](scripts/run-freellmapi.sh).
3. Add your free API keys in the FreeLLMAPI dashboard, then rank them with `python3 scripts/make-order.py`.
4. In Magpie, add FreeLLMAPI as a provider and create the four role groups.
5. Check everything with `aigw test`.
</details>

<details>
<summary><b>2. The 24/7 tablet</b></summary>

Full guide: [docs/tablet-setup.md](docs/tablet-setup.md)

Any old Android works, even 32-bit. Termux runs FreeLLMAPI as a service that restarts on
crash and starts at boot. Tailscale makes it reachable from anywhere. Setup can be done
entirely over USB with `adb`.
</details>

<details>
<summary><b>3. Ping on WhatsApp</b></summary>

```bash
cd ping
npm install
node --test test.mjs     # privacy and approval rules
node ping.mjs            # scan the QR: WhatsApp → Linked devices → Link a device
```

Defaults: gateway `http://127.0.0.1:3425/v1`, model `group/coder`. For fast replies use a quick chat role (we use `group/chat`: Groq Qwen 3.8 first, about 0.5 to 1 second per reply, with tools).
Override with `PING_GATEWAY` and `PING_MODEL`.

**Run it 24/7 on the tablet with the Mac as the smart brain.** Set `PING_GATEWAY` to the Mac's
Magpie over Tailscale and `PING_FALLBACK_GATEWAY` to the tablet's own FreeLLMAPI
(`PING_FALLBACK_KEY=from-db`). Ping uses the Mac's top models while it is awake and switches to
the free pool when it sleeps, rechecking every two minutes.
</details>

<details>
<summary><b>Daily commands</b></summary>

```bash
aigw status        # services up? which keys?
aigw test          # one request through every role, and who answered
aigw restart       # restart FreeLLMAPI
aigw logs          # follow the log
aigw backup        # snapshot the key database
TABLET_IP=<ip> aigw sync-tablet   # push keys and provider order to the tablet
TABLET_IP=<ip> aigw tablet        # open a shell on the tablet
```
</details>

---

## ✦ FAQ

<details>
<summary><b>Is it really free?</b></summary>

The software is free and open source. The free pool uses providers' free tiers, which have
daily and monthly limits. Paid subscriptions you already hold (like a Google plan) slot in on top.
</details>

<details>
<summary><b>Do I get unlimited Claude or GPT?</b></summary>

No. Top models come only from subscriptions you hold, with their normal limits. The free pool
is mostly fast and mid-sized models. Failover means you rarely hit a wall, not that the walls are gone.
</details>

<details>
<summary><b>Can one free provider be used with many accounts?</b></summary>

Don't. Providers ban account farming, often taking your real account with it. PingBot stacks
different providers, one account each.
</details>

<details>
<summary><b>What went wrong while building this?</b></summary>

Plenty, and it's all in [docs/lessons.md](docs/lessons.md): blocked downloads, broken
toolchains, a 32-bit tablet, and busy free models.
</details>

---

## ✦ Repository map

```text
assets/       banner
docs/         mac-setup · tablet-setup · lessons
memory/       shared-memory rules for agents
ping/         WhatsApp assistant (bot, rules, tools, extras, outbound guard, scheduling + self-edit, tests, personality)
scripts/      aigw, provider ordering, free-pool cleanup, start scripts, tablet setup
```

## ✦ Credits

- [Magpie](https://github.com/yetone/magpie) by yetone, MIT
- [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) by tashfeenahmed, MIT
- [Baileys](https://github.com/WhiskeySockets/Baileys), [pdfkit](https://pdfkit.org), [pdf-parse](https://www.npmjs.com/package/pdf-parse), [Model Context Protocol servers](https://github.com/modelcontextprotocol/servers)
- Banner generated with a free image model through FreeLLMAPI

<p align="center"><sub>MIT licensed · built for one person, shared for anyone</sub></p>
