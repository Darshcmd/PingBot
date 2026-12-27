// Connectors: the owner's outside services as Ping tools. Owner only.
// Research (OpenAlex, arXiv) needs no key. The others switch on once their token file exists in ai-gateway/backup/
// (notion_token, airtable_token, gh_token). Tokens are read here and never sent anywhere but their own service.
import fs from 'node:fs';

const tokenFile = n => new URL(`../backup/${n}`, import.meta.url);
const token = n => { try { return fs.readFileSync(tokenFile(n), 'utf8').trim(); } catch { return ''; } };
const has = n => !!token(n);
const cut = (s, n = 6000) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + ' …' : s; };

async function get(url, headers = {}, ms = 20000) {
  const r = await fetch(url, { headers: { 'User-Agent': 'orchestra-assistant', ...headers }, signal: AbortSignal.timeout(ms) });
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
  return text;
}
async function send(method, url, body, headers) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}
const fn = (name, description, properties, required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const S = d => ({ type: 'string', description: d });

// ── Research ──
async function searchPapers({ query, limit = 6 }) {
  const n = Math.min(10, Number(limit) || 6);
  const j = JSON.parse(await get(`https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${n}&select=title,publication_year,authorships,doi,cited_by_count,primary_location,open_access`));
  const rows = (j.results || []).map(w => `- ${w.title} (${w.publication_year || '?'}), ${(w.authorships || []).slice(0, 3).map(a => a.author?.display_name).join(', ')}${w.authorships?.length > 3 ? ' et al.' : ''}. cited ${w.cited_by_count}. ${w.doi || w.primary_location?.landing_page_url || ''}${w.open_access?.oa_url ? ` free pdf: ${w.open_access.oa_url}` : ''}`);
  return rows.length ? rows.join('\n') : 'No papers found.';
}
async function searchArxiv({ query, limit = 6 }) {
  const x = await get(`https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${Math.min(10, Number(limit) || 6)}&sortBy=relevance`);
  const rows = [...x.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const t = s => (e.match(new RegExp(`<${s}[^>]*>([\\s\\S]*?)</${s}>`)) || [])[1]?.replace(/\s+/g, ' ').trim() || '';
    return `- ${t('title')} (${t('published').slice(0, 10)}) ${t('id')}\n  ${t('summary').slice(0, 300)}`;
  });
  return rows.length ? rows.join('\n') : 'No arXiv papers found.';
}

// ── Notion ──
const NH = () => ({ Authorization: `Bearer ${token('notion_token')}`, 'Notion-Version': '2022-06-28' });
const plain = rt => (rt || []).map(t => t.plain_text).join('');
async function notionSearch({ query }) {
  const j = await send('POST', 'https://api.notion.com/v1/search', { query: String(query || ''), page_size: 10 }, NH());
  return (j.results || []).map(p => `- ${p.object} ${p.id}: ${p.object === 'database' ? plain(p.title) : plain(Object.values(p.properties || {}).find(v => v.type === 'title')?.title)} ${p.url}`).join('\n') || 'Nothing found (share pages with the integration in Notion first).';
}
async function notionRead({ page_id }) {
  const id = String(page_id).replace(/^.*?([0-9a-f]{32}|[0-9a-f-]{36}).*$/i, '$1');
  const j = JSON.parse(await get(`https://api.notion.com/v1/blocks/${id}/children?page_size=100`, NH()));
  return cut((j.results || []).map(b => { const v = b[b.type] || {}; return (b.type.startsWith('heading') ? '## ' : b.type.includes('list') ? '- ' : '') + plain(v.rich_text); }).filter(Boolean).join('\n')) || '(empty page)';
}
async function notionCreate({ parent_page_id, title, text }) {
  const id = String(parent_page_id).replace(/^.*?([0-9a-f]{32}|[0-9a-f-]{36}).*$/i, '$1');
  const blocks = String(text || '').split(/\n{2,}/).slice(0, 90).map(p => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: p.slice(0, 1900) } }] } }));
  const j = await send('POST', 'https://api.notion.com/v1/pages', { parent: { page_id: id }, properties: { title: { title: [{ text: { content: String(title).slice(0, 200) } }] } }, children: blocks }, NH());
  return `Created: ${j.url}`;
}

// ── Airtable ──
const AH = () => ({ Authorization: `Bearer ${token('airtable_token')}` });
async function airtableBases() {
  const j = JSON.parse(await get('https://api.airtable.com/v0/meta/bases', AH()));
  const out = [];
  for (const b of (j.bases || []).slice(0, 10)) {
    const t = JSON.parse(await get(`https://api.airtable.com/v0/meta/bases/${b.id}/tables`, AH()).catch(() => '{}'));
    out.push(`- ${b.name} (${b.id}): ${(t.tables || []).map(x => `${x.name} [${x.fields.slice(0, 8).map(f => f.name).join(', ')}]`).join('; ')}`);
  }
  return out.join('\n') || 'No bases.';
}
async function airtableRecords({ base_id, table, search }) {
  const j = JSON.parse(await get(`https://api.airtable.com/v0/${base_id}/${encodeURIComponent(table)}?maxRecords=50`, AH()));
  let rows = j.records || [];
  if (search) { const s = String(search).toLowerCase(); rows = rows.filter(r => JSON.stringify(r.fields).toLowerCase().includes(s)); }
  return cut(rows.slice(0, 30).map(r => `- ${r.id}: ${JSON.stringify(r.fields)}`).join('\n')) || 'No records.';
}
async function airtableAdd({ base_id, table, fields_json }) {
  const fields = typeof fields_json === 'string' ? JSON.parse(fields_json) : fields_json;
  const j = await send('POST', `https://api.airtable.com/v0/${base_id}/${encodeURIComponent(table)}`, { fields }, AH());
  return `Added record ${j.id}.`;
}

// ── GitHub (read) ──
async function githubRead({ path: p }) {
  const t = token('gh_token');
  return cut(await get(`https://api.github.com/${String(p).replace(/^\/+/, '')}`, { Accept: 'application/vnd.github+json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }));
}

const ALL = [
  { need: '', run: searchPapers, spec: fn('search_papers', 'Search scholarly papers (OpenAlex): titles, authors, year, citations, DOI, free PDF link.', { query: S('topic or title'), limit: { type: 'number' } }, ['query']) },
  { need: '', run: searchArxiv, spec: fn('search_arxiv', 'Search arXiv preprints with abstracts.', { query: S('topic'), limit: { type: 'number' } }, ['query']) },
  { need: '', run: githubRead, spec: fn('github_read', 'Read from the GitHub API (GET only), e.g. "repos/OWNER/REPO/issues", "repos/OWNER/REPO/readme", "search/repositories?q=...".', { path: S('API path after api.github.com/') }, ['path']) },
  { need: 'notion_token', run: notionSearch, spec: fn('notion_search', "Search the owner's Notion pages and databases.", { query: S('words') }, ['query']) },
  { need: 'notion_token', run: notionRead, spec: fn('notion_read', 'Read the text of a Notion page.', { page_id: S('page id or url') }, ['page_id']) },
  { need: 'notion_token', run: notionCreate, spec: fn('notion_create_page', 'Create a Notion page under a parent page, only when the owner asks for it.', { parent_page_id: S('parent page id or url'), title: S('title'), text: S('page text, paragraphs split by blank lines') }, ['parent_page_id', 'title']) },
  { need: 'airtable_token', run: airtableBases, spec: fn('airtable_bases', "List the owner's Airtable bases with their tables and fields.", {}) },
  { need: 'airtable_token', run: airtableRecords, spec: fn('airtable_records', 'Read records from an Airtable table, optionally only ones containing some text.', { base_id: S('app...'), table: S('table name'), search: S('optional text') }, ['base_id', 'table']) },
  { need: 'airtable_token', run: airtableAdd, spec: fn('airtable_add', 'Add one record to an Airtable table, only when the owner asks for it.', { base_id: S('app...'), table: S('table name'), fields_json: S('JSON object of field name to value') }, ['base_id', 'table', 'fields_json']) },
];

/** Tool specs for the connectors that are switched on right now. */
export const connectorSpecs = () => ALL.filter(c => !c.need || has(c.need)).map(c => c.spec);
export const isConnector = name => ALL.some(c => c.spec.function.name === name);
export async function runConnector(name, args) {
  const c = ALL.find(x => x.spec.function.name === name);
  if (!c) return { note: 'Unknown connector.' };
  if (c.need && !has(c.need)) return { note: `Not connected: put a token in ai-gateway/backup/${c.need} first.` };
  try { return { note: cut(await c.run(args || {}), 9000) }; } catch (e) { return { note: `Failed: ${String(e.message).slice(0, 300)}` }; }
}
