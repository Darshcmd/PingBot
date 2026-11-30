# PingBot — "Ping", a self-hosted AI gateway

Ping routes every coding agent and chat client through one endpoint that fails over between
paid subscriptions and pooled free API tiers. It is built from two existing open-source tools,
built from source and run natively (no Docker):

- **[Magpie](https://github.com/yetone/magpie)** (MIT) on a Mac — role groups with ordered
  failover, subscription sign-ins, shared MCP tools and shared long-term memory.
- **[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi)** (MIT) — pools free API tiers
  (~721M free tokens/month per its dashboard), runs 24/7 on an old 32-bit Android tablet.

## Architecture

```
Codex, Cline (and any OpenAI/Anthropic-compatible client)
        │  model = group/<role>
        ▼
Magpie  127.0.0.1:3425  (Mac)   role groups · subscriptions · MCP hub (context7, playwright, memory)
   ├─ Antigravity (Google): Claude Opus 4.6, Sonnet 4.6, Gemini 4 Hydrogen
   ├─ ChatGPT            ├─ Copilot Free
   ├─ FreeLLMAPI 127.0.0.1:3001 (Mac)
   └─ FreeLLMAPI on tablet ── Tailscale ── <tablet-tailscale-ip>:3001   (24/7, Termux)
          Google AI Studio · NVIDIA · Zhipu/Z.ai · Groq · Mistral · OpenRouter · keyless pools
```

## Roles

| Model            | Job                                  | Order tried (summary)                                              |
|------------------|--------------------------------------|--------------------------------------------------------------------|
| `group/planner`  | plans, architecture, specs           | Opus 4.6 → Gemini 4 Hydrogen → ChatGPT → Copilot → free mid → free top |
| `group/coder`    | writing and fixing code              | Sonnet 4.6 → Gemini Flash → Copilot → free mid → top → small        |
| `group/fast`     | tests, lint, docs, commit messages   | free small → Gemini Flash → Copilot → free mid                     |
| `group/reviewer` | review, second opinions              | Gemini 4 Hydrogen → Opus 4.6 → ChatGPT → Copilot → Fusion          |

"free top/mid/small" are FreeLLMAPI's Opus/Sonnet/Haiku slots = `tier:pro` / `tier:mid` /
`tier:normal`. Codex and Cline point at `group/coder`. Any other client: base URL
`http://127.0.0.1:3425/v1` (OpenAI) or `http://127.0.0.1:3425` (Anthropic), model `group/<role>`.

**Shared tools and memory:** context7, playwright and the official
`@modelcontextprotocol/server-memory` run once in Magpie's MCP hub and are shared by every agent.
Agent rules for memory live in [`memory/INSTRUCTIONS.md`](memory/INSTRUCTIONS.md).

## Setup

- Mac: [docs/mac-setup.md](docs/mac-setup.md)
- Tablet (24/7 free pool): [docs/tablet-setup.md](docs/tablet-setup.md)
- What went wrong and how it was fixed: [docs/lessons.md](docs/lessons.md)

Scripts in [`scripts/`](scripts/) assume they live in `~/ai-gateway/`.

## Daily commands

```bash
aigw status        # both services up? which keys
aigw test          # one request through every role + who served it
aigw restart       # restart FreeLLMAPI
aigw logs          # follow FreeLLMAPI log
aigw backup        # snapshot the FreeLLMAPI DB
TABLET_IP=<tablet-tailscale-ip> aigw sync-tablet   # push keys + provider order to the tablet
TABLET_IP=<tablet-tailscale-ip> aigw tablet        # SSH into Termux
aigw update        # pull + rebuild both from source
magpie accounts    # subscriptions and remaining allowance
```

## Limits

- Copilot Free: ~200 chat requests/day, no premium models.
- Google's free Flash models often return 503 "high demand"; mid tier is tried before top.
- Antigravity's first request after idle can take minutes (cold start).
- Tablet: 2 GB RAM, FreeLLMAPI capped at 512 MB; needs power and internet at all times.

## Credits and licences

- Magpie — https://github.com/yetone/magpie — MIT
- FreeLLMAPI — https://github.com/tashfeenahmed/freellmapi — MIT
- MCP memory server — `@modelcontextprotocol/server-memory`

This repo's own docs and scripts: MIT, see [LICENSE](LICENSE).

## Roadmap

- **Ping assistant** on WhatsApp/Telegram: replies only when the owner types a trigger such as
  `/ping`, uses the gateway roles for models and shares the same long-term memory (its own Magpie
  gateway key, memory via `/mcp/magpie/hub/<name>`).
- Move the Mac side to a 64-bit always-on server (`scripts/server-setup.sh`).

## Ping — the WhatsApp assistant (`ping/`)

Runs on your own WhatsApp number as a linked device (Baileys). Privacy first:
**only messages starting with `/darsh` are ever read** — nothing else is opened, logged or sent to a model.

- Someone's first `/darsh` → you get "Request #id" in your own chat → reply `y<id>` / `n<id>`. Approved people can then use `/darsh` freely.
- Owner commands: `/darsh help | allow <number> | revoke <number> | list | pause | resume`.
- Tools: makes PDFs (pdfkit), text/code files, images (FreeLLMAPI `/v1/images/generations`); reads PDFs (pdf-parse), text files and photos sent with a `/darsh` caption.
- Personality: `ping/personality.md` (Hemingway style: short, plain, concrete; re-read on every message).
- Brain: Magpie `group/coder` at `http://127.0.0.1:3425/v1` (override with `PING_GATEWAY`, `PING_MODEL`).

```bash
cd ping && npm install && node --test test.mjs && node ping.mjs   # scan the QR: WhatsApp → Linked devices
```

WhatsApp can ban numbers for unofficial automation; the approval step keeps Ping quiet, but the risk is not zero.
