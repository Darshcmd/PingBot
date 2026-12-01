// Tools the assistant can call. Each returns { note, file? } where file = { buffer, fileName, mimetype, kind }.
import PDFDocument from 'pdfkit';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import os from 'node:os';

const FREELLMAPI = process.env.PING_FREELLMAPI || 'http://127.0.0.1:3001/v1';
const DB = process.env.PING_FREELLMAPI_DB || path.join(os.homedir(), 'ai-gateway/data/freeapi.db');

export function freellmapiKey() {
  const db = new DatabaseSync(DB, { readOnly: true });
  try { return db.prepare("select value from settings where key='unified_api_key'").get()?.value; } finally { db.close(); }
}
const safeName = (n, ext) => (String(n || 'file').replace(/[^\w.\- ]+/g, '').trim().slice(0, 60) || 'file').replace(new RegExp(`\\.${ext}$`, 'i'), '') + '.' + ext;

export const TOOL_SPECS = [
  { type: 'function', function: {
      name: 'create_pdf', description: 'Create a PDF document and send it to the user.',
      parameters: { type: 'object', properties: {
        filename: { type: 'string', description: 'File name without extension' },
        title: { type: 'string', description: 'Optional heading at the top' },
        text: { type: 'string', description: 'Body text. Blank lines separate paragraphs.' } }, required: ['text'] } } },
  { type: 'function', function: {
      name: 'create_file', description: 'Create a text-based file (txt, md, csv, html, json, py, js…) and send it.',
      parameters: { type: 'object', properties: {
        filename: { type: 'string', description: 'File name WITH extension, e.g. notes.md' },
        content: { type: 'string' } }, required: ['filename', 'content'] } } },
  { type: 'function', function: {
      name: 'generate_image', description: 'Generate an image from a description and send it.',
      parameters: { type: 'object', properties: { prompt: { type: 'string', description: 'Detailed visual description' } }, required: ['prompt'] } } },
];

export function makePdf({ filename, title, text }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 56, size: 'A4' }); const chunks = [];
    doc.on('data', c => chunks.push(c)); doc.on('error', reject);
    doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), fileName: safeName(filename || title || 'document', 'pdf'), mimetype: 'application/pdf', kind: 'document' }));
    if (title) doc.font('Helvetica-Bold').fontSize(20).text(title).moveDown();
    doc.font('Helvetica').fontSize(12);
    for (const para of String(text).split(/\n\s*\n/)) doc.text(para.trim(), { align: 'left' }).moveDown(0.6);
    doc.end();
  });
}

const MIME = { txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', py: 'text/x-python', js: 'text/javascript' };
export function makeFile({ filename, content }) {
  const ext = (String(filename).match(/\.([a-z0-9]+)$/i)?.[1] || 'txt').toLowerCase();
  return { buffer: Buffer.from(String(content), 'utf8'), fileName: safeName(filename, ext), mimetype: MIME[ext] || 'text/plain', kind: 'document' };
}

export async function makeImage({ prompt }) {
  const r = await fetch(`${FREELLMAPI}/images/generations`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freellmapiKey()}` },
    body: JSON.stringify({ model: 'auto', prompt, n: 1 }), signal: AbortSignal.timeout(180_000) });
  const j = await r.json().catch(() => ({}));
  const d = j?.data?.[0];
  let buffer = d?.b64_json ? Buffer.from(d.b64_json, 'base64') : null;
  if (!buffer && d?.url) buffer = Buffer.from(await (await fetch(d.url)).arrayBuffer());
  if (!buffer) throw new Error(j?.error?.message || 'no image returned');
  return { buffer, fileName: 'image.jpg', mimetype: 'image/jpeg', kind: 'image' };
}

export async function runTool(name, args) {
  if (name === 'create_pdf') return { file: await makePdf(args), note: 'PDF created and sent.' };
  if (name === 'create_file') return { file: makeFile(args), note: 'File created and sent.' };
  if (name === 'generate_image') return { file: await makeImage(args), note: 'Image generated and sent.' };
  return { note: `Unknown tool ${name}` };
}
