// After a self change has run healthy, Ping publishes the changed files to its public GitHub repo
// (ping/<file>). It refuses anything that looks like a secret, a phone number or a server address.
import fs from 'node:fs';
import path from 'node:path';

export const REPO = 'Darshcmd/PingBot';
const PLACEHOLDER = /^(91)?(9876543210|90{4,}\d{1,4}|9{10,})$/;                // obvious fake numbers used in comments and tests
export function secretProblem(text) {
  const t = String(text).replace(/[A-Za-z_-]*abcdefghij[A-Za-z0-9_-]*/g, '');   // obviously fake keys in tests
  if (/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|xox[abp]-[A-Za-z0-9-]{10,})/.test(t)) return 'an API key';
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(t)) return 'a private key';
  if (/cloudapp\.azure\.com|\b(?:\d{1,3}\.){3}\d{1,3}\b(?<!127\.0\.0\.1)/.test(t.replace(/\b(127\.0\.0\.1|0\.0\.0\.0)\b/g, ''))) return 'a server address';
  const nums = (t.match(/\b\d{11,13}\b/g) || []).filter(n => !PLACEHOLDER.test(n) && !/^1[67]\d{11}$/.test(n));   // 13-digit timestamps are fine
  if (nums.length) return 'a phone number';
  return '';
}

/** Push files to GitHub, one commit each through the contents API. Returns {ok, url} or {ok:false, error}. */
export async function publish(dir, files, summary, token, repo = REPO, fetchFn = fetch) {
  if (!token) return { ok: false, error: 'no GitHub token on this machine' };
  const H = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'PingBot' };
  for (const f of files) { const bad = secretProblem(fs.readFileSync(path.join(dir, f), 'utf8')); if (bad) return { ok: false, error: `${f} seems to contain ${bad}, so nothing was published` }; }
  let url = '';
  for (const f of files) {
    const api = `https://api.github.com/repos/${repo}/contents/ping/${encodeURIComponent(f)}`;
    const cur = await fetchFn(api, { headers: H }).then(r => r.ok ? r.json() : null).catch(() => null);
    const body = { message: `Ping self change: ${String(summary).replace(/\u2014/g, ',').slice(0, 120)} (${f})`, content: fs.readFileSync(path.join(dir, f)).toString('base64'), ...(cur?.sha ? { sha: cur.sha } : {}) };
    const r = await fetchFn(api, { method: 'PUT', headers: H, body: JSON.stringify(body) });
    if (!r.ok) return { ok: false, error: `GitHub said ${r.status} for ${f}` };
    url = (await r.json())?.commit?.html_url || url;
  }
  return { ok: true, url };
}
export const ghToken = () => { try { return fs.readFileSync(new URL('../backup/gh_token', import.meta.url), 'utf8').trim(); } catch { return ''; } };
