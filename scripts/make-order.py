#!/usr/bin/env python3
"""Regenerate FreeLLMAPI's routing order (~/ai-gateway/freellmapi-config.json).
Order: your keyed first-party providers first, strongest model first; then
keyless first-party pools; then everything else. Re-run after adding keys:
  python3 ~/ai-gateway/make-order.py && ~/ai-gateway/aigw restart
"""
import json, os, sqlite3
GW = os.path.expanduser("~/ai-gateway")
# Lower = tried earlier when models are equally strong.
TRUST = {"google": 0, "nvidia": 1, "zhipu": 2, "zai": 2, "groq": 3, "mistral": 4,
         "cerebras": 5, "cloudflare": 6, "cohere": 7, "openrouter": 8,
         "kilo": 20, "ovh": 21}
db = sqlite3.connect(f"file:{GW}/data/freeapi.db?mode=ro", uri=True)
keyed = {r[0] for r in db.execute("select distinct platform from api_keys where enabled=1")}
rows = db.execute("select platform, model_id, coalesce(intelligence_rank,999), "
                  "coalesce(speed_rank,999), coalesce(supports_tools,0) from models").fetchall()
def band(p):
    if p in TRUST and TRUST[p] < 20 and p in keyed: return 0   # your keys, first-party
    if p in TRUST: return 1                                       # keyless first-party
    return 2                                                      # resellers / others
rows.sort(key=lambda r: (band(r[0]), -r[4], r[2] + 2 * r[3], TRUST.get(r[0], 99)))  # quality + speed
fallback = [{"platform": p, "modelId": m, "priority": i + 1} for i, (p, m, *_) in enumerate(rows)]
cfg = {"routing": {"strategy": "priority", "keySelectionStrategy": "round-robin"},
       "fallback": fallback}
out = f"{GW}/freellmapi-config.json"
json.dump(cfg, open(out, "w"), indent=1)
os.chmod(out, 0o600)
print(f"{len(fallback)} models ordered; keyed providers: {', '.join(sorted(keyed))}")
for p, m, ir, *_ in rows[:12]:
    print(f"  {p:<11} {m:<40} intelligence #{ir}")
