import test from 'node:test';
import assert from 'node:assert/strict';
import { scan, clean } from '../src/index.js';
import { concat, crc32, fromLatin1 as B, view } from '../src/bytes.js';
import { deflateSync, inflateSync } from 'node:zlib';
import { inflateRaw } from '../src/inflate.js';
import { pack, sample, ids, texts, everything } from './helpers.js';

const u32 = (n) => { const b = new Uint8Array(4); view(b).setUint32(0, n); return b; };
const chunk = (t, d) => { const body = concat([B(t), d]); return concat([u32(d.length), body, u32(crc32(body))]); };
const png = (...extra) => concat([B('\x89PNG\r\n\x1a\n'), chunk('IHDR', concat([u32(1), u32(1), Uint8Array.of(8, 0, 0, 0, 0)])), ...extra, chunk('IDAT', new Uint8Array(deflateSync(Buffer.from([0, 7])))), chunk('IEND', new Uint8Array())]);
const mbox = (t, ...d) => { const body = concat(d); return concat([u32(body.length + 8), B(t), body]); };

test('PNG: prompts and authors go, pixels stay', async () => {
  const b = png(chunk('tEXt', B('parameters\0a castle at dawn, seed 42')), chunk('tEXt', B('Author\0Jo Park')));
  assert.deepEqual(ids(scan(b)), ['ai-prompt', 'author']);
  assert.deepEqual((await clean(b)).bytes, png());
});
test('PNG: the end of an old screenshot after a crop', async () => {
  const b = concat([png(), new Uint8Array(300).fill(9), chunk('IDAT', new Uint8Array(200).fill(3)), chunk('IEND', new Uint8Array())]);
  assert.match(texts(scan(b), 'trailing-data')[0], /before it was cropped/);
  assert.deepEqual((await clean(b)).bytes, png());
});
test('JPEG: a motion photo loses its video', async () => {
  const b = concat([sample('balcony-view.jpg'), mbox('ftyp', B('mp42')), new Uint8Array(200000).fill(5)]);
  assert.ok(ids(scan(b)).includes('motion-video'));
  const c = await clean(b);
  assert.ok(c.bytes.length < 40000 && c.after.status === 'clean');
});
test('JPEG: the picture still turns the right way up', async () => {
  const s = sample('balcony-view.jpg'), exif = B('Exif\0\0MM\0*\0\0\0\x08\0\x02\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\x01\x3b\0\x02\0\0\0\x04Jo P\0\0\0\0');
  const b = concat([s.subarray(0, 2), Uint8Array.of(0xff, 0xe1, 0, exif.length + 2), exif, (await clean(s)).bytes.subarray(2)]);
  const c = await clean(b), all = Buffer.from(c.bytes);
  assert.ok(all.includes(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])), 'orientation 6 kept');
  assert.ok(!all.includes('Jo P'));
});
test('MP4: location is blanked without moving a single byte', async () => {
  const xyz = concat([u32(8 + 4 + 18), B('\xa9xyz'), Uint8Array.of(0, 18, 0x15, 0xc7), B('+25.1972+055.2744/ ')]).subarray(0, 30), mdat = mbox('mdat', new Uint8Array(500).fill(8));
  const b = concat([mbox('ftyp', B('mp42')), mbox('moov', mbox('udta', xyz)), mdat]);
  assert.deepEqual(scan(b).findings[0].evidence[0].geo, { lat: 25.1972, lon: 55.2744 });
  const c = await clean(b);
  assert.equal(c.bytes.length, b.length);
  assert.ok(!everything(c.bytes).includes('25.1972'));
  assert.deepEqual(c.bytes.slice(-500), b.slice(-500));
});
test('Content Credentials are reported and left alone', async () => {
  const s = sample('balcony-view.jpg'), jumb = B('JP\0\x01\0\0\0\x01jumbjumdc2pa manifest'), b = concat([s.subarray(0, 2), Uint8Array.of(0xff, 0xeb, 0, jumb.length + 2), jumb, s.subarray(2)]);
  const c = await clean(b);
  assert.deepEqual(c.left, ['credentials']);
});
test('zip: keys, history and leaky files inside', async () => {
  const b = await pack({ 'site/.env': 'KEY=abc', 'site/.git/config': 'x', 'site/.git/HEAD': 'x', 'site/.DS_Store': 'x', 'site/.env.example': 'KEY=', 'docs/letter.pdf': sample('offer-letter-redacted.pdf'), 'readme.txt': 'hi' });
  const r = scan(b);
  assert.deepEqual(ids(r), ['covered-text', 'secret-files', 'author', 'junk']);
  assert.match(r.findings[0].evidence[0].where, /^docs\/letter\.pdf, Page 1$/);
  const c = await clean(b);
  assert.equal(c.after.status, 'clean');
  assert.ok(everything(c.bytes).includes('.env.example') && !everything(c.bytes).includes('KEY=abc'));
});
test('what cannot be read is never called clean', async () => {
  const why = (b) => { const r = scan(b); assert.equal(r.status, 'blocked'); return r.reason; };
  assert.equal(why(B('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1' + '\0'.repeat(600))), 'old');
  assert.equal(why(B('just some words')), 'unknown');
  assert.equal(why(new Uint8Array()), 'unknown');
  assert.equal(why(B('PK\x03\x04broken')), 'damaged');
  assert.equal(why(await pack({ mimetype: 'application/vnd.oasis.opendocument.text', 'content.xml': '<x/>' })), 'odf');
  assert.equal(why(await pack({ 'a.txt': 'hello' })), 'unknown');
});
test('random damage never crashes or hangs', { timeout: 60000 }, () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (const name of ['offer-letter-redacted.pdf', 'quote-harbour-cafe.xlsx', 'proposal-harbour-cafe.docx', 'balcony-view.jpg']) {
    for (let i = 0; i < 60; i++) { const b = sample(name).slice(0, i % 4 ? undefined : rnd(3000) + 10); for (let k = 0; k < 12; k++) b[rnd(b.length)] = rnd(256); assert.ok(scan(b).status); }
  }
});
test('inflate agrees with zlib', () => {
  for (const level of [0, 1, 9]) { const d = Buffer.from('spill '.repeat(5000) + Math.PI); assert.deepEqual(Buffer.from(inflateRaw(deflateSync(d, { level }).subarray(2))), inflateSync(deflateSync(d))); }
});
