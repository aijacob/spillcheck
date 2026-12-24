// Follows a page's drawing instructions in order, noting where every letter and every painted shape lands.
import { Lexer, Op, EOF, Name, Ref, Stream, PStr } from './parse.js';
import { Font } from './fonts.js';
import { concat, indexOf } from '../bytes.js';

const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const px = (m, x, y) => m[0] * x + m[2] * y + m[4];
const py = (m, x, y) => m[1] * x + m[3] * y + m[5];
const box = (pts) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};
export const quad = (m, x0, y0, x1, y1) => box([[px(m, x0, y0), py(m, x0, y0)], [px(m, x1, y0), py(m, x1, y0)], [px(m, x0, y1), py(m, x0, y1)], [px(m, x1, y1), py(m, x1, y1)]]);
const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const square = (m) => (Math.abs(m[1]) < 1e-4 && Math.abs(m[2]) < 1e-4) || (Math.abs(m[0]) < 1e-4 && Math.abs(m[3]) < 1e-4);

const cmyk = (c, m, y, k) => [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
const byCount = (v) => (v.length === 1 ? [v[0], v[0], v[0]] : v.length === 3 ? v : v.length === 4 ? cmyk(...v) : null);

export class Page {
  constructor(doc, page, opts = {}) {
    this.doc = doc; this.page = page;
    this.glyphs = []; this.paints = []; this.seq = 0;
    this.fonts = opts.fonts ?? new Map();
    this.off = opts.off ?? new Set();
    this.maxOps = opts.maxOps ?? 3e6;
    this.maxGlyphs = opts.maxGlyphs ?? 1e6;
    this.streams = new Map(); // key -> decoded bytes, needed when we rewrite
    const nums = (x) => { const a = doc.array(x); if (!a || a.length < 4) return null; const v = a.map((n) => doc.num(n)); return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])]; };
    this.media = nums(page.MediaBox) ?? [0, 0, 612, 792];
    if (!(this.media[2] - this.media[0] > 1 && this.media[3] - this.media[1] > 1)) this.media = [0, 0, 612, 792];
    const crop = nums(page.CropBox);
    this.crop = crop ? meet(crop, this.media) : this.media;
    if (!(this.crop[2] > this.crop[0] && this.crop[3] > this.crop[1])) this.crop = this.media;
  }

  get area() { return (this.crop[2] - this.crop[0]) * (this.crop[3] - this.crop[1]); }

  contentBytes() {
    const c = this.doc.resolve(this.page.dict.get('Contents'));
    const list = c instanceof Stream ? [c] : Array.isArray(c) ? c.map((x) => this.doc.resolve(x)).filter((x) => x instanceof Stream) : [];
    const parts = [];
    for (const s of list) parts.push(this.doc.streamData(s).data, Uint8Array.of(10));
    return concat(parts);
  }

  run() {
    const bytes = this.contentBytes();
    this.streams.set('page', bytes);
    this.ops = 0;
    this.exec(bytes, 'page', this.doc.dict(this.page.Resources), this.initial(), 0);
    return this;
  }

  initial() {
    return { m: [1, 0, 0, 1, 0, 0], clip: [-1e9, -1e9, 1e9, 1e9], clipExact: true, fill: [0, 0, 0], comps: 1, alpha: 1, blend: false, font: null, size: 1, tc: 0, tw: 0, th: 1, tl: 0, ts: 0, tr: 0, soft: false };
  }

  space(cs, res) {
    const { doc } = this;
    cs = doc.resolve(cs);
    if (cs instanceof Name) {
      if (/^(DeviceGray|G|CalGray)$/.test(cs.name)) return { n: 1 };
      if (/^(DeviceRGB|RGB|CalRGB)$/.test(cs.name)) return { n: 3 };
      if (/^(DeviceCMYK|CMYK)$/.test(cs.name)) return { n: 4 };
      if (cs.name === 'Pattern') return { n: 0 };
      const named = doc.dict(res?.get('ColorSpace'))?.get(cs.name);
      return named !== undefined && doc.resolve(named) !== cs ? this.space(named, res) : { n: 0 };
    }
    if (!Array.isArray(cs)) return { n: 0 };
    const kind = doc.resolve(cs[0])?.name;
    if (kind === 'ICCBased') return { n: doc.num(doc.dict(cs[1])?.get('N'), 3) };
    if (kind === 'CalRGB') return { n: 3 };
    if (kind === 'CalGray') return { n: 1 };
    if (kind === 'Separation' && /^(Black|All)$/.test(doc.resolve(cs[1])?.name ?? '')) return { n: 1, ink: true };
    return cs.length === 1 ? this.space(cs[0], res) : { n: 0 };
  }

  font(ref, dict) {
    const key = ref instanceof Ref ? ref.num : dict;
    if (!this.fonts.has(key)) { let f = null; try { f = new Font(this.doc, dict); } catch { /* unreadable font */ } this.fonts.set(key, f); }
    return this.fonts.get(key);
  }

  layerOff(props) {
    const { doc } = this;
    const isOff = (r) => r instanceof Ref && this.off.has(r.num);
    if (isOff(props)) return true;
    const d = doc.dict(props);
    if (d?.get('Type')?.name !== 'OCMD') return false;
    const g = d.get('OCGs'), list = Array.isArray(doc.resolve(g)) ? doc.resolve(g) : g ? [g] : [];
    return list.length > 0 && list.every(isOff);
  }

  paint(kind, b, s, extra) {
    const r = meet(b, s.clip);
    if (r[2] - r[0] < 0.01 || r[3] - r[1] < 0.01) return;
    this.paints.push({ x0: r[0], y0: r[1], x1: r[2], y1: r[3], seq: this.seq++, kind, color: s.fill, exact: s.clipExact, opaque: s.alpha > 0.98 && !s.blend, ...extra });
  }

  exec(bytes, key, res, s, depth) {
    const { doc } = this, lx = new Lexer(bytes), stack = [], marks = [];
    let args = [], start = -1, path = [], sub = null, clipNext = false, tm = null, lm = null, offDepth = s.layer ? 1 : 0;
    res ??= new Map();
    const lookup = (kind, n) => doc.dict(res.get(kind))?.get(n);
    const N = (i) => (typeof args[i] === 'number' ? args[i] : 0);
    const setFill = (sp) => {
      const v = args.filter((x) => typeof x === 'number');
      if (!sp || !sp.n || v.length !== sp.n || args[args.length - 1] instanceof Name) s.fill = null;
      else s.fill = sp.ink ? byCount([1 - v[0]]) : byCount(v);
    };
    const finish = (evenOdd) => {
      if (sub?.length > 1) path.push(sub);
      sub = null;
      const shapes = path.filter((p) => p.length > 1);
      // Several outlines in one go can cut holes in each other. Work out what is really filled in the middle of each.
      const several = shapes.length > 1 && shapes.length < 400, boxes = several ? shapes.map(box) : [];
      const turn = several ? shapes.map((p) => Math.sign(p.reduce((a, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return a + x * v - u * y; }, 0))) : [];
      const inside = (a, b) => a[0] >= b[0] - 0.01 && a[1] >= b[1] - 0.01 && a[2] <= b[2] + 0.01 && a[3] <= b[3] + 0.01;
      const hollow = (i) => {
        if (!several) return evenOdd && shapes.length > 1;
        const cx = (boxes[i][0] + boxes[i][2]) / 2, cy = (boxes[i][1] + boxes[i][3]) / 2;
        const over = boxes.map((b, k) => k).filter((k) => cx > boxes[k][0] && cx < boxes[k][2] && cy > boxes[k][1] && cy < boxes[k][3]);
        const wind = evenOdd ? over.length % 2 : over.reduce((n, k) => n + turn[k], 0);
        return !wind || boxes.some((b, k) => k !== i && inside(b, boxes[i]) && !inside(boxes[i], b) && (evenOdd || turn[k] !== turn[i]));
      };
      shapes.forEach((p, i) => {
        const b = box(p), w = b[2] - b[0], h = b[3] - b[1];
        const onEdge = p.rect || (!p.curved && p.length >= 4 && p.length <= 6 && p.every(([x, y]) => (Math.abs(x - b[0]) < 0.6 || Math.abs(x - b[2]) < 0.6) && (Math.abs(y - b[1]) < 0.6 || Math.abs(y - b[3]) < 0.6)));
        // Rounded boxes are common in redaction tools. Every point must hug an edge, with a long straight top and bottom.
        const span = (y) => { const xs = p.filter((q) => Math.abs(q[1] - y) < 0.6).map((q) => q[0]); return xs.length > 1 ? Math.max(...xs) - Math.min(...xs) : 0; };
        const rounded = p.curved && p.length <= 40 && w > 8 && h > 4 && p.every(([x, y]) => Math.min(Math.abs(x - b[0]), Math.abs(x - b[2]), Math.abs(y - b[1]), Math.abs(y - b[3])) < 0.6) && Math.min(span(b[1]), span(b[3])) > w * 0.62;
        this.paint('fill', b, s, { exact: s.clipExact && (onEdge || rounded) && !hollow(i), layer: offDepth > 0 });
      });
    };
    const endPath = () => {
      if (clipNext) {
        if (sub?.length > 1) path.push(sub);
        const all = path.flat();
        if (all.length) {
          s.clip = meet(s.clip, box(all));
          if (path.length !== 1 || !(path[0].rect || (path[0].length <= 5 && !path[0].curved))) s.clipExact = false;
        }
      }
      path = []; sub = null; clipNext = false;
    };
    const line = (tx, ty) => { lm = mul([1, 0, 0, 1, tx, ty], lm ?? [1, 0, 0, 1, 0, 0]); tm = lm; };
    const show = (items) => {
      const f = s.font;
      if (!f || !tm) return;
      const base = [s.size * s.th, 0, 0, s.size, 0, s.ts];
      let gi = 0, item = -1;
      for (const it of items) {
        if (this.glyphs.length > this.maxGlyphs) { this.truncated = true; return; }
        item++;
        if (typeof it === 'number') { tm = mul([1, 0, 0, 1, (-it / 1000) * s.size * s.th, 0], tm); continue; }
        if (!(it instanceof PStr)) continue;
        for (const g of f.decode(it.value)) {
          if (this.glyphs.length > this.maxGlyphs) { this.truncated = true; return; }
          const trm = mul(mul(base, tm), s.m), b = quad(trm, 0, 0, Math.max(g.w, 0.02), 0.68);
          this.glyphs.push({
            ch: g.ch, code: g.code, len: g.len, w: g.w, x0: b[0], y0: b[1], x1: b[2], y1: b[3],
            cx: px(trm, g.w / 2, 0.3), cy: py(trm, g.w / 2, 0.3), size: Math.hypot(trm[2], trm[3]), dir: Math.abs(trm[0]) >= Math.abs(trm[1]),
            seq: this.seq++, tr: s.tr, color: s.tr === 1 ? null : s.fill, alpha: s.alpha, layer: offDepth > 0, clip: s.clip, key, at: start, gi: gi++, item, adv: -(g.w * 1000 + (s.size ? ((s.tc + (g.space ? s.tw : 0)) * 1000) / s.size : 0)), blank: !g.ch.trim(), known: g.ch !== '', icon: f.symbolic, drawn: f.sub === 'Type3',
          });
          tm = mul([1, 0, 0, 1, (g.w * s.size + s.tc + (g.space ? s.tw : 0)) * s.th, 0], tm);
        }
      }
    };

    for (;;) {
      lx.ws();
      const at = lx.p, v = lx.obj();
      if (v === EOF) break;
      if (!(v instanceof Op)) { if (start < 0) start = at; if (args.length < 64) args.push(v); continue; }
      if (start < 0) start = at;
      if (this.truncated || ++this.ops > this.maxOps) { this.truncated = true; return; }
      switch (v.op) {
        case 'q': stack.push({ ...s }); break;
        case 'Q': if (stack.length) s = stack.pop(); break;
        case 'cm': s.m = mul([N(0), N(1), N(2), N(3), N(4), N(5)], s.m); break;
        case 'gs': {
          const g = doc.dict(lookup('ExtGState', args[0]?.name));
          if (!g) break;
          if (g.has('ca')) s.alpha = doc.num(g.get('ca'), 1);
          if (g.has('BM')) { const bm = doc.resolve(g.get('BM')), n = Array.isArray(bm) ? doc.resolve(bm[0]) : bm; s.blend = !!n && !/^(Normal|Compatible)$/.test(n.name); }
          if (g.has('SMask')) { const sm = doc.resolve(g.get('SMask')); if (!(sm instanceof Name)) s.alpha = Math.min(s.alpha, 0.5); }
          const f = doc.array(g.get('Font'));
          if (f) { s.font = this.font(f[0], doc.dict(f[0]) ?? new Map()); s.size = doc.num(f[1], 1); }
          break;
        }
        case 'g': s.space = { n: 1 }; setFill(s.space); break;
        case 'rg': s.space = { n: 3 }; setFill(s.space); break;
        case 'k': s.space = { n: 4 }; setFill(s.space); break;
        case 'cs': s.space = this.space(args[0], res); s.fill = s.space.n ? (s.space.n === 4 || !s.space.ink ? [0, 0, 0] : [0, 0, 0]) : null; break;
        case 'sc': case 'scn': setFill(s.space ?? { n: args.length }); break;
        case 'm': if (sub?.length > 1) path.push(sub); sub = [[px(s.m, N(0), N(1)), py(s.m, N(0), N(1))]]; break;
        case 'l': (sub ??= []).push([px(s.m, N(0), N(1)), py(s.m, N(0), N(1))]); break;
        case 'c': (sub ??= []).push([px(s.m, N(0), N(1)), py(s.m, N(0), N(1))], [px(s.m, N(2), N(3)), py(s.m, N(2), N(3))], [px(s.m, N(4), N(5)), py(s.m, N(4), N(5))]); sub.curved = true; break;
        case 'v': case 'y': (sub ??= []).push([px(s.m, N(0), N(1)), py(s.m, N(0), N(1))], [px(s.m, N(2), N(3)), py(s.m, N(2), N(3))]); sub.curved = true; break;
        case 'h': break;
        case 're': {
          if (sub?.length > 1) path.push(sub);
          sub = null;
          const x = N(0), y = N(1), w = N(2), h = N(3), p = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => [px(s.m, a, b), py(s.m, a, b)]);
          p.rect = square(s.m);
          path.push(p);
          break;
        }
        case 'W': case 'W*': clipNext = true; break;
        case 'f': case 'F': case 'B': case 'b': finish(false); endPath(); break;
        case 'f*': case 'B*': case 'b*': finish(true); endPath(); break;
        case 'S': case 's': case 'n': endPath(); break;
        case 'sh': this.paint('shade', this.media, s, { color: null, exact: false }); break;
        case 'BT': tm = lm = [1, 0, 0, 1, 0, 0]; break;
        case 'ET': break;
        case 'Tf': { const r = lookup('Font', args[0]?.name), d = doc.dict(r); s.font = d ? this.font(r, d) : null; s.size = N(1); break; }
        case 'Tc': s.tc = N(0); break;
        case 'Tw': s.tw = N(0); break;
        case 'Tz': s.th = N(0) / 100 || 1; break;
        case 'TL': s.tl = N(0); break;
        case 'Ts': s.ts = N(0); break;
        case 'Tr': s.tr = N(0); break;
        case 'Td': line(N(0), N(1)); break;
        case 'TD': s.tl = -N(1); line(N(0), N(1)); break;
        case 'Tm': tm = lm = [N(0), N(1), N(2), N(3), N(4), N(5)]; break;
        case 'T*': line(0, -s.tl); break;
        case 'Tj': show(args); break;
        case 'TJ': if (Array.isArray(args[0])) show(args[0]); break;
        case "'": line(0, -s.tl); show(args); break;
        case '"': s.tw = N(0); s.tc = N(1); line(0, -s.tl); show([args[2]]); break;
        case 'BMC': marks.push(false); break;
        case 'BDC': {
          let off = false;
          if (args[0]?.name === 'OC') off = args[1] instanceof Name ? this.layerOff(lookup('Properties', args[1].name)) : false;
          marks.push(off);
          if (off) offDepth++;
          break;
        }
        case 'EMC': if (marks.pop()) offDepth--; break;
        case 'BI': {
          while (true) { const k = lx.obj(); if (k === EOF || (k instanceof Op && k.op === 'ID')) break; }
          let e = lx.p + 1;
          for (;;) {
            e = indexOf(bytes, 'EI', e);
            if (e < 0) { e = bytes.length; break; }
            const a = bytes[e - 1], z = bytes[e + 2];
            if ((a === 10 || a === 32 || a === 13) && (z === undefined || z === 10 || z === 32 || z === 13 || z === 81)) break;
            e += 2;
          }
          lx.p = Math.min(bytes.length, e + 2);
          this.paint('image', quad(s.m, 0, 0, 1, 1), s, { color: null, exact: false });
          break;
        }
        case 'Do': {
          const ref = lookup('XObject', args[0]?.name), x = doc.resolve(ref);
          if (!(x instanceof Stream)) break;
          const type = doc.resolve(x.dict.get('Subtype'))?.name;
          if (x.dict.has('OC') && this.layerOff(x.dict.get('OC'))) break;
          if (type === 'Image') {
            const mask = doc.resolve(x.dict.get('ImageMask')) === true, see = x.dict.has('SMask') || x.dict.has('Mask');
            this.paint('image', quad(s.m, 0, 0, 1, 1), s, { color: mask ? s.fill : null, exact: s.clipExact && !mask && !see && square(s.m), stream: x, layer: offDepth > 0 });
          } else if (type === 'Form' && depth < 12) this.form(x, ref, s, depth, res, offDepth > 0);
          break;
        }
        default: break;
      }
      args = []; start = -1;
    }
  }

  form(x, ref, s, depth, res, layer, extra) {
    const { doc } = this, key = ref instanceof Ref ? ref.num : x;
    if (this.active?.has(key)) return;
    (this.active ??= new Set()).add(key);
    const data = this.streams.get(key) ?? doc.streamData(x).data;
    this.streams.set(key, data);
    const m = doc.array(x.dict.get('Matrix'))?.map((n) => doc.num(n));
    const st = { ...s, layer };
    if (extra) st.m = extra;
    if (m?.length === 6) st.m = mul(m, st.m);
    const bb = doc.array(x.dict.get('BBox'))?.map((n) => doc.num(n));
    if (bb?.length === 4) { st.clip = meet(st.clip, quad(st.m, ...bb)); if (!square(st.m)) st.clipExact = false; }
    this.exec(data, key, doc.dict(x.dict.get('Resources')) ?? res, st, depth + 1);
    this.active.delete(key);
  }

  /** Draw an annotation's appearance on top of the page. */
  annotation(a) {
    const { doc } = this, rect = doc.array(a.get('Rect'))?.map((n) => doc.num(n));
    if (rect?.length !== 4) return null;
    const r = box([[rect[0], rect[1]], [rect[2], rect[3]]]), from = this.paints.length;
    let n = doc.resolve(doc.dict(a.get('AP'))?.get('N'));
    let ref = doc.dict(a.get('AP'))?.get('N');
    if (n instanceof Map) { const st = doc.resolve(a.get('AS'))?.name; ref = n.get(st); n = doc.resolve(ref); }
    if (n instanceof Stream) {
      const bb = doc.array(n.dict.get('BBox'))?.map((v) => doc.num(v)) ?? [0, 0, r[2] - r[0], r[3] - r[1]];
      const m = doc.array(n.dict.get('Matrix'))?.map((v) => doc.num(v)) ?? [1, 0, 0, 1, 0, 0];
      const q = quad(m.length === 6 ? m : [1, 0, 0, 1, 0, 0], ...bb), sx = q[2] - q[0] ? (r[2] - r[0]) / (q[2] - q[0]) : 1, sy = q[3] - q[1] ? (r[3] - r[1]) / (q[3] - q[1]) : 1;
      const glyphs = this.glyphs.length;
      this.form(n, ref, this.initial(), 1, null, false, [sx, 0, 0, sy, r[0] - q[0] * sx, r[1] - q[1] * sy]);
      for (let i = glyphs; i < this.glyphs.length; i++) this.glyphs[i].annot = true;
    } else if (doc.resolve(a.get('Subtype'))?.name === 'Square') {
      const ic = doc.array(a.get('IC'))?.map((v) => doc.num(v));
      if (ic?.length) this.paint('fill', r, { ...this.initial(), fill: byCount(ic), alpha: doc.num(a.get('CA'), 1) }, {});
    }
    for (let i = from; i < this.paints.length; i++) this.paints[i].annot = a;
    return r;
  }
}
