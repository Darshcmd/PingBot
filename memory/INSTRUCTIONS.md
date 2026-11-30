# Shared memory

You share one long-term memory with the user's other agents (Codex, Cline, and later the
WhatsApp/Telegram assistant). It is the `memory` MCP server: a knowledge graph of entities
(people, projects, tools, preferences) with observations and relations.

- At the start of a task, search memory (`search_nodes`) for the user, the project and the topic.
- When you learn something that will still matter next week — a preference, a decision, a
  project fact, a person, a recurring problem and its fix — save it (`create_entities`,
  `add_observations`, `create_relations`). One fact per observation, written plainly.
- If memory contradicts what the user now says, update it (`delete_observations` then add).
- Never store secrets: no passwords, API keys, tokens, private messages verbatim, or
  card/ID numbers.
- Don't save one-off chatter or things already in the project's files.
