# Mac setup

1. Toolchain: `brew install node@22` (Homebrew's default `node` and newest python were broken; builds
   use `node@22` and `/usr/bin/python3`).
2. Clone and build from source into `~/ai-gateway/src/`: `yetone/magpie` and `tashfeenahmed/freellmapi`
   (release downloads were blocked on the network, so no prebuilt binaries).
3. Create `~/ai-gateway/secrets.env` with `ENCRYPTION_KEY` (e.g. `openssl rand -hex 32`). Back it up; never commit it.
4. Start FreeLLMAPI with `scripts/run-freellmapi.sh` via a launchd agent (KeepAlive). Open
   http://127.0.0.1:3001 and add your free-tier keys (Google AI Studio, NVIDIA, Zhipu, Groq, Mistral, OpenRouter).
5. Generate the provider order: `python3 ~/ai-gateway/make-order.py && ~/ai-gateway/aigw restart`.
6. Magpie: sign in to subscriptions (`magpie accounts add antigravity`, ChatGPT, Copilot), add
   FreeLLMAPI as a provider, and create the role groups, e.g.
   `magpie group set coder models=a,b,c`.
7. MCP hub: `magpie library mcp add <name> <url|command>` for context7, playwright and
   `@modelcontextprotocol/server-memory`, then `magpie library mcp agents <name> codex,cline`.
8. Point agents at the gateway: `magpie codex` / `magpie cline` to `group/coder`.
9. Check: `aigw status && aigw test`.
