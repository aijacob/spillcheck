import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/spillcheck.js', import.meta.url)), src = (n) => fileURLToPath(new URL(`../samples/${n}`, import.meta.url));
const run = (args, cwd, env = {}) => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '', ...env } });
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'spill-')); copyFileSync(src('quote-harbour-cafe.xlsx'), join(d, 'quote.xlsx')); writeFileSync(join(d, 'notes.txt'), 'x'); return d; };

test('exit codes: 1 when hidden, 0 after cleaning, 2 when unreadable', () => {
  const d = dir();
  assert.equal(run(['quote.xlsx'], d).status, 1);
  const r = run(['.', '--clean', '--out', 'ready'], d);
  assert.match(r.stdout, /checked again, nothing left/);
  assert.equal(run([join('ready', 'quote-clean.xlsx')], d).status, 0);
  assert.equal(run(['notes.txt'], d).status, 2);
  assert.equal(run(['quote.xlsx', '--fail-on', 'never'], d).status, 0);
});
test('clean copies never overwrite a file', () => {
  const d = dir();
  run(['quote.xlsx', '--clean'], d); const first = readFileSync(join(d, 'quote-clean.xlsx'));
  run(['quote.xlsx', '--clean'], d);
  assert.ok(existsSync(join(d, 'quote-clean-2.xlsx')));
  assert.deepEqual(readFileSync(join(d, 'quote-clean.xlsx')), first);
});
test('--hush keeps recovered text out of logs, in every format', () => {
  const d = dir();
  for (const args of [['quote.xlsx', '--hush'], ['quote.xlsx', '--hush', '--json']]) { const o = run(args, d, { GITHUB_ACTIONS: 'true' }).stdout; assert.ok(!/78k|Lowest price|Lindqvist/.test(o), o); }
});
test('--json is valid and complete', () => {
  const [r] = JSON.parse(run(['quote.xlsx', '--json'], dir()).stdout);
  assert.equal(r.status, 'spilling');
  assert.ok(r.findings.every((f) => f.id && f.level && f.fix && f.evidence.length));
});
test('mistakes get a useful message', () => {
  const d = dir();
  assert.match(run(['nope.pdf'], d).stderr, /No such file/);
  assert.match(run(['quote.xlsx', '--keep', 'coments'], d).stderr, /no finding called "coments"/);
  assert.match(run(['--wat'], d).stderr, /Unknown option/);
});
test('the web page is locked down and current', () => {
  const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src 'none'/);
  assert.ok(!/<script[^>]+src=|<link[^>]+stylesheet/.test(html), 'nothing is loaded from elsewhere');
});
