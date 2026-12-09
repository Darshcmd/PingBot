// Switch off low-value FreeLLMAPI models (safety classifiers, tiny models, role-play
// fine-tunes, tools, duplicate quantised copies). Stored as overrides, so catalog
// syncs keep them off. Re-run after a catalog update: new junk gets the same treatment.
// Undo one: set enabled back on in the dashboard.
import { createRequire } from 'node:module';
const FL = process.env.HOME + '/ai-gateway/src/freellmapi';
const Database = createRequire(FL + '/package.json')('better-sqlite3');
const { upsertModelOverrides } = await import(FL + '/server/dist/services/model-state.js');
const db = new Database(process.env.HOME + '/ai-gateway/data/freeapi.db');
db.pragma('busy_timeout = 5000');

const JUNK = [
  /guard|safety|safeguard|moderation|content-safety|topic-control|prompt-guard|sea-guard/i,   // classifiers, not chat
  /riva-translate|nemotron-parse|ising-calibration|diffusiongemma|phonellm|robotics|-lora$|voxtral|fim/i, // tools
  /\b(70m|111m|0\.6b|0\.8b|1b|1\.7b|3b|4b|e4b)\b/i,                                       // tiny
  /heretic|uncensored|nymphaea|stheno|nova-rp|behemoth|magidonia|cydonia|skyfall|impish|angelic|violet-lotus|safeword|magnum|thea-rp|darksoul|chimerax|luminous|meromero|moonlight|musica/i, // role-play fine-tunes
  /^ministral|allam-2|granite-4\.0-h-micro|mistral-7b|gemma-2b|llama-3\.2-(1|3|11)b|phi-4|llama-3-1-8b|mistral-nemo|qwen3-5-9b|qwen3-14b|qwen3\.5-9b|gemma-3-(4|12)b/i, // weak small models
];
const PLATFORM_OFF = new Set(['aihorde']);          // volunteer queue: slow, mostly role-play models
// Duplicates where a better copy of the same model stays on.
const DUPES = /(-2512|-2507|-2508)$|:fp4$|^(deepseek-v4-flash-0731:fp8|deepseek-v4-flash:fp8|minimax-m3:fp8|qwen3-vl-30b-a3b-instruct(:fp8)?|nvidia-nemotron-3-5-super-vl-120b-a12b:fp4|gemini-flash-lite-latest|gemini-3\.1-flash-lite-preview)$/i;
const KEEP = /hydrogen|mistral-large-4|codestral-latest|qwen3-coder-480b/i;   // never touch

const keyed = new Set(db.prepare('select distinct platform from api_keys where coalesce(enabled,1)=1').all().map(r => r.platform));
const rows = db.prepare('select id, platform, model_id from models where enabled = 1').all();
const off = rows.filter(r => keyed.has(r.platform) && !KEEP.test(r.model_id)
  && (PLATFORM_OFF.has(r.platform) || JUNK.some(re => re.test(r.model_id)) || DUPES.test(r.model_id)));
const dry = process.argv.includes('--dry');
db.transaction(() => {
  for (const r of off) {
    if (dry) continue;
    upsertModelOverrides(db, r.platform, r.model_id, { enabled: false });
    db.prepare('update models set enabled = 0 where id = ?').run(r.id);
    db.prepare('update fallback_config set enabled = 0 where model_db_id = ?').run(r.id);
    db.prepare('update profile_models set enabled = 0 where model_db_id = ?').run(r.id);
  }
})();
for (const r of off) console.log('off', r.platform, r.model_id);
console.log(`${dry ? 'would switch off' : 'switched off'} ${off.length}; still on (keyed): ${rows.filter(r => keyed.has(r.platform)).length - (dry ? 0 : off.length)}`);
