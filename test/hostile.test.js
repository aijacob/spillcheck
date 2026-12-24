// Files made to crash, stall or trick the checker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean, scan } from '../src/index.js';
import { docx, pack, pdf, sample } from './helpers.js';

const bin = fileURLToPath(new URL('../bin/spillcheck.js', import.meta.url));
const run = (args, cwd, gh = '') => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: gh } });
const dir = () => mkdtempSync(join(tmpdir(), 'spill-hostile-'));

test('a small Word file with millions of parts is refused, not a crash', async () => {
  const r = scan(await docx('<w:p/>'.repeat(8e6)));
  assert.equal(r.status, 'blocked'); assert.equal(r.reason, 'big');
});
test('many parts that are each fine still count together', async () => {
  const part = `<x>${'<a/>'.repeat(3e6)}</x>`, parts = {};
  for (let i = 0; i < 5; i++) parts[`word/header${i}.xml`] = part;
  const r = scan(await docx('<w:p/>', parts));
  assert.equal(r.reason, 'big');
  assert.notEqual(scan(sample('proposal-harbour-cafe.docx')).status, 'blocked', 'the count starts again for the next file');
});
test('zips inside zips share one limit', async () => {
  const inner = await pack({ 'a.txt': new Uint8Array(3e8) }), outer = {};
  for (let i = 0; i < 14; i++) outer[`${i}.zip`] = inner;
  const t = Date.now(), r = scan(await pack(outer));
  assert.ok(r.status === 'blocked' || r.warnings.length, 'it says that not everything was checked');
  assert.ok(Date.now() - t < 90000);
});
test('a PDF page with too much on it is reported as partly checked, never as clean', async () => {
  for (const page of [`BT /F1 9 Tf 10 10 Td ${'(AAAAAAAAAAAAAAAAAAAA)Tj '.repeat(1e5)}ET`, '1 1 9 9 re f '.repeat(1.6e6)]) {
    const f = pdf(page, { compress: true }), r = scan(f);
    assert.match(r.warnings.join(), /Page 1 has too much on it/);
    await assert.rejects(clean(f), /cleaned safely/);
  }
});
test('file names and hidden text cannot send commands to a terminal or a build log', { skip: process.platform === 'win32' }, async () => {
  const d = dir(), hidden = '<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>secret&#10;::add-mask::x \u009b31m</w:t></w:r></w:p>';
  writeFileSync(join(d, 'a\n::error::x\u001b[2J.docx'), await docx(hidden));
  const o = run(['.'], d, 'true').stdout;
  assert.match(o, /secret/);
  assert.ok(!/^::(add-mask|error::x)/m.test(o), o);
  assert.ok(!/[\u001b\u009b]/.test(o));
});
test('broken and circular shortcuts do not stop a folder', { skip: process.platform === 'win32' }, () => {
  const d = dir();
  mkdirSync(join(d, 'sub'));
  symlinkSync(d, join(d, 'sub', 'loop')); symlinkSync(join(d, 'gone.pdf'), join(d, 'broken.pdf'));
  writeFileSync(join(d, 'quote.xlsx'), sample('quote-harbour-cafe.xlsx'));
  const r = run(['.'], d);
  assert.equal(r.status, 1); assert.match(r.stdout, /1 file checked/);
});
