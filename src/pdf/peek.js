// Looks at the part of a scan that sits under a black box: is anything there, or was it already wiped?
import { Name } from './parse.js';

/** One brightness value per 8x8 block, straight from the JPEG's DC coefficients. No full decode needed. */
export function jpegBlocks(b) {
  const qt = [], huff = {}, comps = [];
  let p = 2, w = 0, h = 0, prog = false, restart = 0;
  const u16 = (o) => (b[o] << 8) | b[o + 1];
  while (p + 4 < b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1];
    if (m === 0xff || m === 0 || (m >= 0xd0 && m <= 0xd8)) { p += m === 0xff ? 1 : 2; continue; }
    const len = u16(p + 2), end = p + 2 + len;
    let o = p + 4;
    if (m === 0xdb) while (o < end) { const t = b[o++], big = t >> 4; qt[t & 15] = big ? u16(o) : b[o]; o += big ? 128 : 64; }
    else if (m === 0xc4) while (o < end) {
      const id = b[o++], counts = b.subarray(o, o + 16), look = new Int32Array(65536).fill(-1);
      o += 16;
      let code = 0;
      for (let l = 1; l <= 16; l++, code <<= 1) for (let i = 0; i < counts[l - 1]; i++, code++) { const s = code << (16 - l); look.fill((b[o] << 5) | l, s, s + (1 << (16 - l))); o++; }
      huff[id] = look;
    } else if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      prog = m === 0xc2; h = u16(o + 1); w = u16(o + 3);
      if (b[o] !== 8) return null;
      for (let i = 0; i < b[o + 5]; i++) comps.push({ id: b[o + 6 + i * 3], h: b[o + 7 + i * 3] >> 4, v: b[o + 7 + i * 3] & 15, q: b[o + 8 + i * 3], pred: 0 });
    } else if (m >= 0xc3 && m <= 0xcf && m !== 0xc8 && m !== 0xcc) return null;
    else if (m === 0xdd) restart = u16(o);
    else if (m === 0xda) {
      const n = b[o++], scan = [];
      for (let i = 0; i < n; i++) { const c = comps.find((x) => x.id === b[o]); if (!c) return null; c.dc = huff[b[o + 1] >> 4]; c.ac = huff[16 + (b[o + 1] & 15)]; scan.push(c); o += 2; }
      const al = b[o + 2] & 15;
      if (!scan.includes(comps[0]) || b[o] !== 0) { p = end; while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++; continue; }
      return decode(end, scan, al);
    }
    p = end;
  }
  return null;

  function decode(at, scan, al) {
    const mh = Math.max(...comps.map((c) => c.h)), mv = Math.max(...comps.map((c) => c.v)), Y = comps[0], single = scan.length === 1;
    const mx = Math.ceil(w / (8 * mh)), my = Math.ceil(h / (8 * mv));
    const bw = single ? Math.ceil(Math.ceil((w * Y.h) / mh) / 8) : mx * Y.h, bh = single ? Math.ceil(Math.ceil((h * Y.v) / mv) / 8) : my * Y.v;
    if (!(bw * bh > 0) || bw * bh > 4e6) return null;
    const out = new Float32Array(bw * bh);
    let buf = 0, cnt = 0, done = false;
    const fill = () => { while (cnt <= 16) { let v = at < b.length ? b[at] : 0; if (v === 0xff) { if (b[at + 1] === 0) at += 2; else { v = 0; if (at >= b.length) done = true; } } else at++; buf = ((buf << 8) | v) & 0x3ffffff; cnt += 8; } };
    const sym = (t) => { fill(); const e = t[(buf >> (cnt - 16)) & 0xffff]; if (e < 0) { done = true; return 0; } cnt -= e & 31; buf &= (1 << cnt) - 1; return e >> 5; };
    const get = (n) => { if (!n) return 0; fill(); const v = (buf >> (cnt - n)) & ((1 << n) - 1); cnt -= n; buf &= (1 << cnt) - 1; return v; };
    const block = (c) => {
      const s = sym(c.dc), v = get(s);
      c.pred += s ? (v < 1 << (s - 1) ? v - (1 << s) + 1 : v) : 0;
      if (!prog) for (let k = 1; k < 64 && !done; k++) { const rs = sym(c.ac), z = rs & 15; if (!z) { if (rs !== 0xf0) break; k += 15; } else { k += rs >> 4; get(z); } }
      return c.pred;
    };
    const total = single ? bw * bh : mx * my, scale = ((qt[Y.q] ?? 16) * (1 << al)) / 8;
    for (let i = 0; i < total && !done; i++) {
      if (restart && i && i % restart === 0) { buf = 0; cnt = 0; while (at + 1 < b.length && !(b[at] === 0xff && b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7)) at++; at += 2; for (const c of comps) c.pred = 0; }
      if (single) { out[i] = 128 + block(Y) * scale; continue; }
      const X = i % mx, R = Math.floor(i / mx);
      for (const c of scan) for (let v = 0; v < c.v; v++) for (let u = 0; u < c.h; u++) { const d = block(c); if (c === Y) out[(R * c.v + v) * bw + X * c.h + u] = 128 + d * scale; }
    }
    return { w: bw, h: bh, px: out, fx: single ? Math.ceil((w * Y.h) / mh) / 8 / bw : (w * Y.h) / mh / 8 / bw, fy: single ? 1 : (h * Y.v) / mv / 8 / bh, coarse: true };
  }
}

function raster(doc, s) {
  const { data, codec } = doc.streamData(s);
  if (codec === 'DCTDecode' || codec === 'DCT') return jpegBlocks(data);
  if (codec) return null; // fax, JBIG2 and JPEG 2000 scans are not decoded
  const w = doc.num(s.dict.get('Width')), h = doc.num(s.dict.get('Height')), bpc = doc.num(s.dict.get('BitsPerComponent'), 1);
  const cs = doc.resolve(s.dict.get('ColorSpace')), kind = cs instanceof Name ? cs.name : doc.resolve(cs?.[0])?.name;
  const n = /RGB|Lab/.test(kind) ? 3 : /CMYK/.test(kind) ? 4 : kind === 'ICCBased' ? doc.num(doc.dict(cs[1])?.get('N'), 1) : 1, row = Math.ceil((w * n * bpc) / 8);
  if (!w || !h || ![1, 2, 4, 8].includes(bpc) || data.length < row * h * 0.98) return null;
  const max = (1 << bpc) - 1;
  return { w, h, at: (x, y) => { const bit = x * n * bpc; return (((data[y * row + (bit >> 3)] >> (8 - bpc - (bit & 7))) & max) / max) * 255; } };
}

/** 'blank' when the area is one flat tone, 'content' when it is not, null when this kind of scan cannot be read. */
export function underBox(doc, image, box) {
  image.raster ??= { value: raster(doc, image.stream) };
  const r = image.raster.value;
  if (!r) return null;
  const W = r.w * (r.fx ?? 1), H = r.h * (r.fy ?? 1), sx = W / (image.x1 - image.x0), sy = H / (image.y1 - image.y0);
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0, pad = Math.min(bw, bh) * 0.12;
  const x0 = Math.max(0, Math.ceil((box.x0 + pad - image.x0) * sx)), x1 = Math.min(r.w, Math.floor((box.x1 - pad - image.x0) * sx));
  const y0 = Math.max(0, Math.ceil((image.y1 - box.y1 + pad) * sy)), y1 = Math.min(r.h, Math.floor((image.y1 - box.y0 - pad) * sy));
  if ((x1 - x0) * (y1 - y0) < (r.coarse ? 4 : 40)) return null;
  const hist = new Uint32Array(64);
  let n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 40000)));
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { hist[Math.max(0, Math.min(63, (r.px ? r.px[y * r.w + x] : r.at(x, y)) >> 2))]++; n++; }
  const top = hist.indexOf(Math.max(...hist));
  let away = 0;
  for (let i = 0; i < 64; i++) if (Math.abs(i - top) > (r.coarse ? 5 : 12)) away += hist[i];
  return away / n > (r.coarse ? 0.06 : 0.015) ? 'content' : 'blank';
}
