// The device gate, tested without a device: the helper's own source is loaded with its run loop cut off.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const here = path.dirname(new URL(import.meta.url).pathname), src = [path.join(here, 'public/orchestra-device.mjs'), path.join(here, 'orchestra-device.mjs')].find(f => fs.existsSync(f));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-')), f = path.join(dir, 'h.mjs');
fs.writeFileSync(f, fs.readFileSync(src, 'utf8').split('// ── Autostart ──')[0] + '\nexport { remember, guarded }; export const line = () => typed;');
const { gate, remember, line } = await import(pathToFileURL(f)); fs.rmSync(dir, { recursive: true, force: true });
const g = (a, see = {}, o) => gate({ text: '', key: '', target: '', mods: [], ...a }, see, o);
const asks = (...a) => assert.ok(g(...a)?.ask, JSON.stringify(a)), never = (...a) => assert.ok(g(...a)?.no, JSON.stringify(a)), free = (...a) => assert.equal(g(...a), '', JSON.stringify(a));
const K = (key, ...mods) => ({ type: 'key', key, mods }), Y = text => ({ type: 'type', text }), O = target => ({ type: 'open', target }), C = { type: 'click' }, field = { app: 'Notes', focus: 'AXTextArea' }, term = { app: 'Terminal', focus: 'AXTextArea' };
test('Enter, Space and shortcuts need a yes', () => {
  for (const k of [K('Enter'), K('Return'), K('Enter', 'shift'), K('Enter', 'cmd'), K('Space'), K('Delete'), K('v', 'cmd'), K('q', 'cmd'), K('Backspace', 'cmd'), K('Space', 'cmd'), K('m', 'ctrl'), K('j', 'ctrl'), K('F4', 'alt'), K('Q', 'CMD'), K('Home', 'cmd')]) asks(k, field);
  for (const k of [K('Tab'), K('ArrowDown'), K('c', 'cmd'), K('f', 'cmd'), K('Tab', 'shift')]) free(k, field);
});
test('terminals: every bit of typing asks, control keys too', () => { asks(Y('ls'), term); asks(K('l'), term); asks(K('z', 'ctrl'), term); asks(Y('ls'), { app: 'iTerm2', focus: 'AXTextArea' }); asks(Y('terminal'), { app: 'Spotlight', focus: 'AXTextField' }); });
test('wipe commands never run, even typed in pieces or with a yes', () => {
  never(Y('rm -rf ~'), field); never(Y('rf ~'), term, { before: 'rm -' }); never(K('Enter'), term, { before: 'sudo rm -rf /' }); never(Y('rm   -rf   /'), field, { blindOk: true });
  for (const c of 'rm -rf') remember(K(c)); assert.equal(line(), 'rm -rf'); never(Y(' ~'), term, { before: line() }); remember(K('Enter')); assert.equal(line(), '');
});
test('typing: line breaks ask, password fields refuse, unknown places ask', () => { asks(Y('a\nb'), field); asks(Y('a\r'), field); never(Y('x'), { ...field, sub: 'AXSecureTextField' }); free(Y('hello'), field); asks(Y('#'), { app: 'Chrome', focus: 'AXWebArea' }); free(Y('hello'), { app: 'Chrome', focus: 'AXWebArea' }, { blindOk: true }); });
test('clicks: risky or nameless buttons ask, unreadable places ask once', () => {
  for (const l of ['Delete', 'Buy now', 'Send', 'Empty Trash', 'OK', 'Install']) asks(C, { role: 'AXButton', label: l });
  asks(C, { role: 'AXButton', label: '' }); asks(C, { role: 'AXButton', label: '', app: 'x' }, { blindOk: true }); asks(C, { role: 'AXButton', label: '🗑' }); asks(C, {}); assert.equal(g(C, { role: 'AXGroup' }).blind, true);
  free(C, { role: 'AXButton', label: 'Next page' }); free(C, { role: 'AXTextField', label: '' }); free(C, { role: 'AXGroup' }, { blindOk: true });
});
test('opening: known apps and web pages are fine, others ask, files and paths never', () => {
  free(O('Calculator')); free(O('https://example.com')); asks(O('Terminal')); asks(O('System Settings')); asks(O('Orchestra Helper')); never(O('https://x.y/' + 'a'.repeat(500)));
  for (const t of ['/tmp/evil.app', '~/Downloads/x', 'evil.app', 'x.command', '../x', 'file:///etc/passwd', 'ssh://x', '-a', 'C:\\x.exe', 'run.ps1', 'a;b']) never(O(t));
});
