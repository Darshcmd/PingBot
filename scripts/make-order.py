#!/usr/bin/env python3
"""Regenerate FreeLLMAPI's routing order (~/ai-gateway/freellmapi-config.json).
Order: your keyed first-party providers first, strongest model first; then
keyless first-party pools; then other providers you hold a key for (resellers,
custom endpoints); then everything else. Re-run after adding keys:
  python3 ~/ai-gateway/make-order.py && ~/ai-gateway/aigw restart
Keys live only in the dashboard DB (encrypted), never in this config.
"""
import json, os, sqlite3
GW = os.path.expanduser("~/ai-gateway")
# Lower = tried earlier when models are equally strong. < 20: first-party APIs.
TRUST = {"google": 0, "nvidia": 1, "zhipu": 2, "zai": 2, "groq": 3, "ollama": 3,
         "mistral": 4, "cerebras": 5, "cloudflare": 6, "cohere": 7, "openrouter": 8,
         "kilo": 20, "ovh": 21}
# No-key providers: added once if they have no key row yet; switching one off in
# the dashboard keeps it off.
KEYLESS = ["kilo", "ovh", "aihorde"]
db = sqlite3.connect(f"file:{GW}/data/freeapi.db?mode=ro", uri=True)
have_row = {r[0] for r in db.execute("select distinct platform from api_keys")}
keyed = {r[0] for r in db.execute("select distinct platform from api_keys where enabled=1")}
rows = db.execute("select platform, model_id, coalesce(intelligence_rank,999), "
                  "coalesce(speed_rank,999), coalesce(supports_tools,0), "
                  "coalesce(endpoint_scope,'') from models").fetchall()
def band(p):
    if p in TRUST and TRUST[p] < 20 and p in keyed: return 0   # your keys, first-party
    if p in TRUST: return 1                                       # keyless first-party
    if p in keyed: return 2                                       # your keys, resellers / custom
    return 3                                                      # not configured
rows.sort(key=lambda r: (band(r[0]), -r[4], r[2] + 2 * r[3], TRUST.get(r[0], 99)))  # quality + speed
fallback = []
for i, (p, m, _ir, _sr, _t, scope) in enumerate(rows):
    e = {"platform": p, "modelId": m, "priority": i + 1}
    if p == "custom" and scope: e["endpoint"] = scope   # same model id on two endpoints
    fallback.append(e)
new_keyless = [p for p in KEYLESS if p not in have_row]
cfg = {**({"keys": [{"platform": p, "label": "no key"} for p in new_keyless]} if new_keyless else {}),
       "routing": {"strategy": "priority", "keySelectionStrategy": "round-robin"},
       "fallback": fallback}
out = f"{GW}/freellmapi-config.json"
json.dump(cfg, open(out, "w"), indent=1)
os.chmod(out, 0o600)
print(f"{len(fallback)} models ordered; keyed providers: {', '.join(sorted(keyed))}")
for p, m, ir, *_ in rows[:12]:
    print(f"  {p:<11} {m:<40} intelligence #{ir}")
