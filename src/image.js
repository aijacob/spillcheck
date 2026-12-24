// Photos: JPEG, PNG, WebP, HEIC and SVG. Reads what they reveal, and removes it without re-compressing the picture.
import { view, latin1, utf8, toUtf8, concat, crc32, indexOf, startsWith, snippet } from './bytes.js';
import { inflate } from './inflate.js';
import { tagText, unescapeXml } from './xml.js';

export const imageType = (b) =>
  b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg'
    : startsWith(b, '\x89PNG\r\n') ? 'png'
      : startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8) ? 'webp'
        : startsWith(b, 'ftyp', 4) && /^(heic|heix|hevc|mif1|msf1|avif|heim|heis)/.test(latin1(b, 8, 12)) ? 'heic'
          : /<svg[\s>]/i.test(latin1(b, 0, Math.min(b.length, 4096))) ? 'svg' : null;

/* ---------- EXIF ---------- */

const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
export function readExif(b) {
  if (startsWith(b, 'Exif\0')) b = b.subarray(6);
  if (b.length < 8) return null;
  const le = b[0] === 0x49, v = view(b);
  if (v.getUint16(2, le) !== 42) return null;
  const u16 = (o) => (o + 2 <= b.length ? v.getUint16(o, le) : 0), u32 = (o) => (o + 4 <= b.length ? v.getUint32(o, le) : 0);
  const ifd = (at) => {
    const out = new Map();
    if (!at || at + 2 > b.length) return out;
    const n = Math.min(u16(at), 512);
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > b.length) break;
      const type = u16(e + 2), count = u32(e + 4), len = (SIZE[type] ?? 0) * count, p = len <= 4 ? e + 8 : u32(e + 8);
      if (!len || p + len > b.length) continue;
      let val;
      if (type === 2) { const raw = b.subarray(p, p + len); val = utf8(raw).split('\0')[0].trim(); if (/\ufffd/.test(val)) val = latin1(raw).split('\0')[0].trim(); }
      else if (type === 5 || type === 10) val = Array.from({ length: Math.min(count, 8) }, (_, k) => (u32(p + k * 8 + 4) ? (type === 10 ? v.getInt32(p + k * 8, le) / v.getInt32(p + k * 8 + 4, le) : u32(p + k * 8) / u32(p + k * 8 + 4)) : 0));
      else if (type === 3) val = Array.from({ length: Math.min(count, 8) }, (_, k) => u16(p + k * 2));
      else if (type === 4) val = Array.from({ length: Math.min(count, 8) }, (_, k) => u32(p + k * 4));
      else val = b.subarray(p, p + len);
      out.set(u16(e), val);
    }
    out.next = u32(at + 2 + n * 12);
    return out;
  };
  const main = ifd(u32(4)), one = (m, t) => { const x = m.get(t); return Array.isArray(x) ? x[0] : x; };
  const sub = ifd(one(main, 0x8769)), gps = ifd(one(main, 0x8825)), thumb = ifd(main.next);
  const out = { orientation: one(main, 0x0112) };
  const str = (m, t) => { const x = m.get(t); return typeof x === 'string' && x.replace(/[\s0]+/g, '') ? x : ''; };
  const deg = (t, r) => {
    const a = gps.get(t);
    if (!Array.isArray(a) || !a.length) return null;
    const d = a[0] + (a[1] ?? 0) / 60 + (a[2] ?? 0) / 3600;
    return /[SW]/i.test(gps.get(r) ?? '') ? -d : d;
  };
  const lat = deg(2, 1), lon = deg(4, 3);
  if (lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) out.gps = { lat, lon };
  out.make = str(main, 0x010f); out.model = str(main, 0x0110); out.software = str(main, 0x0131);
  out.artist = str(main, 0x013b); out.copyright = str(main, 0x8298); out.description = str(main, 0x010e);
  out.taken = str(sub, 0x9003) || str(main, 0x0132);
  out.owner = str(sub, 0xa430); out.serial = str(sub, 0xa431); out.lensSerial = str(sub, 0xa435);
  const uc = sub.get(0x9286);
  if (uc?.length > 8) { const head = latin1(uc, 0, 7); out.comment = (head === 'UNICODE' ? new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(uc.subarray(8)) : utf8(uc.subarray(8))).replace(/\0/g, '').trim(); }
  const xp = (t) => { const x = main.get(t); return x?.length > 2 ? new TextDecoder('utf-16le').decode(x).replace(/\0/g, '').trim() : ''; };
  out.artist ||= xp(0x9c9d); out.comment ||= xp(0x9c9c); out.title = xp(0x9c9b);
  const to = one(thumb, 0x0201), tl = one(thumb, 0x0202);
  if (to && tl && to + tl <= b.length && b[to] === 0xff && b[to + 1] === 0xd8) out.thumb = b.subarray(to, to + tl);
  return out;
}

const place = ({ lat, lon }) => `${Math.abs(lat).toFixed(5)}\u00b0 ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(5)}\u00b0 ${lon < 0 ? 'W' : 'E'}`;
export const locationEvidence = (g) => ({ text: place(g), geo: { lat: +g.lat.toFixed(6), lon: +g.lon.toFixed(6) } });

function report(x, ctx) {
  if (x.gps) ctx.add('location', [locationEvidence(x.gps)]);
  const id = [];
  if (x.serial) id.push({ text: x.serial, where: 'Camera serial number' });
  if (x.lensSerial) id.push({ text: x.lensSerial, where: 'Lens serial number' });
  if (id.length) ctx.add('serial', id);
  const who = [];
  for (const [k, l] of [['owner', 'Camera owner'], ['artist', 'Photographer'], ['copyright', 'Copyright'], ['title', 'Title'], ['description', 'Description'], ['comment', 'Comment']]) if (x[k] && /[\p{L}\p{N}]/u.test(x[k]) && !/DIGITAL (STILL )?CAMERA\s*$/i.test(x[k])) who.push({ text: snippet(x[k]), where: l });
  if (who.length) ctx.add('author', who);
  const cam = [];
  if (x.make || x.model) cam.push({ text: snippet(x.model?.startsWith(x.make) ? x.model : `${x.make} ${x.model}`), where: 'Device' });
  if (x.taken && !/^0000/.test(x.taken)) cam.push({ text: x.taken.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3'), where: 'Taken' });
  if (x.software) cam.push({ text: snippet(x.software), where: 'Software' });
  if (cam.length) ctx.add('camera', cam);
}

const fromXmp = (xmp, x) => {
  const at = (n) => new RegExp(`${n}\\s*=\\s*"([^"]*)"`).exec(xmp)?.[1] ?? tagText(xmp, n.split(':').pop());
  const c = (s) => { const m = /^(\d+),([\d.]+)(?:,([\d.]+))?([NSEW])$/.exec(s ?? ''); return m ? (+m[1] + m[2] / 60 + (m[3] ?? 0) / 3600) * (/[SW]/.test(m[4]) ? -1 : 1) : null; };
  const lat = c(at('exif:GPSLatitude')), lon = c(at('exif:GPSLongitude'));
  if (!x.gps && lat !== null && lon !== null) x.gps = { lat, lon };
  x.serial ||= at('aux:SerialNumber'); x.lensSerial ||= at('aux:LensSerialNumber'); x.owner ||= at('aux:OwnerName');
  const by = /<dc:creator>[\s\S]*?<rdf:li[^>]*>([^<]+)</.exec(xmp);
  if (by) x.artist ||= unescapeXml(by[1]);
  x.motion ||= /(?:MotionPhoto|MicroVideo)\s*=\s*"1"|<(?:\w+:)?(?:MotionPhoto|MicroVideo)>1</.test(xmp);
};

/* ---------- JPEG ---------- */

function jpegSegments(b) {
  const segs = [];
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) break;
    while (b[p + 1] === 0xff) p++;
    const m = b[p + 1];
    if (m === 0xd9) break;
    if (m === 1 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3], s = { m, start: p, data: b.subarray(p + 4, p + 2 + len), end: p + 2 + len };
    segs.push(s);
    p = s.end;
    if (m === 0xda) { // entropy data: skip to the next real marker, scans may repeat
      while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7) && b[p + 1] !== 0xff)) p++;
      s.end = p;
    }
  }
  const eoi = b[p] === 0xff && b[p + 1] === 0xd9 ? p + 2 : b.length;
  return { segs, eoi };
}
const jpegSize = (segs) => { const s = segs.find((x) => x.m >= 0xc0 && x.m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(x.m)); return s ? [(s.data[3] << 8) | s.data[4], (s.data[1] << 8) | s.data[2]] : null; };

const iptc = (d) => {
  const out = {}, at = indexOf(d, '8BIM\x04\x04');
  if (at < 0) return out;
  for (let p = indexOf(d, '\x1c\x02', at); p >= 0 && p + 5 <= d.length && d[p] === 0x1c; ) {
    const len = (d[p + 3] << 8) | d[p + 4], k = { 80: 'byline', 90: 'city', 95: 'state', 101: 'country', 120: 'caption', 25: 'keywords', 116: 'copyright' }[d[p + 2]];
    if (k) out[k] = out[k] ? `${out[k]}, ${utf8(d.subarray(p + 5, p + 5 + len))}` : utf8(d.subarray(p + 5, p + 5 + len));
    p += 5 + len;
  }
  return out;
};
const isC2pa = (d) => indexOf(d, 'c2pa', 0, Math.min(d.length, 400)) >= 0;

function scanJpeg(b, ctx) {
  const { segs, eoi } = jpegSegments(b), x = {};
  let c2pa = false;
  for (const s of segs) {
    if (s.m === 0xe1 && startsWith(s.data, 'Exif\0')) Object.assign(x, readExif(s.data) ?? {});
    else if (s.m === 0xe1 && startsWith(s.data, 'http://ns.adobe.com/xap/')) fromXmp(utf8(s.data), x);
    else if (s.m === 0xed) { const i = iptc(s.data); x.artist ||= i.byline; x.description ||= i.caption; x.place = [i.city, i.state, i.country].filter(Boolean).join(', '); x.copyright ||= i.copyright; }
    else if (s.m === 0xeb && isC2pa(s.data)) c2pa = true;
    else if (s.m === 0xfe) { const t = utf8(s.data).replace(/\0/g, '').trim(); if (t && !/^(CREATOR: gd|LEAD|File (written|source)|Compressed|Optimized|Lavc|Intel)/i.test(t)) x.comment ||= t; }
  }
  report(x, ctx);
  if (x.place) ctx.add('author', [{ text: x.place, where: 'Place name' }]);
  const tail = b.subarray(eoi), mp4 = indexOf(tail, 'ftyp');
  if (mp4 >= 4 && (x.motion || mp4 < 4096 || tail.length > 1e5)) ctx.add('motion-video', [{ text: `${(tail.length / 1048576).toFixed(1)} MB video clip saved after the picture` }]);
  else if (tail.length > 512 && !segs.some((s) => s.m === 0xe2 && startsWith(s.data, 'MPF')) && tail.some((v) => v)) ctx.add('trailing-data', [{ text: `${Math.round(tail.length / 1024) || 1} KB of extra data after the end of the picture` }]);
  if (x.thumb) {
    const a = jpegSize(jpegSegments(x.thumb).segs), z = jpegSize(segs);
    if (a && z && a[0] && a[1] && z[1]) {
      const rt = a[0] / a[1], rz = z[0] / z[1], turned = Math.abs(rt - 1 / rz) / rt < 0.04;
      if (Math.abs(rt - rz) / rz > 0.06 && !turned && !(a[0] === 160 && a[1] === 120)) ctx.add('uncropped-thumbnail', [{ text: `Preview is ${a[0]}\u00d7${a[1]}, the picture is ${z[0]}\u00d7${z[1]}`, image: { type: 'image/jpeg', bytes: x.thumb } }]);
    }
  }
  if (c2pa) ctx.add('credentials', [{ text: 'Signed record of how this picture was made' }]);
}

const orientationExif = (o) => Uint8Array.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

function cleanJpeg(b) {
  const { segs, eoi } = jpegSegments(b), parts = [Uint8Array.of(0xff, 0xd8)];
  let turn = 1;
  for (const s of segs) if (s.m === 0xe1 && startsWith(s.data, 'Exif\0')) turn = readExif(s.data)?.orientation ?? 1;
  let placed = !(turn > 1 && turn < 9);
  for (const s of segs) {
    const app = s.m >= 0xe0 && s.m <= 0xef;
    const keep = !app && s.m !== 0xfe ? true
      : s.m === 0xe0 ? startsWith(s.data, 'JFIF')
        : s.m === 0xe2 ? startsWith(s.data, 'ICC_PROFILE')
          : s.m === 0xeb ? isC2pa(s.data) || s.data[0] === 0x4a // content credentials stay, on purpose
            : s.m === 0xee ? startsWith(s.data, 'Adobe') : false;
    if (!placed && s.m !== 0xe0) { parts.push(orientationExif(turn)); placed = true; }
    if (keep) parts.push(b.subarray(s.start, s.end));
  }
  if (eoi <= b.length) parts.push(Uint8Array.of(0xff, 0xd9));
  return concat(parts);
}

/* ---------- PNG ---------- */

function pngChunks(b) {
  const v = view(b), out = [];
  let p = 8;
  while (p + 12 <= b.length) {
    const len = v.getUint32(p), type = latin1(b, p + 4, p + 8);
    if (p + 12 + len > b.length) break;
    out.push({ type, data: b.subarray(p + 8, p + 8 + len), start: p, end: p + 12 + len });
    p += 12 + len;
    if (type === 'IEND') break;
  }
  return { chunks: out, end: p };
}
const PROMPT = /^(parameters|prompt|workflow|invokeai|sd-metadata|dream|generation_data)$/i;

const MAX_TEXT = 1 << 26;
function scanPng(b, ctx) {
  const { chunks, end } = pngChunks(b), x = {}, prompt = [], text = [];
  let c2pa = false;
  for (const c of chunks) {
    if (c.type === 'eXIf') Object.assign(x, readExif(c.data) ?? {});
    else if (c.type === 'caBX') c2pa = true;
    else if (c.type === 'tEXt' || c.type === 'zTXt' || c.type === 'iTXt') {
      const z = c.data.indexOf(0), key = latin1(c.data, 0, z);
      let val;
      if (c.type === 'tEXt') val = latin1(c.data, z + 1);
      else if (c.type === 'zTXt') val = latin1(inflate(c.data.subarray(z + 2), 0, MAX_TEXT));
      else { const l = c.data.indexOf(0, z + 3), t = c.data.indexOf(0, l + 1); val = utf8(c.data[z + 1] ? inflate(c.data.subarray(t + 1), 0, MAX_TEXT) : c.data.subarray(t + 1)); }
      if (key === 'XML:com.adobe.xmp') fromXmp(val, x);
      else if (PROMPT.test(key)) prompt.push({ text: snippet(val, 220), where: 'Prompt' });
      else if (/^author$/i.test(key)) x.artist = val;
      else if (/^software$/i.test(key)) x.software = val;
      else if (/^(description|comment|title|copyright)$/i.test(key)) x[key.toLowerCase()] ||= val;
      else if (!/^(date:|exif:|png:|Creation Time|signature)/i.test(key) && /\S/.test(val)) text.push({ text: snippet(val), where: key });
    }
  }
  report(x, ctx);
  if (prompt.length) ctx.add('ai-prompt', prompt);
  if (text.length) ctx.add('author', text.slice(0, 12));
  const tail = b.subarray(end);
  if (tail.length > 64 && tail.some((v) => v)) {
    const crop = indexOf(tail, 'IDAT') >= 0 || indexOf(tail, 'IEND') >= 0;
    ctx.add('trailing-data', [{ text: crop ? `${Math.round(tail.length / 1024) || 1} KB of the picture from before it was cropped` : `${Math.round(tail.length / 1024) || 1} KB of extra data after the end of the picture` }]);
  }
  if (c2pa) ctx.add('credentials', [{ text: 'Signed record of how this picture was made' }]);
}
function cleanPng(b) {
  const { chunks } = pngChunks(b), parts = [b.subarray(0, 8)];
  for (const c of chunks) {
    if (['tEXt', 'zTXt', 'iTXt', 'tIME', 'dSIG'].includes(c.type)) continue;
    if (c.type === 'eXIf') {
      const o = readExif(c.data)?.orientation;
      if (o > 1 && o < 9) { const d = orientationExif(o).subarray(10), body = concat([toUtf8('eXIf'), d]), h = new Uint8Array(4), f = new Uint8Array(4); view(h).setUint32(0, d.length); view(f).setUint32(0, crc32(body)); parts.push(h, body, f); }
      continue;
    }
    parts.push(b.subarray(c.start, c.end));
  }
  return concat(parts);
}

/* ---------- WebP ---------- */

const riff = (b) => {
  const v = view(b), out = [];
  for (let p = 12; p + 8 <= b.length;) { const len = v.getUint32(p + 4, true); out.push({ type: latin1(b, p, p + 4), data: b.subarray(p + 8, p + 8 + len), start: p, end: Math.min(b.length, p + 8 + len + (len & 1)) }); p += 8 + len + (len & 1); }
  return out;
};
function scanWebp(b, ctx) {
  const x = {};
  let c2pa = false;
  for (const c of riff(b)) {
    if (c.type === 'EXIF') Object.assign(x, readExif(c.data) ?? {});
    if (c.type === 'XMP ') fromXmp(utf8(c.data), x);
    if (c.type === 'C2PA') c2pa = true;
  }
  report(x, ctx);
  if (c2pa) ctx.add('credentials', [{ text: 'Signed record of how this picture was made' }]);
}
function cleanWebp(b) {
  const parts = [];
  for (const c of riff(b)) {
    if (c.type === 'EXIF' || c.type === 'XMP ') continue;
    const s = b.slice(c.start, c.end);
    if (c.type === 'VP8X') s[8] &= ~0x0c;
    parts.push(s);
  }
  const body = concat(parts), head = new Uint8Array(12);
  head.set(toUtf8('RIFF')); view(head).setUint32(4, body.length + 4, true); head.set(toUtf8('WEBP'), 8);
  return concat([head, body]);
}

/* ---------- HEIC / AVIF ---------- */

function heicExif(b) {
  const v = view(b), spots = [];
  const boxes = (s, e, fn) => { for (let p = s; p + 8 <= e;) { let n = v.getUint32(p), h = 8; if (n === 1) { n = Number(v.getBigUint64(p + 8)); h = 16; } if (n === 0) n = e - p; if (n < h) break; fn(latin1(b, p + 4, p + 8), p + h, Math.min(e, p + n)); p += n; } };
  boxes(0, b.length, (t, s, e) => {
    if (t !== 'meta') return;
    const ids = new Map(), locs = new Map();
    boxes(s + 4, e, (t2, a, z) => {
      if (t2 === 'iinf') {
        const ver = b[a], start = a + 4 + (ver ? 4 : 2);
        boxes(start, z, (t3, q) => { if (t3 !== 'infe' || b[q] < 2) return; const big = b[q] === 3, id = big ? v.getUint32(q + 4) : v.getUint16(q + 4), at = q + 4 + (big ? 4 : 2) + 2; ids.set(id, latin1(b, at, at + 4)); });
      } else if (t2 === 'iloc') {
        const ver = b[a], os = b[a + 4] >> 4, ls = b[a + 4] & 15, bs = b[a + 5] >> 4, is = ver ? b[a + 5] & 15 : 0;
        let p = a + 6;
        const rd = (n) => { let x = 0; while (n--) x = x * 256 + b[p++]; return x; };
        const count = ver < 2 ? rd(2) : rd(4);
        for (let i = 0; i < count && p < z; i++) {
          const id = ver < 2 ? rd(2) : rd(4), method = ver ? rd(2) & 15 : 0;
          rd(2);
          const base = rd(bs), n = rd(2), ex = [];
          for (let k = 0; k < n; k++) { rd(is); const o = rd(os), l = rd(ls); ex.push([base + o, l]); }
          if (method === 0) locs.set(id, ex);
        }
      }
    });
    for (const [id, type] of ids) if (type === 'Exif' || type === 'mime') for (const [o, l] of locs.get(id) ?? []) if (o + l <= b.length) spots.push({ type, at: o, len: l });
  });
  return spots;
}
function scanHeic(b, ctx) {
  const x = {};
  for (const s of heicExif(b)) {
    const d = b.subarray(s.at, s.at + s.len);
    if (s.type === 'Exif') { const skip = view(d).getUint32(0); Object.assign(x, readExif(d.subarray(4 + skip)) ?? readExif(d.subarray(4)) ?? {}); }
    else fromXmp(utf8(d), x);
  }
  report(x, ctx);
}
function cleanHeic(b) {
  const out = b.slice();
  for (const s of heicExif(b)) {
    out.fill(s.type === 'Exif' ? 0 : 32, s.at, s.at + s.len);
    if (s.type === 'Exif' && s.len >= 18) out.set([0, 0, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0], s.at);
  }
  return out;
}

/* ---------- SVG ---------- */

const SVG_PATH = /\s(?:inkscape:export-filename|sodipodi:docname|sodipodi:docbase|xml:base|serif:id)\s*=\s*"([^"]*)"/g;
function scanSvg(b, ctx) {
  const t = utf8(b), paths = [...t.matchAll(SVG_PATH)].map((m) => unescapeXml(m[1])).filter((p) => /[\\/]/.test(p));
  if (paths.length) ctx.add('file-paths', [...new Set(paths)].map((p) => ({ text: snippet(p) })));
  const who = /<dc:(?:creator|rights)>[\s\S]*?<dc:title>([^<]+)</.exec(t);
  if (who) ctx.add('author', [{ text: snippet(unescapeXml(who[1])), where: 'Author' }]);
}
const cleanSvg = (b) => toUtf8(utf8(b).replace(SVG_PATH, '').replace(/<metadata[\s\S]*?<\/metadata>/g, '').replace(/<!--[\s\S]*?-->/g, ''));

/* ---------- entry points ---------- */

const SCAN = { jpg: scanJpeg, png: scanPng, webp: scanWebp, heic: scanHeic, svg: scanSvg };
const CLEAN = { jpg: cleanJpeg, png: cleanPng, webp: cleanWebp, heic: cleanHeic, svg: cleanSvg };
export const scanImage = (b, ctx) => { const t = imageType(b); if (t) SCAN[t](b, ctx); };
export const cleanImage = (b) => { const t = imageType(b); return t ? CLEAN[t](b) : b; };
