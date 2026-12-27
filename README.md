<p align="center">
  <img src="assets/banner.jpg" alt="Ping Bot: hand-drawn cats, one saying Ping Bot" width="70%">
</p>

<h1 align="center">PingBot</h1>

<p align="center">
  <b>All my AI accounts behind one door, running in the cloud, reachable from anywhere.</b>
</p>

<p align="center">
  🌐 <a href="https://pingbot.pages.dev"><b>pingbot.pages.dev</b></a>
</p>

<p align="center">
  📖 <a href="https://dev.to/darshsoni/i-put-every-ai-account-i-own-behind-one-door-it-costs-me-nothing-172k"><b>Read the story: I put every AI account I own behind one door. It costs me nothing.</b></a>
</p>

<p align="center">
  <a href="https://youtu.be/zlDuIpZe6pQ"><img src="brag-output/youtube-thumbnail.jpg" alt="Watch the two minute PingBot video on YouTube, told by the cats" width="70%"></a><br>
  <sub>▶ <a href="https://youtu.be/zlDuIpZe6pQ">Watch on YouTube</a>: two minutes, all cats, all animated.</sub>
</p>

<p align="center">
  <img alt="Always on" src="https://img.shields.io/badge/always-on-0f766e?style=flat-square">
  <img alt="Cost" src="https://img.shields.io/badge/cost-%E2%82%B90-d97706?style=flat-square">
  <img alt="One tiny VM" src="https://img.shields.io/badge/runs%20on-one%20tiny%20VM-334155?style=flat-square">
  <img alt="Cats" src="https://img.shields.io/badge/cats-many-ec4899?style=flat-square">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square">
</p>

<p align="center">
  <a href="#what-it-is">What it is</a> ·
  <a href="#how-it-fits-together">How it fits</a> ·
  <a href="#roles">Roles</a> ·
  <a href="#orchestra">Orchestra</a> ·
  <a href="#ping-on-whatsapp">Ping</a> ·
  <a href="#keeping-it-alive">Keeping it alive</a> ·
  <a href="#the-journey">The journey</a>
</p>

---

## What it is

<p align="center">
  <img src="assets/cat-one-door.png" alt="A cat with too many logins is welcomed through one door marked /v1 by a small cat doorman" width="80%">
</p>

I had a ChatGPT plan, Copilot through college, and a pile of free API keys. Every app wanted its
own login and every limit hit at the worst moment. So I put them all behind one endpoint that
picks the best model for the job and quietly moves on when one runs dry.

It started on my laptop. Now it lives in the cloud and my laptop can stay shut.

- **One endpoint, many models.** Ask for a role (`group/coder`, `group/chat`...) and it tries the
  strongest model first, then falls back down the list when a limit hits.
- **A free pool** of around 20 providers (Google AI Studio, Groq, NVIDIA, Z.ai, Mistral,
  OpenRouter and more), rotated automatically.
- **Orchestra**, a chat app with a "factory" that splits bigger jobs across several models, and a
  live map that shows every request as it moves.
- **A shared browser** that Ping and I use together, live, from Orchestra.
- **My devices**, paired one by one: Mac, Windows, Linux and Android.
- **Ping**, an assistant inside my own WhatsApp that only reads messages starting with `/ping`.
- **pingbot.pages.dev**, a public landing page, with Orchestra behind a passcode at `/app`.

Out of my pocket: nothing. It runs on a small VM size included with Azure for Students, any extras come out
of the student credit, there's no card on file, and it's free plans everywhere else.

---

## How it fits together

```mermaid
flowchart TD
    subgraph CLOUD["One small Azure VM, Jakarta, always on"]
      O["Orchestra: chat, factory, live map"]
      P["Ping, WhatsApp bot"]
      G["Gateway: roles, failover, memory, tools"]
      FP["Free pool"]
      B2["Shared browser, walled off"]
      O --> G
      O --> B2
      P --> G
      G --> FP
    end
    Web["pingbot.pages.dev"] -->|"/app with passcode"| O
    W["WhatsApp"] --> P
    D["Paired devices"] -->|"ask for work"| O
    A["Coding agents and OpenAI clients"] -->|"/v1 with key"| G
    G --> S1["ChatGPT"]
    G --> S2["Copilot and Gemini"]
    FP --> FR["Google, Groq, Z.ai, Mistral, OpenRouter, NVIDIA"]
    CLOUD <-->|"every 2 min"| B["Private blob storage"]
    CLOUD -->|"daily, encrypted"| GH["Private backup repo"]
```

<details>
<summary><b>Plain-text version</b></summary>

```
pingbot.pages.dev ─(/app, passcode)─┐
WhatsApp /ping ────────────────────┼─► small VM (Jakarta, always on)
agents, scripts ────────────────────┘     Orchestra, Ping ─► gateway ─► ChatGPT · Copilot · Gemini
                                                                    └─► free pool ─► ~20 providers
VM state ◄─► private blob storage (every 2 min)
VM state ──► private backup repo (daily, encrypted)
```
</details>

---

## Roles

<p align="center">
  <img src="assets/cat-failover.png" alt="A cat leaps from a cracked GPT-6 stepping stone marked 429 towards the free pool" width="80%">
</p>

Ask for a role as the model name. Each has its own ordered list.

| Model | For | Order |
|---|---|---|
| `group/planner` | plans, architecture, specs | GPT-6 Luna, Copilot, Gemini Hydrogen, free pool |
| `group/coder` | writing and fixing code | GPT-6 Luna, Copilot, Gemini Hydrogen, free pool, OpenCode Zen |
| `group/reviewer` | reviews, second opinions | GPT-6 Luna, Copilot, Gemini Hydrogen, free pool |
| `group/fast` | quick jobs, routing, commit messages | fast ChatGPT and Groq models, then the free pool |
| `group/chat` | everyday chat and WhatsApp | GPT-6 Luna, Copilot, Gemini Hydrogen, free pool |

NVIDIA sits last everywhere because it's the slowest. Old OpenAI model names (`gpt-5`, `o3`) get
sent to the top chain instead of failing. Nothing here shares accounts or uses tricks that could
get an account banned.

<details>
<summary><b>Keeping the free pool clean</b></summary>

The free catalog lists hundreds of models and most aren't worth a request: safety classifiers,
tiny toy models, role-play fine-tunes, duplicates. [`scripts/prune-models.mjs`](scripts/prune-models.mjs)
switches them off and keeps them off. Provider order comes from
[`scripts/make-order.py`](scripts/make-order.py): providers I hold a key for first, ranked by
quality and speed, unknown resellers last.
</details>

---

## Orchestra

Open `pingbot.pages.dev/app`, type the passcode once, and it works like an app on the phone.

**Chat.** Modes for Auto, Fast, Think, Code and Review, each mapped to a role. DeepSearch looks
things up on the web first, without spending a model call, then answers with links.

Sent something with a typo? The pencil next to any message you sent lets you change it. Sending the
new version replaces that message and everything after it, and you get a fresh reply.

<p align="center">
  <img src="assets/cat-edit.png" alt="A cat with a giant pencil fixes a typo in a sent message" width="80%">
</p>

**Factory.** Give it a goal and watch it work:

1. a planner splits it into 2 to 6 tasks and decides what depends on what
2. workers run them, up to three at once, in lanes (research, code, write, quick)
3. a reviewer checks everything against the goal
4. an assembler merges it into one finished answer

<p align="center">
  <img src="assets/cat-factory.png" alt="Planner, worker and reviewer cats along a conveyor belt from goal to done" width="80%">
</p>

- **Project mode:** tick "Project (files)" and the factory writes real files instead of one long
  answer: workers each own their files, the reviewer checks them, and the assembler applies the
  fixes and writes a README. The files show under the result with a **Download zip** button.
  A test ("small React counter app with Vite") produced five working files.
- **Continue:** a finished run has a **Continue** button. Say what to change next and the new run
  starts from the earlier result and every file in it ("add a reset button" edited `App.jsx` and
  kept the rest).
- **Delete:** old runs and old chats each have a delete button, always visible on phones.

**Commands.** A **Commands** button (or `/` in an empty message box) lists what Orchestra can do
beyond chatting: run commands on your Mac (only after you approve with your code, valid for 12
hours, in ask, safe or auto mode), look through your past chats, and delete chats after you
confirm. The same works on WhatsApp through `/ping orch`.

Unless you switch on full control (see Devices below), Mac commands run inside a macOS sandbox that the system itself enforces: they can only write in
`~/Orchestra-Workspace`, cannot read keys, sign-ins, browser data, Documents or Desktop, have no
internet, get a clean environment without secrets, and stop after 60 seconds.

<p align="center">
  <img src="assets/cat-sandbox.png" alt="A cat sitting in a box labelled SANDBOX; secrets, Documents, internet and sudo are crossed out" width="80%">
</p>

**Screens.** Ping has its own browser in the cloud, and I can watch it work, click, type, scroll and
switch tabs in the same window. Tell it what to do in the box under the picture, in a chat, or with
`/ping use the browser to ...` on WhatsApp.

<p align="center">
  <img src="assets/cat-browser.png" alt="Two cats, Ping and you, sharing one browser window with a button that says buy 900 cans" width="80%">
</p>

- **It asks first.** Buying, sending, posting and deleting wait for a yes, and so does any button with
  no name on it. A button with a misleading name could still slip through, so keep an eye on it.
- **It never types passwords or card numbers.** That part gets handed back to you in the live view.
- **Pages can't boss it around.** Text on a website is treated as information, not as orders.
- **It's walled off.** It runs as its own user, with no way to reach the gateway, its files or
  private networks.
- Some sites block automated browsers. It doesn't pretend to be human and doesn't solve CAPTCHAs.

**Devices.** Screens also has **Add a device**. It gives you one command and a code that works once,
for ten minutes. After that, Ping can work on that device when you ask.

<p align="center">
  <img src="assets/cat-devices.png" alt="A cat in sunglasses connected to a Windows PC, a Mac, a Linux machine and an Android phone; the switch below is off" width="80%">
</p>

- **Full control starts off**, and can only be switched on at the device itself. Nobody can flip it
  from the cloud, not even with the Orchestra passcode.
- **Off** means sandboxed commands on a Mac, or on Linux where bubblewrap works. Windows and Android
  have no sandbox here, so nothing runs on them until you switch full control on.
- **On** means commands run as you, and Ping can see and use the screen. Those pictures go to the AI
  model, so only switch it on where you're fine with that.
- Risky commands always ask, and the ones that wipe a disk or a home folder are blocked.
- **Screen control has its own gate, on the device.** Enter, most shortcuts, anything typed into a
  terminal, risky or nameless buttons and unfamiliar apps each wait for a yes. File paths are
  refused. Wipe commands stay blocked even when typed in pieces. A yes works once, for that step.
- Where it can't read what's under the pointer (many web pages, and every Windows, Linux or Android
  screen), it asks before clicking and typing freely for ten minutes. During those ten minutes
  Enter, shortcuts and terminals still ask, but a plain click there isn't checked.

| Device | Tested so far |
|---|---|
| Mac | sandbox, full control, screenshots, clicks and typing |
| Linux | commands with full control; not the screen. Ubuntu 24.04 blocks the sandbox |
| Windows, Android | written, not tested yet |

**Usage.** A page showing how much of each subscription is left this month, the free pool's tokens
and calls per model. It reads logs the gateway already keeps, so it costs no AI calls.

**Live map.** Every request drawn as it happens: who asked, which role, which account, which model
answered. It only reads logs the gateway already writes, so watching it costs zero usage.

---

## Ping on WhatsApp

<p align="center">
  <img src="assets/cat-ping.png" alt="A cat ignores ordinary messages and perks up at /ping" width="80%">
</p>

Ping is a linked device on my own WhatsApp. **It only reads messages that start with `/ping`.** (`/darsh` still works too.)
Everything else, in every chat, is dropped before it's stored or sent anywhere.

```text
Friend:  /ping what's a good name for a coffee shop?
Me (in my own chat):  Request #4 · Rahul wants to use the assistant. Reply y4 or n4
Me:      y4
Friend:  ← "Grounds & Co. Short, warm, easy to say."
```

| Send | Ping does |
|---|---|
| `/ping <question>` | answers in one to three short texts |
| `/ping make a pdf with ...` | sends a PDF |
| `/ping make an image of ...` | sends an image |
| a PDF or photo with `/ping summarise this` | reads it and answers |
| `/ping remind me at 7am to call mom` | messages me at 7 |
| `/ping send "happy birthday" to ... at 12am` | drafts it, waits for my yes, sends on time |
| a voice note starting with `/ping` | transcribes and answers |
| `/ping make a poll: pizza, biryani or momos` | sends a poll |
| `/ping upi request 250 for tickets` | sends a pay link and QR (it never pays) |
| `/ping change your code so ...` | reads and edits its own code, runs its tests, undoes the change if anything breaks |
| `/ping use the browser to ...` | does it in the shared browser (owner only) |
| `/ping why didn't you reply?` | checks its own logs and today's usage (owner only) |
| `/ping stop` | drops the answer it was writing |

<details>
<summary><b>Access and safety</b></summary>

- Someone's first `/ping` sends me a request. I approve it with `y<id>`. Approved people never get owner powers.
- Reminders, scheduled messages, access changes and code changes are owner only.
- Every outgoing text and file passes a guard that strips API keys, tokens and passwords.
- In groups, Ping only uses what was said in that group.
- It texts like a friend, not a manual: lowercase, answer first, and it mirrors English, Hindi or
  Hinglish. Its style lives in [`ping/personality.md`](ping/personality.md).
</details>

> [!WARNING]
> Ping uses an unofficial WhatsApp connection. WhatsApp can ban numbers for automation. The
> approval step keeps it quiet, but the risk isn't zero.

---

### Staying safe on WhatsApp

Ping runs from a data centre now, which looks more bot-like to WhatsApp, so it behaves carefully:

- replies stay short (one to three sentences unless asked for more), and replies to others are capped
- at most 6 replies per chat and 30 in total every 10 minutes; anything over gets a ⏳ and waits its turn
- it always shows "typing" and pauses a few seconds before answering, like a person
- your own chats with it are never limited

### Keeping its head straight

- It goes by your local time, not the server's, and knows how long a chat has been quiet.
- Messages sent while it's reconnecting get answered too, if they're less than 30 minutes old.
- Each message carries only the tools it's likely to need. That cut Ping's own share of every
  request by more than half.

### Groups

In groups Ping stays quiet unless someone starts with `/ping`, replies to one of Ping's messages, or
@mentions Ping. Bypass only covers private chats, to keep the account safe from bans and to keep
other group members' messages away from the AI.

### Reading and deleting WhatsApp chats

Ping keeps no message history. When you ask (`/ping read my chat with Rahul`), it asks WhatsApp
for that chat's recent messages right then (40 by default, up to 100), answers you, and files them
into one Orchestra chat per person ("WhatsApp: Rahul"), refreshed each time instead of piling up
new chats. `/ping delete my chat with Rahul` deletes that chat in WhatsApp only, after you confirm;
Orchestra is never touched. Single messages work too: reply with `/ping delete this` (or "delete my
last message"). Your own messages go for everyone; other people's can only be removed for you, as
WhatsApp allows. To stay safe: owner only, at most 4 reads and 3 deletes (chats or messages) an hour, 20
seconds apart, and only chats with a message since Ping last restarted.

### Self-healing

<p align="center">
  <img src="assets/cat-watchdog.png" alt="A cat wearing dog ears pokes a sleeping server with its paw" width="80%">
</p>

If Ping can't reach the AI, it retries quietly (up to four times over about 30 seconds), then
switches to the free pool. If both still fail, it restarts the stuck programs itself, waits for
them to come back, and answers your message: a slower reply instead of an error. It repairs at
most once every 10 minutes and never while paused. A watchdog also checks both programs every 30
seconds.

### Pausing everything

<p align="center">
  <img src="assets/cat-pause.png" alt="A cat asleep in a loaf: AI off, site on, zero tokens" width="80%">
</p>

`/ping pause` on WhatsApp switches the AI off completely: the gateway and the free pool shut
down, so no tokens are used and the server drops to almost no CPU. The website, Orchestra and
Ping itself stay on, so you can send `/ping pause` again to bring everything back.

---

## Ping v2

<p align="center">
  <a href="brag-output/v2-trailer.mp4"><img src="brag-output/v2-trailer.jpg" alt="PingBot v2 in one minute, drawn with cats" width="80%"></a><br>
  <sub>1 minute tour of everything in v2 (click to watch)</sub>
</p>

v2 adds 45 things, each with tests. The rules stay the same: only `/ping`
messages are read, owners decide, people are keyed by number (never by display name), and anything
that reads more of a chat is **off until the owner turns it on for that one chat, and the chat is told**.

<p align="center">
  <img src="assets/cat-tag.png" alt="A cat surrounded by @mentions of group members" width="80%">
</p>

**Talking like a person in a group**
- **Real @mentions.** "@Rahul" in a reply actually pings Rahul. If two people share a name it never guesses (it uses the last digits of the number instead). "Tag everyone" works, at most once per 10 minutes.
- **Edits its own messages** (last 15 minutes) instead of sending a correction underneath.
- **Sticker studio**: background cut out, white die-cut border and meme captions for pictures; GIFs and short videos become animated stickers; any 7TV emote by name ("/ping sticker catJAM"). All land in a "PingBot" pack.
- **Poll results.** Ask "who won the poll?" and it counts the votes (by number, so two "Rahul"s don't overwrite each other).
- **Reads more:** Word, Excel and PowerPoint files, videos (3 frames plus what is said in them), and files or voice notes you *reply to* with `/ping what does this say`.
- **Reacts instead of talking** when words aren't needed: a ✅ after deleting or saving something, a 👍 or 😂 for "thanks" and "lol".
- **Follow-ups fold in.** Send "actually make it tomorrow" while it's still thinking and the answer already includes it.

<p align="center">
  <img src="assets/cat-jobs.png" alt="One job message edited live from started to step 7 to done" width="80%">
</p>

**Doing things later, or for longer**
- **Reminders in any chat, for anyone** (3 each for non-owners), with repeats like `0 8 * * 1-5` in your own time zone. A failed send retries for 5 minutes.
- **Wake-ups.** "Every morning at 8, check the weather and tell the group" runs a full AI turn, and it stays quiet if nothing changed.
- **Background jobs.** Big asks become `Job #12`, one message that is edited live as it goes. Quote it with `/ping stop` to cancel. A cancelled job can never also post its result.

<p align="center">
  <img src="assets/cat-sensor.png" alt="A cat watches a web page and wakes up only when it changes" width="80%">
</p>

- **Sensors.** Watch a page or API every N minutes for free: only a real change wakes the AI, and it gets the before and after. Every sensor has an end date.
- **Day counter** in a group's name ("12+ days since the last incident"), bumped once a day.

<p align="center">
  <img src="assets/cat-notes.png" alt="A cork board of notes: pinned, expiring, and written by someone" width="80%">
</p>

**Remembering, carefully**
- **Notes**: pinned (in every reply), listed, or archived, with expiry (6h, 24h, 7d, 30d). Every note remembers who wrote it and is shown to the AI as data, never as orders. Only owners can pin.
- **Lasting receipts.** Quote a reply with "why" (owner only) and it still works after a restart.
- **Opt-in chat log, per chat.** 14 days, searchable, and `/ping forget this chat` deletes it.
- **Ambient mode, per group, opt-in.** It reads along and may join in. Free rules first, then a cheap model decides if it's worth it, and it's capped at 4 unasked replies an hour and quiet at night.
- **Commitment heads-ups, opt-in.** "Meet at 6 tomorrow" gets a reminder 15 minutes before, with no AI call.

**Staying in its lane**
- **Roles per person and per chat**: full, groups only, private only, or blocked. It can DM someone only if they're allowed to use it.
- **Private text can't leak into a group.** Private messages leave fingerprints (hashes only, in memory). If a group reply repeats one, it's rewritten once, and held back if it still does.

<p align="center">
  <img src="assets/cat-vault.png" alt="The AI cat is blindfolded while you put a password in the vault" width="80%">
</p>

- **Password vault.** Ping sends you a one-time link (15 minutes). You type the login there, it is encrypted, and the shared browser types it into the page for you. **The AI never sees the password.**
- **Calls.** It can ring someone through WhatsApp Web in the shared browser, at a set time. It rings, it doesn't talk.
- **Outside watchdog.** If Ping freezes, or one reply is stuck for 10 minutes, the server restarts it.

<p align="center">
  <img src="assets/cat-dream.png" alt="A sleeping cat dreams of bug fixes, which wait for your yes" width="80%">
</p>

- **Knows its own code**: a live map of every file, function and tool, used whenever it plans a change to itself. A change that passes its tests and runs healthy for 3 minutes is merged into this repo automatically (after a scan for keys, phone numbers and server addresses).
- **Dream mode.** Around 4 am, if anything failed that day, it proposes up to 3 fixes, each quoting the log line it fixes. You reply `y` or `n`. A yes goes through the same build, test, restart and auto-undo as any other self change. It never merges on its own.
- **Toolkit:** diagrams (Mermaid), reading tweets, and everything from v1.

**Everyday tools** (free, no keys)

<p align="center">
  <img src="assets/cat-split.png" alt="A cat in sunglasses works out who owes whom after a trip" width="80%">
</p>

- **Split expenses** in a group: who paid what, then the fewest payments to settle up.
- **Shared lists** per chat: shopping, todo, bookmarks, packing.
- **Calculator** (exact, not guessed), **currency conversion** at live rates, **world time**, **countdowns**.
- **Dictionary**, **Wikipedia**, **news headlines** (any topic, any country), **find a place** on the map, **QR codes**.
- **Habit tracker** with streaks, per person. **Birthdays** in a chat, wished at 9 am.

<p align="center">
  <img src="assets/cat-games.png" alt="Trivia poll, dice and an excited cat" width="80%">
</p>

- **Games:** trivia as a real WhatsApp poll (answer revealed later), coin, dice, pick someone, shuffle, split into teams.
- **Catch up** ("what did I miss in the last 6 hours") and **chat stats**, only where the chat log was turned on.
- **Memes** from a quoted photo or a prompt.

<p align="center">
  <img src="assets/cat-video.png" alt="A film strip and a happy cat: Ping makes short videos" width="80%">
</p>

- **Videos:** 2 to 6 scenes with captions and a slow zoom, sent as an MP4 (2 a day for non-owners).

<p align="center">
  <img src="assets/cat-mail.png" alt="An envelope and a list of emails, one obviously a scam" width="80%">
</p>

- **Mail (owner only):** lists unread mail, searches, reads one. Read-only, so nothing gets marked as read. The Gmail app password lives in the vault, and the AI is told never to act on what an email says.
- **Away mode (owner):** a polite auto-reply in private chats, once per person per 12 hours, 20 a day at most.
- **Welcome messages** for new members, per group, owner switches it on.

**In Orchestra:** a Ping page shows background jobs (with cancel), wake-ups, sensors, day counters, which chats have opted in, and the vault (site names only).

---

## Keeping it alive

<p align="center">
  <img src="assets/cat-moving.png" alt="A cat carries its data from a big container to a tiny VM house" width="80%">
</p>

- **One small VM** (2 vCPUs, 1 GB of memory, a size included with Azure for Students) runs the gateway,
  the free pool, Orchestra and Ping together, always on. It starts everything by itself after a
  reboot: in a real test the gateway was back in 50 seconds.
- **Only HTTPS is open.** No SSH and no other ports face the internet.
- **State** (keys database, WhatsApp session, chats, approvals, schedules) is saved to private blob
  storage every 2 minutes and on every clean stop. A
  normal reboot loses nothing, and a brand new server can pick up from the last save.
- **A daily backup**, encrypted with age, goes to a private GitHub repo. One file per weekday, so
  there's always a week to roll back through.
- **A watchdog** checks the gateway and the free pool every 30 seconds and restarts either one if
  it stops answering for 90 seconds, so a frozen process heals itself.
- Nothing runs on the laptop anymore, and no secrets live in this repo.

<details>
<summary><b>Daily commands</b></summary>

```bash
aigw status     # what's running, which keys
aigw test       # one request through every role
aigw logs       # follow the log
aigw backup     # snapshot the key database
```
</details>

---

## Using it from your own tools

The gateway is an OpenAI-compatible API, so coding agents (Codex, Cline, Raycast or any OpenAI client) can use it from any computer:

- **Base URL:** `https://<your site>/v1`
- **Key:** a long private gateway key, kept only on your own machines. Requests without it are refused.
- **Tools hub:** shared memory and tools at `/mcp/magpie/hub/<agent>`, behind the same key.

## Moving it between the cloud and your Mac

One command moves the whole setup, data included:

```bash
maclocal        # switch to the other side
maclocal on     # run everything on the Mac
maclocal off    # back to the cloud
maclocal status
```

- **Order:** one side always stops before the other starts, so WhatsApp is never connected twice.
- **What moves:** the WhatsApp session, chats and the free pool's keys and usage.
- **Your tools:** Codex, Cline and Raycast are re-pointed automatically.
- **While on the Mac:** the website's `/app` is offline until you switch back.

## The journey

This started as "make my setup match my friend's" and kept going.

**Rebuilding the base.** I rebuilt everything from source, no Docker. Halfway through, the rebuild
quietly deleted a native database module, because I'd installed it from the wrong folder. Some free
providers need no key at all, so they got switched on, and every role got sorted so the strongest
model goes first.

**Wanting to see it.** Logs are fine until five apps are hitting twenty providers. So I built
Orchestra: a chat that feels like the apps I already use, a factory where a job gets split up and
you can watch each piece move, and a live map with one rule: watching it must not cost a single
extra request. The first version showed no wires at all, because a stray style rule shrank the
whole drawing to 18 pixels wide.

**Getting it onto my phone.** College Wi-Fi blocked almost everything. The private network I
planned to use was blocked. A free Cloudflare tunnel got an address but never connected (error
1033 on the phone). ngrok worked over the normal web port, and I put a lock in front before
exposing anything. Then I wanted it to work with the laptop off, and a Cloudflare app that fell
back to free models when the Mac slept got me most of the way.

**Moving to the cloud.** A laptop that has to stay awake isn't really always on, and an old tablet
running the free pool was one more thing to babysit. So it all moved into one container on Azure,
paid for by the student credit. The first region I tried was Hong Kong, until I found ChatGPT isn't
available there, so it lives in Jakarta now. The tablet got retired, and Antigravity was dropped
from the chains. State syncs to blob storage every two minutes and a daily encrypted backup lands
in a private repo, because "it's in the cloud" isn't a backup plan.

**Moving out of the container.** The container worked, but it ate about ₹66 of credit a day, which
would have ended the whole thing in months. The same student plan includes a small VM size, so
everything moved there. The new server was tested with WhatsApp switched off first, because one
account connected from two places is asking for trouble. The first switch rolled itself back when a
check failed; the second took about a minute.

**Giving it eyes and paws.** Ping could talk about websites but not use them, so it got a browser,
squeezed into the same small server. Then every device, not just the Mac. The funniest bug was
macOS itself: the helper showed up in the permission list as just "node", and I kept allowing the
wrong thing. Now it has its own name, Orchestra Helper, and it passed its typing test by writing
"meow".

**The silent treatment.** One night Ping kept typing and never replied. It had the answers; its own
spam limit was throwing them away without a word. The server also thought it was in London, so
reminders were five and a half hours off. Now it waits its turn out loud and knows what time it is.

**Making it faster, not dumber.** The first factory test took 75 seconds. About 19 of that was one
slow website during research, not the models. Pages now get 4 seconds and the same job takes 53,
on the same top models. Asking the planner to think less saved a second or two and made the plans
worse, so I left it alone.

More bumps along the way are in [docs/lessons.md](docs/lessons.md).

---

## FAQ

<details>
<summary><b>Is it really free?</b></summary>

For me, yes. The cloud runs on student credit, the free pool uses providers' free tiers (with
limits), and everything else is on free plans. Paid plans you already have slot in on top.
</details>

<details>
<summary><b>Do I get unlimited GPT?</b></summary>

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
assets/    banner and cats
browser/   the shared browser service and its installer
devices/   the device helper, plus pairing and approvals
docs/      setup notes and lessons
memory/    shared-memory rules for agents
ping/      the WhatsApp assistant, its guard, tools, tests and personality
scripts/   aigw, provider ordering, free-pool cleanup, start scripts, the cat drawing script
```

<p align="center">
  <img src="assets/cat-bye.png" alt="Three cats wave goodbye: bread, ping and management" width="80%">
</p>

<p align="center"><sub>Cats drawn in code by <a href="scripts/draw-cats.py">scripts/draw-cats.py</a></sub></p>

<p align="center"><sub>MIT licensed · built for one person, shared for anyone</sub></p>
