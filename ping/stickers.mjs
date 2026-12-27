// Sticker studio: cut-outs, white outline, captions, animated stickers from videos and GIFs,
// 7TV emotes, and the WhatsApp pack label (PingBot). Works on sharp alone; ffmpeg only for video.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

export const MAX_STATIC = 100 * 1024, MAX_ANIMATED = 500 * 1024;   // WhatsApp's sticker limits
async function loadSharp() {
  try { return (await import('sharp')).default; } catch {}
  return (await import(new URL('../src/freellmapi/node_modules/sharp/lib/index.js', import.meta.url))).default;
}

/** Remove a plain background: flood-fill from the edges, everything close to the corner colours becomes transparent. */
export function cutoutRaw(px, w, h, tol = 38) {
  const at = (x, y) => (y * w + x) * 4;
  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => px.slice(at(x, y), at(x, y) + 3));
  const near = i => corners.some(c => Math.abs(px[i] - c[0]) + Math.abs(px[i + 1] - c[1]) + Math.abs(px[i + 2] - c[2]) <= tol * 3);
  const seen = new Uint8Array(w * h), stack = [];
  for (let x = 0; x < w; x++) stack.push(x, 0, x, h - 1);
  for (let y = 0; y < h; y++) stack.push(0, y, w - 1, y);
  let cleared = 0;
  while (stack.length) {
    const y = stack.pop(), x = stack.pop(), k = y * w + x;
    if (x < 0 || y < 0 || x >= w || y >= h || seen[k]) continue;
    seen[k] = 1; const i = k * 4;
    if (px[i + 3] === 0 || near(i)) { px[i + 3] = 0; cleared++; stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1); }
  }
  return cleared / (w * h);
}

/** WhatsApp reads the pack name and author from an EXIF chunk inside the WebP. */
export function stickerExif(pack = 'PingBot', publisher = 'Ping', emojis = ['🙂']) {
  const json = Buffer.from(JSON.stringify({ 'sticker-pack-id': 'pingbot-' + crypto.randomBytes(4).toString('hex'), 'sticker-pack-name': pack, 'sticker-pack-publisher': publisher, emojis }), 'utf8');
  const head = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0, 0, 0, 0, 0x16, 0x00, 0x00, 0x00]);
  head.writeUInt32LE(json.length, 14);
  return Buffer.concat([head, json]);
}
const chunk = (tag, data) => { const pad = data.length % 2 ? Buffer.from([0]) : Buffer.alloc(0), h = Buffer.alloc(8); h.write(tag, 0, 'ascii'); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, pad]); };
/** Add (or replace) the EXIF chunk, turning a simple WebP into the extended format when needed. */
export function withExif(webp, exif) {
  if (webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') return webp;
  const chunks = []; let o = 12;
  while (o + 8 <= webp.length) { const tag = webp.toString('ascii', o, o + 4), n = webp.readUInt32LE(o + 4); chunks.push([tag, webp.subarray(o + 8, o + 8 + n)]); o += 8 + n + (n % 2); }
  let vp8x = chunks.find(c => c[0] === 'VP8X');
  if (!vp8x) {
    const img = chunks.find(c => c[0] === 'VP8 ' || c[0] === 'VP8L'); if (!img) return webp;
    let w, h; const d = img[1];
    if (img[0] === 'VP8L') { const b = d.readUInt32LE(1); w = (b & 0x3fff) + 1; h = ((b >> 14) & 0x3fff) + 1; } else { w = (d.readUInt16LE(6) & 0x3fff); h = (d.readUInt16LE(8) & 0x3fff); }
    const x = Buffer.alloc(10); x.writeUIntLE(w - 1, 4, 3); x.writeUIntLE(h - 1, 7, 3);
    if (img[0] === 'VP8L') x[0] |= 0x10;               // alpha lives inside VP8L
    vp8x = ['VP8X', x]; chunks.unshift(vp8x);
  }
  vp8x[1] = Buffer.from(vp8x[1]); vp8x[1][0] |= 0x08;    // EXIF present
  const body = Buffer.concat([Buffer.from('WEBP'), ...chunks.filter(c => c[0] !== 'EXIF').map(c => chunk(c[0], c[1])), chunk('EXIF', exif)]);
  const riff = Buffer.alloc(8); riff.write('RIFF', 0, 'ascii'); riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').slice(0, 60);
const captionSvg = (text, w = 512, h = 512) => { const z = text.length > 18 ? 46 : 62; return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><text x="50%" y="${h - 26}" text-anchor="middle" font-family="Impact, Arial Black, sans-serif" font-weight="900" font-size="${z}" fill="#fff" stroke="#000" stroke-width="${z / 7}" paint-order="stroke">${esc(text).toUpperCase()}</text></svg>`); };

/** Static sticker: optional cut-out, white outline, caption. Returns a labelled 512x512 WebP under 100 KB. */
export async function staticSticker(buf, { cutout = true, outline = true, caption = '', pack, emojis } = {}) {
  const sharp = await loadSharp();
  let img = sharp(buf).rotate().resize(440, 440, { fit: 'inside' }).ensureAlpha();
  if (cutout) {
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    const frac = cutoutRaw(data, info.width, info.height);
    img = sharp(data, { raw: info });
    if (frac < 0.03 || frac > 0.92) img = sharp(buf).rotate().resize(440, 440, { fit: 'inside' }).ensureAlpha();   // not a plain background: keep it whole
  }
  const fg = await img.png().toBuffer(), meta = await sharp(fg).metadata();
  const left = Math.round((512 - meta.width) / 2), top = Math.round((512 - meta.height) / 2) - (caption ? 24 : 0);
  const layers = [];
  if (outline) {                                          // white sticker border: grow the shape's alpha on a full canvas, fill it white
    const placed = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: fg, left, top }]).png().toBuffer();
    const blurred = await sharp(placed).extractChannel('alpha').blur(7).raw().toBuffer();   // separate step: sharp would threshold before blurring
    const a = blurred.map(v => v > 6 ? 255 : v * 40);
    const white = Buffer.alloc(512 * 512 * 4, 255); for (let i = 0; i < 512 * 512; i++) white[i * 4 + 3] = a[i];
    layers.push({ input: white, raw: { width: 512, height: 512, channels: 4 }, left: 0, top: 0 });
  }
  layers.push({ input: fg, left, top });
  if (caption) layers.push({ input: captionSvg(caption), left: 0, top: 0 });
  let out;
  for (const q of [85, 70, 55, 40, 25]) { out = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).webp({ quality: q }).toBuffer(); if (out.length < MAX_STATIC) break; }
  return withExif(out, stickerExif(pack, undefined, emojis));
}

/** Animated sticker from an animated WebP/GIF (sharp) or a video (ffmpeg). 512x512, at most 6 s, under 500 KB. */
export async function animatedSticker(buf, { video = false, ffmpeg = null, caption = '', pack, emojis } = {}) {
  const sharp = await loadSharp();
  let src = buf;
  if (video) {
    if (!ffmpeg) throw new Error('animated stickers from videos need ffmpeg');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-'));
    try {
      fs.writeFileSync(path.join(dir, 'in'), buf);
      // via GIF: every ffmpeg build has it, and sharp turns it into an animated WebP below
      await run(ffmpeg, ['-loglevel', 'error', '-t', '6', '-i', path.join(dir, 'in'), '-vf', 'fps=12,scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer', '-loop', '0', '-an', path.join(dir, 'o.gif')], { timeout: 90000 });
      src = fs.readFileSync(path.join(dir, 'o.gif'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const meta = await sharp(src, { animated: true }).metadata(), pages = meta.pages || 1;
  let out;
  for (const [q, size] of [[60, 512], [45, 512], [35, 400], [25, 320]]) {
    let im = sharp(src, { animated: true, pages: Math.min(pages, 90) }).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
    if (size < 512) im = sharp(await im.webp({ quality: q, loop: 0 }).toBuffer(), { animated: true }).extend({ top: (512 - size) / 2, bottom: (512 - size) / 2, left: (512 - size) / 2, right: (512 - size) / 2, background: { r: 0, g: 0, b: 0, alpha: 0 } });
    if (caption) { const n = pages > 1 ? Math.min(pages, 90) : 1, cap = captionSvg(caption, 512, 512); im = im.composite(Array.from({ length: n }, (_, i) => ({ input: cap, top: i * 512, left: 0 }))); }
    out = await im.webp({ quality: q, loop: 0, effort: 4 }).toBuffer();
    if (out.length < MAX_ANIMATED) break;
  }
  return withExif(out, stickerExif(pack, undefined, emojis));
}

/** Search 7TV's public emote library. Returns [{id, name, animated}] */
export async function search7tv(query, limit = 5) {
  const r = await fetch('https://7tv.io/v3/gql', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ query: 'query($q:String!,$l:Int){emotes(query:$q,limit:$l){items{id name animated}}}', variables: { q: String(query).slice(0, 60), l: limit } }) });
  const j = await r.json(); return j?.data?.emotes?.items || [];
}
export async function fetch7tv(id, animated) {
  for (const f of animated ? ['3x.webp', '2x.webp', '4x.webp'] : ['4x.webp', '3x.webp']) {
    const r = await fetch(`https://cdn.7tv.app/emote/${encodeURIComponent(id)}/${f}`, { signal: AbortSignal.timeout(15000) });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
  }
  throw new Error('emote image not found');
}
