// Web tools: search, read a page, weather. Free, no keys. Never fetches private/local addresses.
import dns from 'node:dns/promises';
import net from 'node:net';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const MAX = 6000;

function privateIp(ip) {
  if (net.isIPv6(ip)) return /^(::1|fc|fd|fe80|::ffff:(10|127|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254)\.)/i.test(ip) || ip === '::';
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
async function safeUrl(u) {
  const url = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('only web links');
  const ips = net.isIP(url.hostname) ? [url.hostname] : (await dns.lookup(url.hostname, { all: true })).map(x => x.address);
  if (!ips.length || ips.some(privateIp)) throw new Error('that address is not allowed');
  return url;
}
async function get(u, ms = 15000) {
  let url = await safeUrl(u);
  for (let i = 0; i < 5; i++) {                       // follow redirects by hand so each hop is checked
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, redirect: 'manual', signal: AbortSignal.timeout(ms) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = await safeUrl(new URL(r.headers.get('location'), url).href); continue; }
    return { r, url };
  }
  throw new Error('too many redirects');
}
const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x?([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, /x/i.test(_) ? 16 : 10))).replace(/&nbsp;/g, ' ');
const meta = (html, k) => decode(html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']*)`, 'i'))?.[1] || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${k}["']`, 'i'))?.[1] || '');
function toText(html) {
  return decode(html.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

export async function webSearch(q) {
  try {
    const { r } = await get('https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q));
    const html = await r.text(); const out = [];
    const re = /<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>[\s\S]*?class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g;
    for (const m of html.matchAll(re)) {
      let link = decode(m[1]); const uddg = link.match(/uddg=([^&]+)/); if (uddg) link = decodeURIComponent(uddg[1]);
      out.push(`${toText(m[2])}\n${link}\n${toText(m[3])}`); if (out.length >= 6) break;
    }
    if (out.length) return out.join('\n\n');
  } catch {}
  const r = await fetch('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=' + encodeURIComponent(q), { headers: { 'User-Agent': 'PingBot/1.0' }, signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  const res = (j.query?.search || []).map(s => `${s.title}\nhttps://en.wikipedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, '_'))}\n${toText(s.snippet)}`);
  return res.length ? 'Web search was busy; Wikipedia results:\n\n' + res.join('\n\n') : 'No results.';
}

export async function readPage(u) {
  const url = await safeUrl(u);
  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) {
    const o = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url.href), { signal: AbortSignal.timeout(10000) }).then(r => r.ok ? r.json() : null).catch(() => null);
    const { r } = await get(url.href); const html = await r.text();
    const desc = (html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/)?.[1] || '').replace(/\\n/g, '\n').replace(/\\"/g, '"');
    const views = html.match(/"viewCount":"(\d+)"/)?.[1];
    return [`YouTube: ${o?.title || meta(html, 'og:title')}`, o?.author_name && `Channel: ${o.author_name}`, views && `Views: ${views}`, desc || meta(html, 'og:description')].filter(Boolean).join('\n').slice(0, MAX);
  }
  const { r, url: final } = await get(url.href);
  const type = r.headers.get('content-type') || '';
  if (/json|text\/plain/.test(type)) return (await r.text()).slice(0, MAX);
  if (!/html/.test(type)) return `That link is a ${type || 'file'}, not a web page.`;
  const html = (await r.text()).slice(0, 2_000_000);
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
  const head = [title || meta(html, 'og:title'), meta(html, 'og:description') || meta(html, 'description'), meta(html, 'og:image') && `Image: ${meta(html, 'og:image')}`].filter(Boolean).join('\n');
  const body = toText(html.match(/<(article|main)[\s\S]*?<\/\1>/i)?.[0] || html);
  return `${final.href}\n${head}\n\n${body}`.slice(0, MAX) + (body.length > MAX ? '\n(cut short)' : '');
}

const WMO = {0:"clear",1:"mostly clear",2:"partly cloudy",3:"cloudy",45:"fog",48:"fog",51:"light drizzle",53:"drizzle",55:"heavy drizzle",61:"light rain",63:"rain",65:"heavy rain",71:"light snow",73:"snow",75:"heavy snow",80:"showers",81:"showers",82:"heavy showers",95:"thunderstorm",96:"thunderstorm, hail",99:"thunderstorm, hail"};
export async function weather(place) {
  const g = await fetch("https://geocoding-api.open-meteo.com/v1/search?count=1&name=" + encodeURIComponent(place), { signal: AbortSignal.timeout(10000) }).then(r => r.json());
  const p = g.results?.[0]; if (!p) return "No place found with that name.";
  const w = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&timezone=auto&forecast_days=3&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_min,temperature_2m_max,weather_code,precipitation_probability_max`, { signal: AbortSignal.timeout(10000) }).then(r => r.json());
  const c = w.current, d = w.daily;
  const days = d.time.map((t, i) => `${t}: ${d.temperature_2m_min[i]}-${d.temperature_2m_max[i]}°C, ${WMO[d.weather_code[i]] || ""}, rain chance ${d.precipitation_probability_max[i]}%`);
  return `${p.name}, ${p.admin1 || ""} ${p.country || ""} (local time ${c.time}): now ${c.temperature_2m}°C (feels ${c.apparent_temperature}°C), ${WMO[c.weather_code] || ""}, humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h\n${days.join("\n")}`;
}

export const WEB_TOOL_SPECS = [
  { type: 'function', function: { name: 'web_search', description: 'Search the web for current information (news, prices, facts, people, places, links). Returns titles, links and snippets. Follow up with read_webpage for detail.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'read_webpage', description: 'Open a link and read its text. Works for articles, YouTube videos (title, channel, description), Pinterest pins and most sites.',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } },
  { type: 'function', function: { name: 'get_weather', description: 'Current weather and 3-day forecast for a place.',
      parameters: { type: 'object', properties: { place: { type: 'string' } }, required: ['place'] } } },
];
export async function runWebTool(name, a) {
  if (name === 'web_search') return { note: await webSearch(String(a.query || '')) };
  if (name === 'read_webpage') return { note: await readPage(String(a.url || '')) };
  if (name === 'get_weather') return { note: await weather(String(a.place || '')) };
  return null;
}
