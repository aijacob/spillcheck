import test from 'node:test';
import assert from 'node:assert/strict';
import { scan, clean } from '../src/index.js';
import { sample, ids, texts, everything } from './helpers.js';

const CASES = {
  'offer-letter-redacted.pdf': { find: ['covered-text', 'author'], secrets: ['Tomas Reyes', '312,000', 'Dana Whitfield', 'let go after', 'do not forward'], stays: [] },
  'quote-harbour-cafe.xlsx': { find: ['comments', 'hidden-sheets', 'hidden-cells', 'author'], secrets: ['below 78k', 'Margins (internal)', '60% margin', 'Lowest price', '>950<', 'Bluewater', 'Lindqvist', 'Reyes'], stays: ['Quote for Harbour Cafe', 'Brand identity', '>2400<', '=SUM'.slice(1)] },
  'proposal-harbour-cafe.docx': { find: ['tracked-changes', 'comments', 'hidden-text', 'file-paths', 'author'], secrets: ['five weeks', '74,000', '40% buffer', 'look fast', 'Sam leaves', 'maya.lindqvist', 'Bluewater', 'Lindqvist', 'Reyes'], stays: ['nine weeks', '91,200', 'senior team'] },
  'balcony-view.jpg': { find: ['location', 'author', 'camera'], secrets: ['Lindqvist', 'Pixel', 'HDR+', '2026:12:12'], stays: [] },
};
for (const [name, c] of Object.entries(CASES)) {
  test(`${name}: finds everything, removes everything`, async () => {
    const b = sample(name), before = everything(b), r = scan(b);
    assert.equal(r.status, 'spilling');
    assert.deepEqual(ids(r), c.find);
    const out = await clean(b), after = everything(out.bytes);
    assert.equal(out.after.status, 'clean');
    if (!name.endsWith('.pdf')) for (const s of c.secrets) assert.ok(before.includes(s), `fixture should contain ${s}`);
    for (const s of c.secrets) assert.ok(!after.includes(s), `"${s}" is still in the clean copy`);
    for (const s of c.stays) assert.ok(after.includes(s), `"${s}" should have stayed`);
  });
}
test('the original bytes are never modified', async () => {
  for (const name of Object.keys(CASES)) { const b = sample(name), copy = b.slice(); scan(b); await clean(b); assert.deepEqual(b, copy); }
});
test('keep leaves a finding in place', async () => {
  const out = await clean(sample('proposal-harbour-cafe.docx'), { keep: ['comments', 'author'] });
  assert.deepEqual(out.left, ['comments', 'author']);
  assert.deepEqual(texts(out.after, 'comments'), ['Five is enough, but say nine so we look fast.']);
});
test('photo pixels are copied byte for byte', async () => {
  const b = Buffer.from(sample('balcony-view.jpg')), a = Buffer.from((await clean(b)).bytes), sos = (x) => x.subarray(x.indexOf(Buffer.from([0xff, 0xda])));
  assert.ok(sos(a).equals(sos(b)));
});
