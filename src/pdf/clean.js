// Writes a new PDF from scratch: only what the current pages need, with hidden letters cut out of the drawing instructions.
import { Doc, Lexer, Name, Op, PStr, Ref, Stream, EOF } from './parse.js';
import { readPages, annots } from './scan.js';
import { toHexString } from './fonts.js';
import { concat, fromLatin1, toUtf8, view } from '../bytes.js';
import { deflate } from '../inflate.js';
import { cleanImage, imageType } from '../image.js';

/* ---------- serialising ---------- */

const num = (n) => { if (Number.isInteger(n)) return String(n); const s = n.toFixed(6).replace(/0+$/, '').replace(/\.$/, ''); return s === '-0' ? '0' : s; };
const nameOut = (n) => '/' + n.replace(/[^\x21-\x7e]|[#()<>[\]{}/%]/g, (c) => '#' + (c.charCodeAt(0) & 255).toString(16).padStart(2, '0'));
const strOut = (s) => {
  if (s.hex) { let h = ''; for (let i = 0; i < s.value.length; i++) h += (s.value.charCodeAt(i) & 255).toString(16).padStart(2, '0'); return `<${h}>`; }
  return `(${s.value.replace(/[\\()\r]/g, (c) => (c === '\r' ? '\\r' : '\\' + c))})`;
};
export const write = (x, ref) => {
  if (x === null || x === undefined) return 'null';
  if (typeof x === 'number') return num(x);
  if (typeof x === 'boolean') return String(x);
  if (x instanceof Name) return nameOut(x.name);
  if (x instanceof PStr) return strOut(x);
  if (x instanceof Ref) return ref(x);
  if (Array.isArray(x)) return `[${x.map((v) => write(v, ref)).join(' ')}]`;
  if (x instanceof Map) return `<<${[...x].map(([k, v]) => `${nameOut(k)} ${write(v, ref)}`).join('')}>>`;
  return 'null';
};
const plain = (x) => write(x, () => 'null');

/* ---------- cutting letters out ---------- */

function cut(bytes, marked, all) {
  // marked: Map(operator offset -> Set of glyphs to delete), all: Map(operator offset -> every glyph it draws)
  const out = [];
  let from = 0;
  const lx = new Lexer(bytes);
  for (const at of [...marked.keys()].sort((a, b) => a - b)) {
    lx.p = at;
    const args = [];
    let op = null;
    for (;;) { const v = lx.obj(); if (v === EOF) break; if (v instanceof Op) { op = v.op; break; } args.push(v); }
    if (!op) continue;
    const items = op === 'TJ' ? args[0] : op === '"' ? [args[2]] : args, dead = marked.get(at), glyphs = all.get(at);
    const res = [];
    let keep = [], shift = 0;
    const flushKeep = () => { if (keep.length) { res.push(toHexString(keep)); keep = []; } };
    const flushShift = () => { if (shift) { res.push(shift); shift = 0; } };
    items.forEach((it, i) => {
      if (typeof it === 'number') { flushKeep(); shift += it; return; }
      for (const g of glyphs.filter((x) => x.item === i)) {
        if (dead.has(g.gi)) { flushKeep(); shift += g.adv; } // one merged gap, so single letter widths are not given away
        else { flushShift(); keep.push(g); }
      }
    });
    flushKeep(); flushShift();
    const lead = op === "'" ? 'T* ' : op === '"' ? `${num(args[0])} Tw ${num(args[1])} Tc T* ` : '';
    out.push(bytes.subarray(from, at), fromLatin1(`${lead}${plain(res)} TJ `));
    from = lx.p;
  }
  out.push(bytes.subarray(from));
  return concat(out);
}

/** Tagged PDFs repeat text next to the drawing instructions. Take that copy out of edited streams as well. */
function dropActualText(bytes) {
  const lx = new Lexer(bytes), out = [];
  let from = 0, args = [], start = -1;
  for (;;) {
    lx.ws();
    const at = lx.p, v = lx.obj();
    if (v === EOF) break;
    if (start < 0) start = at;
    if (!(v instanceof Op)) { args.push(v); continue; }
    if (v.op === 'BI') { break; } // inline image data is not worth walking; nothing after it is tagged in practice
    if (v.op === 'BDC' && args[1] instanceof Map && ['ActualText', 'Alt', 'E'].some((k) => args[1].has(k))) {
      const d = new Map(args[1]);
      for (const k of ['ActualText', 'Alt', 'E']) d.delete(k);
      out.push(bytes.subarray(from, start), fromLatin1(`${plain(args[0])} ${plain(d)} BDC`));
      from = lx.p;
    }
    args = []; start = -1;
  }
  out.push(bytes.subarray(from));
  return concat(out);
}

const FIX = { covered: 'covered-text', camouflaged: 'invisible-text', invisible: 'invisible-text', cropped: 'cropped-text', layer: 'hidden-layer', pending: 'unapplied-redaction' };

export async function cleanPdf(input, { keep }) {
  const doc = new Doc(input), pages = readPages(doc, { limit: Infinity }), root = doc.root();
  if (pages.stopped || pages.some((p) => p.truncated)) throw new Error('This PDF has more on its pages than can be cleaned safely');
  let next = Math.max(0, ...doc.xref.keys()) + 1;
  const add = (obj) => { const n = next++; doc.cache.set(n, obj); return new Ref(n, 0); };
  const pack = async (data) => new Stream(new Map([['Filter', Name.of('FlateDecode')]]), await deflate(data));

  // 1. Which letters go. A letter inside a reused form only goes when every use of it is hidden.
  const uses = new Map(), forms = new Map();
  let removedText = false;
  for (const p of pages) {
    const mine = { marked: new Map(), all: new Map() };
    const by = new Map();
    for (const g of p.glyphs) {
      if (g.annot) continue;
      const k = `${typeof g.key === 'object' ? 'x' : g.key}|${g.at}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(g);
    }
    for (const list of by.values()) {
      list.forEach((g, i) => {
        let dead = g.why && FIX[g.why] && !keep.has(FIX[g.why]);
        if (g.blank) { // spaces between two hidden letters go with them
          const a = list.slice(0, i).reverse().find((x) => !x.blank), z = list.slice(i + 1).find((x) => !x.blank);
          const gone = (x) => !x || (x.why && FIX[x.why] && !keep.has(FIX[x.why]));
          dead = (a || z) && gone(a) && gone(z);
        }
        g.dead = !!dead;
      });
      const { key, at } = list[0];
      if (typeof key === 'object') continue; // direct form objects do not occur in valid files
      if (key === 'page') {
        mine.all.set(at, list);
        const d = new Set(list.filter((g) => g.dead).map((g) => g.gi));
        if (d.size) mine.marked.set(at, d);
      } else {
        if (!forms.has(key)) forms.set(key, { bytes: p.streams.get(key), all: new Map() });
        const f = forms.get(key);
        if (!f.all.has(at)) f.all.set(at, list.filter((g, i) => list.findIndex((x) => x.gi === g.gi) === i));
        for (const g of list) { const u = `${key}|${at}|${g.gi}`; uses.set(u, (uses.get(u) ?? true) && g.dead); }
      }
    }
    let data = null;
    if (mine.marked.size) { data = dropActualText(cut(p.streams.get('page'), mine.marked, mine.all)); removedText = true; }
    if (p.redactions.length && !keep.has('unapplied-redaction')) {
      const boxes = p.redactions.map((r) => `${num(r[0])} ${num(r[1])} ${num(r[2] - r[0])} ${num(r[3] - r[1])} re`).join(' ');
      data = concat([fromLatin1('q '), data ?? p.streams.get('page'), fromLatin1(` Q q 0 g ${boxes} f Q`)]);
    }
    if (data) p.page.dict.set('Contents', add(await pack(data)));
  }
  for (const [key, f] of forms) {
    const marked = new Map();
    for (const [at, list] of f.all) { const d = new Set(list.filter((g) => uses.get(`${key}|${at}|${g.gi}`)).map((g) => g.gi)); if (d.size) marked.set(at, d); }
    if (!marked.size) continue;
    const s = doc.get(key), z = await pack(dropActualText(cut(f.bytes, marked, f.all)));
    s.raw = z.raw; s.dict.set('Filter', Name.of('FlateDecode')); s.dict.delete('DecodeParms');
    removedText = true;
  }

  // 2. Notes, attachments, signatures
  const noComments = !keep.has('comments'), noFiles = !keep.has('embedded-file');
  for (const p of pages) {
    const list = annots(doc, p.page);
    if (!list.length) continue;
    const kept = list.filter(({ d }) => {
      const t = doc.resolve(d.get('Subtype'))?.name;
      if (t === 'FileAttachment') return !noFiles;
      if (t === 'Redact') return keep.has('unapplied-redaction');
      if (noComments && (t === 'Text' || t === 'Popup')) return false;
      if (noComments && t !== 'Widget' && t !== 'Link') { // the mark stays on the page, the words attached to it go
        for (const k of ['T', 'Subj', 'NM', 'M', 'CreationDate', 'Popup', 'IRT', 'RT', 'StateModel', 'State']) d.delete(k);
        if (t !== 'FreeText') { d.delete('Contents'); d.delete('RC'); }
      }
      return true;
    });
    if (kept.length) p.page.dict.set('Annots', kept.map((a) => a.ref)); else p.page.dict.delete('Annots');
  }
  if (noFiles) { doc.dict(root.get('Names'))?.delete('EmbeddedFiles'); root.delete('Collection'); }
  const form = doc.dict(root.get('AcroForm'));
  if (form) {
    form.delete('SigFlags');
    const go = (r, d) => { const f = doc.dict(r); if (!f || d > 20) return; if (doc.resolve(f.get('FT'))?.name === 'Sig') f.delete('V'); for (const k of doc.array(f.get('Kids')) ?? []) go(k, d + 1); };
    for (const f of doc.array(form.get('Fields')) ?? []) go(f, 0);
  }
  for (const k of ['Perms', 'DSS']) root.delete(k);

  // 3. Copy everything still reachable, dropping metadata on the way
  const drop = new Set(keep.has('author') ? [] : ['Metadata', 'PieceInfo', 'LastModified', 'Thumb']);
  if (noFiles) drop.add('AF');
  const order = [], ids = new Map(), refOut = (r) => {
    if (!ids.has(r.num)) { if (doc.get(r.num) === null) return 'null'; ids.set(r.num, order.length + 1); order.push(r.num); }
    return `${ids.get(r.num)} 0 R`;
  };
  const scrub = (x, depth = 0) => {
    if (depth > 80) return;
    if (Array.isArray(x)) { for (const v of x) scrub(v, depth + 1); return; }
    if (!(x instanceof Map)) return;
    for (const k of drop) x.delete(k);
    if (removedText && x.has('S') && (x.has('K') || x.has('P'))) { x.delete('ActualText'); x.delete('E'); }
    for (const v of x.values()) scrub(v, depth + 1);
  };
  let rootRef = doc.trailer.get('Root');
  if (!(rootRef instanceof Ref)) rootRef = add(root);
  refOut(rootRef);
  let infoRef = null;
  if (keep.has('author') && doc.trailer.get('Info') instanceof Ref) infoRef = refOut(doc.trailer.get('Info'));

  const parts = [fromLatin1('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')], where = new Map(), small = [];
  let pos = parts[0].length;
  const put = (id, head, raw) => {
    const chunk = raw ? [fromLatin1(`${id} 0 obj\n${head}\nstream\n`), raw, fromLatin1('\nendstream\nendobj\n')] : [fromLatin1(`${id} 0 obj\n${head}\nendobj\n`)];
    where.set(id, { off: pos });
    for (const c of chunk) { parts.push(c); pos += c.length; }
  };
  for (let i = 0; i < order.length; i++) {
    const obj = doc.get(order[i]);
    if (obj instanceof Stream) {
      let raw = obj.raw;
      const f = doc.resolve(obj.dict.get('Filter')), codec = Array.isArray(f) ? (f.length === 1 ? doc.resolve(f[0])?.name : null) : f?.name;
      if (codec === 'DCTDecode' && imageType(raw) === 'jpg' && !keep.has('location')) raw = cleanImage(raw);
      scrub(obj.dict);
      obj.dict.set('Length', raw.length);
      put(i + 1, write(obj.dict, refOut), raw);
    } else { scrub(obj); small.push([i + 1, write(obj, refOut)]); }
  }
  // 4. Pack the small objects together, the way modern PDFs do
  let id = order.length + 1;
  for (let i = 0; i < small.length; i += 200) {
    const group = small.slice(i, i + 200);
    let head = '', body = '';
    group.forEach(([n, s], k) => { head += `${n} ${body.length} `; body += s + '\n'; where.set(n, { stm: id, idx: k }); });
    const data = await deflate(fromLatin1(head + body));
    put(id++, `<</Type/ObjStm/N ${group.length}/First ${head.length}/Filter/FlateDecode/Length ${data.length}>>`, data);
  }
  const table = new Uint8Array((id + 1) * 7), tv = view(table);
  tv.setUint16(5, 65535);
  where.set(id, { off: pos });
  for (const [n, w] of where) { const p = n * 7; table[p] = w.stm ? 2 : 1; tv.setUint32(p + 1, w.stm ?? w.off); tv.setUint16(p + 5, w.idx ?? 0); }
  const packed = await deflate(table), start = pos;
  parts.push(fromLatin1(`${id} 0 obj\n<</Type/XRef/Size ${id + 1}/W[1 4 2]/Root ${refOut(rootRef)}${infoRef ? `/Info ${infoRef}` : ''}/Filter/FlateDecode/Length ${packed.length}>>\nstream\n`), packed, toUtf8(`\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`));
  return concat(parts);
}
