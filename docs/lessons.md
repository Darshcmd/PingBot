# Lessons learned

- **GitHub release downloads were reset by the network** → both tools built from source.
- **Homebrew `node` and latest `python` were broken** → `node@22` and `/usr/bin/python3`; playwright MCP pinned to Node 22 via `PATH`.
- **Copilot Free lacks premium models** (Haiku, Luna etc. need a paid plan) → used only as mid-chain fallback.
- **Google free Flash often answers 503** → FreeLLMAPI mid tier is tried before top.
- **Antigravity cold start is slow** (minutes after idle) → keep fallbacks behind it.
- **Magpie is 64-bit only** → the 32-bit tablet runs FreeLLMAPI alone.
- `better-sqlite3` installed `--no-save`; re-running `magpie autostart on` may drop the restart-on-crash rule.
- Moving hosts: the FreeLLMAPI DB is useless without the same `ENCRYPTION_KEY`.
