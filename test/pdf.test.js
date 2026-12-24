import test from 'node:test';
import assert from 'node:assert/strict';
import { scan, clean } from '../src/index.js';
import { pdf, resave, ids, texts, everything } from './helpers.js';

const T = (x, y, s) => `BT /F1 12 Tf ${x} ${y} Td (${s}) Tj ET\n`;
const BOX = '0 g 45 95 120 16 re f\n';
const clear = async (b, ...secrets) => { const c = await clean(b), all = everything(c.bytes); for (const s of secrets) assert.ok(!all.includes(s), `${s} survived`); return c; };

test('text under a box is found, and really removed', async () => {
  const b = pdf(T(50, 200, 'Public line') + T(50, 100, 'Secret salary') + BOX);
  assert.deepEqual(texts(scan(b), 'covered-text'), ['Secret salary']);
  const c = await clear(b, 'Secret', 'salary');
  assert.ok(everything(c.bytes).includes('Public line'));
});
test('a box painted before the text is a background, not a redaction', () => assert.equal(scan(pdf(`0.8 g 45 95 120 16 re f 0 g ${T(50, 100, 'Label')}`)).status, 'clean'));
test('black text on a black highlight is caught', () => assert.deepEqual(texts(scan(pdf(BOX + T(50, 100, 'Marker pen'))), 'invisible-text'), ['Marker pen']));
test('white text on the empty page is caught', () => assert.deepEqual(texts(scan(pdf(`1 g ${T(50, 100, 'Ghost words')}`)), 'invisible-text'), ['Ghost words']));
test('white text on a dark box is normal design', () => assert.equal(scan(pdf(`${BOX} 1 g ${T(50, 100, 'Button')}`)).status, 'clean'));
test('see-through boxes do not count', () => {
  const b = pdf(`${T(50, 100, 'Highlighted')} /G gs ${BOX}`, { pageKeys: '' });
  const s = Buffer.from(b).toString('latin1').replace('/Font<<', '/ExtGState<</G<</ca .4>>>>/Font<<');
  assert.equal(scan(new Uint8Array(Buffer.from(s, 'latin1'))).status, 'clean');
});
test('a hollow frame does not hide what is inside it', () => assert.equal(scan(pdf(`${T(50, 100, 'Stamp')} 1 0 0 rg 40 90 140 30 re 175 95 -130 20 re f`)).status, 'clean'));
test('partly covered lines lose only the covered letters', async () => {
  const c = await clean(pdf(T(50, 100, 'Name: Alice Smith') + '0 g 84 95 70 16 re f'));
  const again = everything(c.bytes);
  assert.ok(!again.includes('Alice') && !again.includes('Smith'));
  assert.match(again, /Name:/);
});
test('single letter widths are not given away', async () => {
  const one = everything((await clean(pdf(T(50, 100, 'iiiiWWWW') + BOX))).bytes);
  assert.ok(/\[-?[\d.]+\] TJ/.test(one), 'one merged gap');
});
test('text outside the crop box is found and removed', async () => {
  const b = pdf(T(50, 300, 'Trimmed note') + T(50, 100, 'Body'), { pageKeys: '/CropBox[0 0 400 200]' });
  assert.deepEqual(texts(scan(b), 'cropped-text'), ['Trimmed note']);
  await clear(b, 'Trimmed');
});
test('an earlier save is dug out, then dropped', async () => {
  const page = (s) => { const t = T(50, 100, s); return `<</Length ${t.length}>>\nstream\n${t}\nendstream`; };
  const b = resave(pdf(T(50, 100, 'Price is 500')), 4, page('Price is 900'), 6);
  assert.deepEqual(texts(scan(b), 'old-version'), ['Price is 500']);
  const c = await clear(b, 'is 500');
  assert.ok(everything(c.bytes).includes('Price is 900'));
});
test('redactions that were marked but not applied', async () => {
  const b = pdf(T(50, 100, 'Patient name') + T(50, 200, 'Visible'), { pageKeys: '/Annots[6 0 R]', extra: ['<</Type/Annot/Subtype/Redact/Rect[45 95 165 111]>>'] });
  assert.deepEqual(texts(scan(b), 'unapplied-redaction'), ['Patient name']);
  await clear(b, 'Patient', 'Redact');
});
test('a black square added as a comment is only a sticker', async () => {
  const b = pdf(T(50, 100, 'Account 1234'), { pageKeys: '/Annots[6 0 R]', extra: ['<</Type/Annot/Subtype/Square/Rect[45 95 165 111]/IC[0 0 0]>>'] });
  assert.match(scan(b).findings[0].evidence[0].where, /movable/);
  await clear(b, 'Account');
});
test('sticky notes go, typed form text stays', async () => {
  const b = pdf(T(50, 100, 'Body'), { pageKeys: '/Annots[6 0 R 7 0 R]', extra: ['<</Type/Annot/Subtype/Text/Rect[1 1 9 9]/Contents(Too expensive)/T(Boss)>>', '<</Type/Annot/Subtype/FreeText/Rect[1 20 90 40]/Contents(My signature)/T(Boss)>>'] });
  assert.deepEqual(ids(scan(b)), ['comments']);
  const c = await clear(b, 'Too expensive', 'Boss');
  assert.ok(everything(c.bytes).includes('My signature'));
});
test('compressed pages work the same', () => assert.deepEqual(texts(scan(pdf(T(50, 100, 'Packed secret') + BOX, { compress: true })), 'covered-text'), ['Packed secret']));
test('a file with a broken index is still read', () => {
  const s = Buffer.from(pdf(T(50, 100, 'Lost and found') + BOX)).toString('latin1').replace(/startxref\n\d+/, 'startxref\n99');
  assert.deepEqual(texts(scan(new Uint8Array(Buffer.from(s, 'latin1'))), 'covered-text'), ['Lost and found']);
});
test('locked PDFs are reported, never called clean', () => {
  const s = Buffer.from(pdf('')).toString('latin1').replace('/Root 1 0 R', '/Root 1 0 R/Encrypt<</Filter/Standard>>');
  const r = scan(new Uint8Array(Buffer.from(s, 'latin1')));
  assert.deepEqual([r.status, r.reason], ['blocked', 'locked']);
});
test('hostile numbers do not hang the reader', { timeout: 5000 }, () => {
  scan(pdf(T(50, 100, 'x'), { extra: ['<</Type/XRef/W[1 2 99999999999999]/Index[0 999999999]>>'] }));
  scan(new Uint8Array(Buffer.from('%PDF-1.4\nxref\n0 99999999999\ntrailer\n<<>>\nstartxref\n9\n%%EOF')));
});
