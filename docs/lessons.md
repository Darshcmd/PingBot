# Lessons learned

- **GitHub release downloads were reset by the network** → both tools built from source.
- **Homebrew `node` and latest `python` were broken** → `node@22` and `/usr/bin/python3`; playwright MCP pinned to Node 22 via `PATH`.
- **Copilot Free lacks premium models** (Haiku, Luna etc. need a paid plan) → used only as mid-chain fallback. Student plans can take days to unlock them.
- **Gemini 4 Hydrogen answers on free AI Studio keys** but is missing from FreeLLMAPI's catalog → add it as a user model (catalog sync deletes unknown catalog rows).
- **Azure for Students has no model quota** (GPT and partner models all show 0) → not usable for inference without a quota request.
- **Google's $300 trial does not cover the Gemini API** → linking billing would charge a real card.
- **Google free Flash often answers 503** → FreeLLMAPI mid tier is tried before top.
- **Antigravity cold start is slow** (minutes after idle) → keep fallbacks behind it.
- **Magpie is 64-bit only** → the 32-bit tablet runs FreeLLMAPI alone.
- `better-sqlite3` installed `--no-save`; re-running `magpie autostart on` may drop the restart-on-crash rule.
- Moving hosts: the FreeLLMAPI DB is useless without the same `ENCRYPTION_KEY`.
