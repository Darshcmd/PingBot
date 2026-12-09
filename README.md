<p align="center">
  <img src="assets/banner.jpg" alt="Ping Bot: hand-drawn cats, one saying Ping Bot" width="70%">
</p>

<h1 align="center">PingBot</h1>

<p align="center">
  <b>All my AI accounts behind one door. Usable from my phone, even with the laptop shut.</b>
</p>

<p align="center">
  <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-yes-0f766e?style=flat-square">
  <img alt="Cost" src="https://img.shields.io/badge/cost-%E2%82%B90-d97706?style=flat-square">
  <img alt="No Docker" src="https://img.shields.io/badge/docker-not%20needed-334155?style=flat-square">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square">
</p>

<p align="center">
  <a href="#what-it-is">What it is</a> ·
  <a href="#how-it-fits-together">How it fits</a> ·
  <a href="#roles">Roles</a> ·
  <a href="#studio">Studio</a> ·
  <a href="#ping-on-whatsapp">Ping</a> ·
  <a href="#setup">Setup</a> ·
  <a href="#the-journey">The journey</a>
</p>

---

## What it is

I had a ChatGPT plan, Copilot through college, Antigravity, and a pile of free API keys. Every app
wanted its own login and every limit hit at the worst moment. So I put them all behind one
local endpoint that picks the best model for the job and quietly moves on when one runs dry.

Then it grew:

- **One endpoint, many models.** Point any OpenAI or Anthropic style client at it and ask for a
  role (`group/coder`, `group/chat`...). It starts with the strongest model I have and falls
  back down the list when a limit hits.
- **A free pool** of around 20 providers (Google AI Studio, Groq, NVIDIA, Z.ai, Mistral,
  OpenRouter and more), about 700M free tokens a month, rotated automatically.
- **Studio**, a chat app that looks and feels like a normal AI chat, plus a "factory" that splits
  a bigger job across several models and a live map that shows every request as it moves.
- **One permanent phone link.** When the Mac is awake, the phone gets everything. When it's off,
  chat and the factory keep running on free cloud models.
- **Ping**, an assistant inside my own WhatsApp that only ever reads messages starting with `/darsh`.
- **A 2017 Android tablet** running the free pool around the clock.

Total spend: nothing. Everything runs on free plans or accounts I already had.

---

## How it fits together

```mermaid
flowchart TD
    Phone["Phone (anywhere)"] --> CF["Cloudflare app<br/>permanent link, locked"]
    CF -->|Mac awake| T["ngrok tunnel"] --> ST
    CF -->|Mac off| FREE["Free cloud models<br/>Gemini · Groq · NVIDIA"]
    ST["Studio on the Mac<br/>chat · factory · live map"] --> R
    A["Coding agents, any OpenAI client"] --> R
    W["WhatsApp /darsh"] --> P["Ping"] --> R
    R["Router<br/>roles · failover · shared memory and tools"]
    R --> S1["ChatGPT"]
    R --> S2["Copilot · Antigravity"]
    R --> FP["Free pool (Mac, and the tablet 24/7)"]
```

<details>
<summary><b>Plain-text version</b></summary>

```
phone ─► Cloudflare app ─┬─ Mac awake ─► tunnel ─► Studio ─┐
                         └─ Mac off ───► free cloud models  │
agents, scripts ────────────────────────────────────────────┼─► router ─► ChatGPT · Copilot · Antigravity
WhatsApp /darsh ─► Ping ────────────────────────────────────┘           └─► free pool (Mac + tablet)
```
</details>

---

## Roles

Ask for a role as the model name. Each one has its own ordered list.

| Model | For | Order |
|---|---|---|
| `group/planner` | plans, architecture, specs | GPT-6 Luna, Gemini 4 Hydrogen, GPT-5.6 Luna, free pool |
| `group/coder` | writing and fixing code | GPT-6 Luna, Gemini 4 Hydrogen, GPT-5.6 Luna, Copilot, free pool |
| `group/reviewer` | reviews, second opinions | GPT-6 Luna, Gemini 4 Hydrogen, GPT-5.6 Luna, a panel of free models |
| `group/fast` | quick jobs, routing, commit messages | GPT-5.6 Luna, GPT-OSS 120B on Groq, small free models, Copilot |
| `group/chat` | everyday chat and WhatsApp | GPT-6 Luna, GPT-5.6 Luna, Gemini 4 Hydrogen, Copilot, GPT-OSS 120B |

The strongest model goes first everywhere, unless a cheaper one burns far less quota for nearly
the same answer. Slow providers sit at the end. Old OpenAI model names (`gpt-5`, `o3`) get sent to
the top chain instead of failing. Nothing here shares accounts or uses tricks that could get an
account banned.

<details>
<summary><b>Keeping the free pool clean</b></summary>

The free catalog lists hundreds of models and most aren't worth a request: safety classifiers,
tiny toy models, role-play fine-tunes, duplicate copies. [`scripts/prune-models.mjs`](scripts/prune-models.mjs)
switches them off and keeps them off after catalog updates. Run it with `--dry` first.
Provider order comes from [`scripts/make-order.py`](scripts/make-order.py): providers I hold a key
for first, ranked by quality and speed, unknown resellers last. A few providers need no key at all
and get added on their own.
</details>

<details>
<summary><b>Connect a client</b></summary>

| Client type | Base URL | Model |
|---|---|---|
| OpenAI-compatible | `http://127.0.0.1:3425/v1` | `group/coder` |
| Anthropic-compatible | `http://127.0.0.1:3425` | `group/coder` |
</details>

---

## Studio

A web app on the Mac (`127.0.0.1:3430`) that also works as a phone app (add it to your home screen).

**Chat.** Modes for Auto, Fast, Think, Code and Review, each mapped to a role. DeepSearch searches
the web first without spending a model call, then answers with links. Chats stay in the browser.

**Factory.** Give it a goal and watch it work:

1. a planner splits the goal into 2 to 6 tasks and decides what depends on what
2. workers run them, up to three at a time, in lanes (research, code, write, quick)
3. a reviewer checks everything against the goal
4. an assembler merges it into one finished answer

A test run ("build a tip calculator, research tip percentages, write a usage note") finished in
53 seconds with three workers and a working calculator at the end.

**Live map.** Every request on the gateway, drawn as it happens: who asked, which role, which
account, which model answered. Blue dots go out, green ones come back, red means it failed. It
only reads logs the gateway already writes, so watching it costs zero usage.

**On the phone.** One permanent `workers.dev` link, locked with a private key:

- **Mac awake:** the link relays everything to the Mac through a fixed ngrok address, so the
  phone gets every model, the factory and the live map.
- **Mac off or asleep:** chat and DeepSearch run on free cloud models (Gemini, GLM, Nemotron,
  Qwen, GPT-OSS). The factory runs inside the phone's browser, so keep the page open.

The key travels after a `#` in the link, which browsers never send over the network. The page
swaps it for a cookie once and the phone stays signed in for about a year. Wrong keys get
slowed down. Without the key you only ever see a lock screen.

---

## Ping on WhatsApp

Ping lives in my own WhatsApp as a linked device. **It only reads messages that start with
`/darsh`.** Everything else, in every chat, is dropped before it's stored or sent anywhere.

```text
Friend:  /darsh what's a good name for a coffee shop?
Me (in my own chat):  Request #4 · Rahul wants to use the assistant. Reply y4 or n4
Me:      y4
Friend:  ← "Grounds & Co. Short, warm, easy to say."
```

| Send | Ping does |
|---|---|
| `/darsh <question>` | answers in one to three short texts |
| `/darsh make a pdf with ...` | sends a PDF |
| `/darsh make an image of ...` | sends an image |
| a PDF or photo with `/darsh summarise this` | reads it and answers |
| `/darsh remind me at 7am to call mom` | messages me at 7 |
| `/darsh send "happy birthday" to +91... at 12am` | drafts it, waits for my yes, sends on time |
| a voice note starting with `/darsh` | transcribes and answers |
| `/darsh make a poll: pizza, biryani or momos` | sends a poll |
| `/darsh upi request 250 to rahul@okicici` | sends a pay link and QR (it never pays) |
| `/darsh change your code so ...` | edits itself, runs tests, rolls back if anything breaks |
| `/darsh stop` | drops the answer it was writing |

<details>
<summary><b>Access and safety</b></summary>

- Someone's first `/darsh` sends me a request. I approve it with `y<id>`. Approved people never get owner powers.
- Reminders, scheduled messages, access changes and code changes are owner only.
- Every outgoing text and file passes a guard that strips API keys, tokens and passwords.
- In groups, Ping only uses what was said in that group.
- Ping texts like a friend, not a manual: lowercase, answer first, mirrors English, Hindi or
  Hinglish. Its style lives in [`ping/personality.md`](ping/personality.md).
</details>

> [!WARNING]
> Ping uses an unofficial WhatsApp connection. WhatsApp can ban numbers for automation. The
> approval step keeps it quiet, but the risk isn't zero.

<details>
<summary><b>Laptop and tablet together</b></summary>

Both are linked to the same WhatsApp. The laptop answers right away when it's awake. The tablet
waits about 30 seconds and only steps in if nobody answered. A sync job every two minutes merges
approvals, contacts, schedules and code changes both ways.
</details>

---

## Setup

<details open>
<summary><b>Mac</b></summary>

Full guide: [docs/mac-setup.md](docs/mac-setup.md)

1. Build the router and the free pool from source and run them as login services
   ([`scripts/run-freellmapi.sh`](scripts/run-freellmapi.sh)).
2. Add free API keys in the pool's dashboard, then run `python3 scripts/make-order.py`.
3. Create the five role groups in the router.
4. Check it: `aigw test`.
</details>

<details>
<summary><b>Phone link</b></summary>

1. A free ngrok account gives the Mac one fixed address (`aigw` writes the tunnel service).
2. A free Cloudflare account hosts the permanent link. One script tests which free models answer,
   uploads the keys as encrypted secrets and deploys.
3. `aigw phone` prints the link, or use **Open on phone** in Studio for a QR code.
</details>

<details>
<summary><b>The 24/7 tablet</b></summary>

Full guide: [docs/tablet-setup.md](docs/tablet-setup.md). Any old Android works, even 32-bit.
Termux keeps the free pool running and restarts it at boot. Setup can be done over USB with `adb`.
</details>

<details>
<summary><b>Ping</b></summary>

```bash
cd ping
npm install
node --test test.mjs     # privacy and approval rules
node ping.mjs            # scan the QR: WhatsApp > Linked devices > Link a device
```

Point it elsewhere with `PING_GATEWAY` and `PING_MODEL`. With `PING_FALLBACK_GATEWAY` set to the
tablet, Ping uses the Mac's top models while it's awake and the free pool while it sleeps.
</details>

<details>
<summary><b>Daily commands</b></summary>

```bash
aigw status     # what's running, which keys
aigw test       # one request through every role
aigw phone      # my phone link
aigw restart    # restart the free pool
aigw logs       # follow the log
aigw backup     # snapshot the key database
aigw update     # pull and rebuild
```
</details>

---

## The journey

This started as "make my setup match my friend's" and kept going.

**Rebuilding the base.** I updated and rebuilt everything from source, no Docker. The rebuild
deleted a native database module halfway through, which took a while to spot: installing it from
the wrong folder quietly removed it. Some free providers need no key at all, so they got switched
on. Then I sorted every role so the strongest model is tried first and only everyday chat stays
on the fast lane. I also wrote a list of which missing keys would help most, biggest wins first.

**Wanting to see it.** Logs are fine until you have five apps hitting twenty providers. So I built
Studio: a chat that feels like the apps I already use, and a factory where a job gets split up and
you can watch each piece move down the line. Then the live map, with one rule: watching it must
not cost a single extra request. It reads the logs the gateway already keeps, nothing more. The
first version showed no wires at all, because a stray style rule shrank the whole drawing to 18
pixels wide.

**Getting it onto my phone.** This is where most of the time went.

- The private network I planned to use was blocked on my college Wi-Fi.
- A free Cloudflare quick tunnel came next. It got an address, but every connection timed out:
  the same firewall blocks the port it needs. On the phone that showed up as error 1033.
- ngrok worked, because it uses the normal web port. Its free plan includes one fixed address,
  so the link stopped changing on every restart. Before exposing anything, I put a lock in front:
  a private key, a long-lived cookie, and a limit on wrong guesses.
- The QR code to unlock the phone came out unscannable at first. The app's icon style was
  drawing it with thick rounded lines.

**"Can it work when the Mac is dead?"** The premium accounts can't leave the Mac, so the answer
had to be a fallback. A free cloud server looked good until I read the fine print: a card at
signup, and free machines that sit idle get taken back, which a personal gateway mostly does.
Vercel was blocked by college. Cloudflare Workers got through, and the free plan is plenty. So
now one permanent link relays to the Mac when it's awake and talks to free models directly when
it isn't. Before deploying it tests every free model and keeps only the ones that answer. On the
first run Kilo's key had expired and one big model wasn't on the free tier, and both got dropped
without me doing anything.

**Making it faster, not dumber.** The first factory test took 75 seconds. Most of that wasn't
the models: about 19 seconds went to waiting on one slow website during research. A web page
now gets 4 seconds, and the same job takes 53 seconds on the same top models. I also tested
asking the planner to think less. It saved a second or two and made the plans worse, so I left
it alone.

More of the bumps along the way, from blocked downloads to a 32-bit tablet, are in
[docs/lessons.md](docs/lessons.md).

---

## FAQ

<details>
<summary><b>Is it really free?</b></summary>

Yes, for me. The software here is free, the free pool uses providers' free tiers (with daily and
monthly limits), and the hosting is on free plans. Paid plans you already have slot in on top.
</details>

<details>
<summary><b>Do I get unlimited GPT or Claude?</b></summary>

No. Top models only come from accounts you hold, with their normal limits. Failover means you
rarely hit a wall, not that the walls are gone.
</details>

<details>
<summary><b>Can I stack many accounts on one free provider?</b></summary>

Don't. Providers ban account farming and often take your real account with it. This stacks
different providers, one account each.
</details>

---

## Repository map

```text
assets/    banner
docs/      mac setup, tablet setup, lessons
memory/    shared-memory rules for agents
ping/      the WhatsApp assistant, its guard, tools, tests and personality
scripts/   aigw, provider ordering, free-pool cleanup, start scripts, tablet setup
```

<p align="center"><sub>MIT licensed · built for one person, shared for anyone</sub></p>
