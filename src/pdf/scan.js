import { Doc, Locked, Ref, Stream, pdfText } from './parse.js';
import { Page } from './content.js';
import { judge, runs, boxedScans } from './hidden.js';
import { underBox } from './peek.js';
import { indexOf, latin1, snippet, utf8 } from '../bytes.js';
import { tagText, unescapeXml } from '../xml.js';
import { scanImage } from '../image.js';
import { TooBig } from '../inflate.js';

const NOTES = new Set(['Text', 'FreeText', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Caret', 'Ink', 'Stamp', 'Line', 'Polygon', 'PolyLine', 'Square', 'Circle', 'Popup', 'Sound', 'FileAttachment', 'Redact']);
const COVERS = new Set(['Square', 'Highlight', 'Stamp', 'FreeText', 'Ink', 'Polygon', 'Line', 'Redact', 'Circle']);
export const isNote = (t) => NOTES.has(t);

const readable = (t) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;
export const annots = (doc, page) => (doc.array(page.dict.get('Annots')) ?? []).map((r) => ({ ref: r, d: doc.dict(r) })).filter((a) => a.d);

const offLayers = (doc) => {
  const d = doc.dict(doc.dict(doc.root()?.get('OCProperties'))?.get('D')), off = new Set(), names = new Map();
  if (doc.resolve(d?.get('BaseState'))?.name === 'OFF') for (const r of doc.array(doc.dict(doc.root().get('OCProperties')).get('OCGs')) ?? []) if (r instanceof Ref) off.add(r.num);
  for (const r of doc.array(d?.get('OFF')) ?? []) if (r instanceof Ref) off.add(r.num);
  for (const r of doc.array(d?.get('ON')) ?? []) if (r instanceof Ref) off.delete(r.num);
  for (const n of off) names.set(n, pdfText(doc.resolve(doc.dict(new Ref(n, 0))?.get('Name'))));
  return { off, names };
};

const MAX_LETTERS = 6e6; // about 2,000 full pages, more does not fit in memory

/** Read every page once and judge every letter on it. */
export function readPages(doc, { limit = 2000, deadline = Infinity } = {}) {
  const { off, names } = offLayers(doc), fonts = new Map(), out = [];
  const pages = doc.pages();
  let letters = 0;
  for (let i = 0; i < pages.length && i < limit; i++) {
    if (Date.now() > deadline || letters > MAX_LETTERS) return Object.assign(out, { stopped: i, total: pages.length, layers: names });
    const p = new Page(doc, pages[i], { off, fonts }).run();
    letters += p.glyphs.length;
    p.index = i; p.notes = []; p.redactions = [];
    for (const { d } of annots(doc, pages[i])) {
      const type = doc.resolve(d.get('Subtype'))?.name, flags = doc.num(d.get('F'));
      if (flags & 2 || !COVERS.has(type)) continue;
      const from = p.paints.length, r = p.annotation(d);
      if (type === 'Highlight') for (let k = from; k < p.paints.length; k++) if (!p.paints[k].color || Math.max(...p.paints[k].color) > 0.2) p.paints[k].opaque = false;
      if (type === 'Redact' && r) {
        const q = doc.array(d.get('QuadPoints'))?.map((v) => doc.num(v)), rects = [];
        for (let k = 0; q && k + 7 < q.length; k += 8) rects.push([Math.min(q[k], q[k + 2], q[k + 4], q[k + 6]), Math.min(q[k + 1], q[k + 3], q[k + 5], q[k + 7]), Math.max(q[k], q[k + 2], q[k + 4], q[k + 6]), Math.max(q[k + 1], q[k + 3], q[k + 5], q[k + 7])]);
        p.redactions.push(...(rects.length ? rects : [r]));
      }
    }
    judge(p);
    for (const r of p.redactions) for (const g of p.glyphs) if (!g.blank && !g.annot && g.cx > r[0] && g.cx < r[2] && g.cy > r[1] && g.cy < r[3]) g.why = 'pending';
    out.push(p);
  }
  return Object.assign(out, { total: pages.length, layers: names, stopped: pages.length > limit ? limit : 0 });
}

const lines = (pages) => {
  const out = new Map();
  for (const p of pages) for (const r of runs(p.glyphs, (g) => !g.blank)) for (const w of r.text.split(/\s{1,}/)) if (readable(w)) out.set(w, (out.get(w) ?? 0) + 1);
  return out;
};
const pageText = (pages) => pages.flatMap((p) => {
  const rows = [];
  let row = '', last = null;
  for (const g of p.glyphs) {
    if (g.annot) continue;
    if (last && Math.abs(g.cy - last.cy) > last.size * 0.5) { rows.push(row); row = ''; }
    else if (last && g.x0 - last.x1 > g.size * 0.18) row += ' ';
    row += g.ch; last = g;
  }
  rows.push(row);
  return rows.map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => readable(t) > 1).map((text) => ({ text, page: p.index + 1 }));
});

/** Older saves of the file that are still inside it. */
function oldVersions(doc, pages, deadline) {
  const { b } = doc, ends = [];
  for (let i = indexOf(b, '%%EOF'); i >= 0; i = indexOf(b, '%%EOF', i + 5)) ends.push(i + 5);
  const linear = /\/Linearized/.test(latin1(b, 0, Math.min(b.length, 1024)));
  if (linear) ends.shift();
  ends.pop();
  if (!ends.length) return null;
  const now = new Set(pageText(pages).map((l) => l.text)), words = lines(pages), lost = [], seen = new Set();
  let versions = 0;
  for (const e of ends.slice(-6)) {
    if (Date.now() > deadline) break;
    try {
      const old = new Doc(b.subarray(0, e));
      if (old.rebuilt) continue;
      const op = readPages(old, { limit: 200, deadline });
      if (!op.length) continue;
      versions++;
      for (const l of pageText(op)) {
        if (now.has(l.text) || seen.has(l.text)) continue;
        const gone = l.text.split(' ').filter((w) => readable(w) > 1 && !words.has(w));
        if (!gone.length) continue;
        seen.add(l.text);
        lost.push({ text: snippet(l.text), page: l.page });
      }
    } catch { /* that save is not readable on its own */ }
  }
  return versions ? { versions, lost } : null;
}

const xmpOf = (doc) => { const m = doc.resolve(doc.root()?.get('Metadata')); return m instanceof Stream ? utf8(doc.streamData(m).data) : ''; };
const pdfDate = (s) => { const m = /^D?:?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?/.exec(s); return m ? `${m[1]}-${m[2] ?? '01'}-${m[3] ?? '01'}${m[4] ? ` ${m[4]}:${m[5] ?? '00'}` : ''}` : ''; };

const attached = (doc) => {
  const out = [], root = doc.root();
  const tree = (n, d) => {
    const x = doc.dict(n);
    if (!x || d > 20) return;
    const nm = doc.array(x.get('Names')) ?? [];
    for (let i = 1; i < nm.length; i += 2) out.push(nm[i]);
    for (const k of doc.array(x.get('Kids')) ?? []) tree(k, d + 1);
  };
  tree(doc.dict(root?.get('Names'))?.get('EmbeddedFiles'), 0);
  return out;
};

export function scanPdf(bytes, ctx) {
  let doc;
  try { doc = new Doc(bytes); } catch (e) {
    if (e instanceof Locked) return ctx.cannot('locked');
    if (e instanceof TooBig) throw e;
    return ctx.cannot('damaged');
  }
  const deadline = Date.now() + (ctx.budget ?? 25000), pages = readPages(doc, { deadline });
  if (!pages.length) return ctx.cannot('damaged');
  if (pages.stopped) ctx.partial(`Only the first ${pages.stopped} of ${pages.total} pages were checked`);
  for (const p of pages) if (p.truncated) ctx.partial(`Page ${p.index + 1} has too much on it, so only a part was checked`);

  const bag = { covered: [], invisible: [], cropped: [], layer: [], pending: [], ocr: 0, unknown: 0 };
  const boxed = [], unsure = [];
  for (const p of pages) {
    const where = `Page ${p.index + 1}`;
    for (const [why, list] of [['covered', bag.covered], ['camouflaged', bag.invisible], ['invisible', bag.invisible], ['cropped', bag.cropped], ['layer', bag.layer], ['pending', bag.pending]]) {
      for (const r of runs(p.glyphs, (g) => g.why === why)) {
        if (r.glyphs.every((g) => g.icon)) continue;
        const known = r.glyphs.filter((g) => g.known).length;
        if (known < r.glyphs.length / 2) { if (r.glyphs.length > 2) list.push({ text: '', where, unreadable: r.glyphs.length, by: r.by }); continue; }
        if (readable(r.text)) list.push({ text: snippet(r.text), where, loose: !!r.by?.annot, by: r.by });
      }
    }
    if (p.glyphs.some((g) => g.why === 'ocr')) bag.ocr++;
    const b = boxedScans(p, (im, box) => underBox(doc, im, box)), sure = b.filter((x) => x.sure).length, boxes = (n) => `${n} box${n > 1 ? 'es' : ''}`;
    if (sure) boxed.push({ text: `${boxes(sure)} with the picture still showing underneath`, where });
    if (b.length > sure) unsure.push({ text: `${boxes(b.length - sure)} over a picture`, where });
  }
  const meaningful = (l) => l.reduce((n, x) => n + readable(x.text) + (x.unreadable ? 3 : 0), 0) >= 2;
  const ev = (l) => l.map(({ text, where, unreadable, loose }) => ({ text: text || `${unreadable} letters in a font that hides its alphabet`, where: loose ? `${where}, under a movable shape` : where }));
  if (meaningful(bag.covered)) ctx.add('covered-text', ev(bag.covered));
  if (meaningful(bag.pending)) ctx.add('unapplied-redaction', ev(bag.pending));
  if (meaningful(bag.invisible)) ctx.add('invisible-text', ev(bag.invisible));
  if (meaningful(bag.cropped)) ctx.add('cropped-text', ev(bag.cropped));
  if (meaningful(bag.layer)) ctx.add('hidden-layer', ev(bag.layer));
  if (boxed.length) ctx.add('covered-scan', boxed);
  if (unsure.length) ctx.add('unsure-scan', unsure);
  if (bag.ocr) ctx.add('ocr-layer', [{ text: `Searchable text sits behind ${bag.ocr} scanned page${bag.ocr > 1 ? 's' : ''}` }]);

  const old = oldVersions(doc, pages, deadline);
  if (old?.lost.length) ctx.add('old-version', old.lost.map((l) => ({ text: l.text, where: `Page ${l.page} of an earlier save` })));
  else if (old) ctx.add('saved-history', [{ text: `${old.versions} earlier save${old.versions > 1 ? 's' : ''} inside, with the same wording` }]);

  // Notes, stickers and files pinned to pages
  const notes = [], files = [];
  let signed = false, scripts = 0;
  for (const p of pages) {
    for (const { d } of annots(doc, p.page)) {
      const type = doc.resolve(d.get('Subtype'))?.name, text = pdfText(doc.resolve(d.get('Contents'))) || unescapeXml(pdfText(doc.resolve(d.get('RC'))).replace(/<[^>]+>/g, ' ')), who = pdfText(doc.resolve(d.get('T')));
      if (type === 'FileAttachment') files.push(d.get('FS'));
      else if (type === 'Widget') { if (doc.resolve(d.get('FT'))?.name === 'Sig' && doc.resolve(d.get('V'))) signed = true; }
      else if (NOTES.has(type) && type !== 'Popup' && type !== 'Redact' && type !== 'FreeText' && readable(text)) notes.push({ text: snippet(text), where: `Page ${p.index + 1}`, who });
      if (doc.dict(d.get('A'))?.get('S')?.name === 'JavaScript') scripts++;
    }
  }
  if (notes.length) ctx.add('comments', notes);
  files.push(...attached(doc));
  const fileEv = files.map((f) => doc.dict(f)).filter(Boolean).map((f) => {
    const st = doc.resolve(doc.dict(f.get('EF'))?.get('F')), size = st instanceof Stream ? doc.streamData(st).data.length : 0;
    return { text: `${pdfText(doc.resolve(f.get('UF') ?? f.get('F'))) || 'Unnamed file'}${size ? `, ${Math.max(1, Math.round(size / 1024))} KB` : ''}` };
  });
  if (fileEv.length) ctx.add('embedded-file', fileEv);

  // Who made it, when, with what
  const info = doc.dict(doc.trailer.get('Info')), xmp = xmpOf(doc), who = [];
  const field = (label, v) => { const t = snippet(v ?? ''); if (t && !/^\(?(unspecified|anonymous|untitled|unknown|none|null)\)?$/i.test(t) && !who.some((x) => x.text === t)) who.push({ text: t, where: label }); };
  const get = (k) => pdfText(doc.resolve(info?.get(k)));
  field('Author', get('Author'));
  const creator = /<dc:creator>[\s\S]*?<rdf:li[^>]*>([^<]+)</.exec(xmp);
  field('Author', creator ? unescapeXml(creator[1]) : '');
  for (const [k, label] of [['Title', 'Title'], ['Subject', 'Subject'], ['Keywords', 'Keywords'], ['Company', 'Company'], ['Creator', 'Made with'], ['Producer', 'Exported with']]) field(label, get(k));
  if (!info) { field('Made with', tagText(xmp, 'CreatorTool')); field('Exported with', tagText(xmp, 'Producer')); }
  field('Created', pdfDate(get('CreationDate')));
  field('Last changed', pdfDate(get('ModDate')));
  if (who.length) ctx.add('author', who);

  // Photos inside the PDF can still carry their own location
  const seen = new Set();
  for (const p of pages) for (const im of p.paints) {
    if (!im.stream || seen.has(im.stream)) continue;
    seen.add(im.stream);
    if (doc.resolve(im.stream.dict.get('Filter'))?.name === 'DCTDecode') ctx.nested(im.stream.raw, `Photo on page ${p.index + 1}`, scanImage);
  }

  if (doc.dict(doc.dict(doc.root().get('Names'))?.get('JavaScript')) || doc.dict(doc.root().get('OpenAction'))?.get('S')?.name === 'JavaScript') scripts++;
  if (scripts) ctx.add('macros', [{ text: 'This PDF runs a script when someone opens or uses it' }]);
  if (signed) ctx.add('signed', [{ text: 'Making a clean copy will remove the digital signature' }]);
}
