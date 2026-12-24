// Turns the bytes of a text operator into letters and widths.
import { fromLatin1, latin1 } from '../bytes.js';
import { Name, Stream, PStr } from './parse.js';

const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const TIMES = [250,333,408,500,500,833,778,180,333,333,500,564,250,333,250,278,500,500,500,500,500,500,500,500,500,500,278,278,564,564,564,444,921,722,667,667,722,611,556,722,722,333,389,722,611,889,722,722,556,722,667,556,611,722,722,944,722,722,611,333,278,333,469,500,333,444,500,444,500,444,333,500,500,278,278,500,278,778,500,500,500,500,333,389,278,500,500,722,500,500,444,480,200,480,541];

const ACCENT = { grave: 0x300, acute: 0x301, circumflex: 0x302, tilde: 0x303, macron: 0x304, breve: 0x306, dotaccent: 0x307, dieresis: 0x308, ring: 0x30a, hungarumlaut: 0x30b, caron: 0x30c, cedilla: 0x327, commaaccent: 0x326, ogonek: 0x328 };
const NAMED = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", quoteright: '\u2019', quoteleft: '\u2018',
  parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', minus: '\u2212', period: '.', slash: '/', zero: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\',
  bracketright: ']', asciicircum: '^', underscore: '_', grave: '`', braceleft: '{', bar: '|', braceright: '}', asciitilde: '~', quotedblleft: '\u201c', quotedblright: '\u201d',
  quotesinglbase: '\u201a', quotedblbase: '\u201e', endash: '\u2013', emdash: '\u2014', bullet: '\u2022', ellipsis: '\u2026', dagger: '\u2020', daggerdbl: '\u2021', fi: 'fi', fl: 'fl', ff: 'ff',
  ffi: 'ffi', ffl: 'ffl', germandbls: '\u00df', ae: '\u00e6', AE: '\u00c6', oe: '\u0153', OE: '\u0152', oslash: '\u00f8', Oslash: '\u00d8', dotlessi: '\u0131', lslash: '\u0142', Lslash: '\u0141',
  sterling: '\u00a3', yen: '\u00a5', Euro: '\u20ac', cent: '\u00a2', currency: '\u00a4', section: '\u00a7', paragraph: '\u00b6', copyright: '\u00a9', registered: '\u00ae', trademark: '\u2122',
  degree: '\u00b0', plusminus: '\u00b1', multiply: '\u00d7', divide: '\u00f7', mu: '\u00b5', guillemotleft: '\u00ab', guillemotright: '\u00bb', guilsinglleft: '\u2039', guilsinglright: '\u203a',
  exclamdown: '\u00a1', questiondown: '\u00bf', periodcentered: '\u00b7', ordfeminine: '\u00aa', ordmasculine: '\u00ba', onehalf: '\u00bd', onequarter: '\u00bc', threequarters: '\u00be',
  eth: '\u00f0', Eth: '\u00d0', thorn: '\u00fe', Thorn: '\u00de', nbspace: ' ', nonbreakingspace: ' ', sfthyphen: '-', softhyphen: '-', fraction: '\u2044', florin: '\u0192',
};
export const glyphChar = (n) => {
  if (n.length === 1) return n;
  if (NAMED[n] !== undefined) return NAMED[n];
  let m = /^uni([0-9A-F]{4})/.exec(n) ?? /^u([0-9A-F]{4,6})$/.exec(n);
  if (m) return String.fromCodePoint(Math.min(0x10ffff, parseInt(m[1], 16)));
  m = /^([A-Za-z])([a-z]+)$/.exec(n);
  if (m && ACCENT[m[2]]) return (m[1] + String.fromCharCode(ACCENT[m[2]])).normalize('NFC');
  const dot = n.indexOf('.');
  return dot > 0 ? glyphChar(n.slice(0, dot)) : '';
};

const table = (enc) => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  return [...new TextDecoder(enc).decode(all)].map((c, i) => (i < 32 ? '' : c === '\u00a0' ? ' ' : c));
};
let WIN, MAC;

const hexCode = (h) => parseInt(h, 16);
const hexText = (h) => {
  let s = '';
  for (let i = 0; i + 3 < h.length + (h.length % 4 ? 4 : 0); i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
  return s;
};

function parseCMap(src) {
  const map = new Map(), sizes = [], cid = [];
  for (const m of src.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    for (const r of m[1].matchAll(/<\s*([0-9a-f]+)\s*>\s*<\s*([0-9a-f]+)\s*>/gi)) sizes.push({ len: r[1].length >> 1, lo: hexCode(r[1]), hi: hexCode(r[2]) });
  }
  for (const m of src.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const r of m[1].matchAll(/<\s*([0-9a-f]+)\s*>\s*<\s*([0-9a-f\s]*)>/gi)) map.set(hexCode(r[1]), hexText(r[2].replace(/\s/g, '')));
  }
  for (const m of src.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const r of m[1].matchAll(/<\s*([0-9a-f]+)\s*>\s*<\s*([0-9a-f]+)\s*>\s*(?:<\s*([0-9a-f\s]+)>|\[([^\]]*)\])/gi)) {
      if (map.size > 2e5) break;
      const lo = hexCode(r[1]), hi = Math.min(hexCode(r[2]), lo + 65535);
      if (r[3] !== undefined) {
        const base = hexText(r[3].replace(/\s/g, ''));
        for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + c - lo));
      } else [...r[4].matchAll(/<\s*([0-9a-f\s]*)>/gi)].forEach((x, i) => map.set(lo + i, hexText(x[1].replace(/\s/g, ''))));
    }
  }
  for (const m of src.matchAll(/begincidrange([\s\S]*?)endcidrange/g)) {
    for (const r of m[1].matchAll(/<\s*([0-9a-f]+)\s*>\s*<\s*([0-9a-f]+)\s*>\s*(\d+)/gi)) cid.push([hexCode(r[1]), hexCode(r[2]), +r[3]]);
  }
  return { map, sizes, cid };
}

export class Font {
  constructor(doc, dict) {
    this.sub = doc.resolve(dict.get('Subtype'))?.name;
    this.base = (doc.resolve(dict.get('BaseFont'))?.name ?? '').replace(/^[A-Z]{6}\+/, '');
    this.symbolic = /symbol|dingbat|wingding|webding|fontawesome|icon/i.test(this.base);
    this.scale = 0.001;
    const tu = doc.resolve(dict.get('ToUnicode'));
    this.uni = tu instanceof Stream ? parseCMap(latin1(doc.streamData(tu).data)) : null;
    if (this.sub === 'Type0') this.composite(doc, dict); else this.simple(doc, dict);
  }

  simple(doc, dict) {
    WIN ??= table('windows-1252'); MAC ??= table('macintosh');
    const enc = doc.resolve(dict.get('Encoding'));
    const baseName = enc instanceof Name ? enc.name : enc instanceof Map ? doc.resolve(enc.get('BaseEncoding'))?.name : null;
    this.chars = (baseName === 'MacRomanEncoding' ? MAC : WIN).slice();
    if (enc instanceof Map) {
      let c = 0;
      for (const x of doc.array(enc.get('Differences')) ?? []) {
        const v = doc.resolve(x);
        if (typeof v === 'number') c = v;
        else if (v instanceof Name) this.chars[c++] = glyphChar(v.name);
      }
    }
    const w = doc.array(dict.get('Widths')), first = doc.num(dict.get('FirstChar'));
    const fd = doc.dict(dict.get('FontDescriptor')), missing = doc.num(fd?.get('MissingWidth'), 0);
    if (this.sub === 'Type3') { const m = doc.array(dict.get('FontMatrix')); this.scale = Math.abs(doc.num(m?.[0], 0.001)) || 0.001; }
    if (w) {
      const ws = w.map((x) => doc.num(x));
      this.width = (c) => ws[c - first] ?? missing;
    } else if (/courier|mono/i.test(this.base)) this.width = () => 600;
    else { const t = /times|serif|roman|georgia|garamond/i.test(this.base) ? TIMES : HELV; this.width = (c) => t[c - 32] ?? 556; }
  }

  composite(doc, dict) {
    const df = doc.dict(doc.array(dict.get('DescendantFonts'))?.[0]) ?? new Map();
    const dw = doc.num(df.get('DW'), 1000), widths = new Map(), W = doc.array(df.get('W')) ?? [];
    for (let i = 0; i < W.length;) {
      const a = doc.num(W[i]) & 0xffff, b = doc.resolve(W[i + 1]);
      if (Array.isArray(b)) { b.forEach((x, k) => widths.set(a + k, doc.num(x))); i += 2; }
      else { const v = doc.num(W[i + 2]), end = Math.min(typeof b === 'number' ? b : a, 0xffff); if (widths.size < 2e5) for (let c = a; c <= end; c++) widths.set(c, v); i += 3; }
    }
    const enc = doc.resolve(dict.get('Encoding'));
    const cm = enc instanceof Stream ? parseCMap(latin1(doc.streamData(enc).data)) : null;
    this.sizes = cm?.sizes.length ? cm.sizes : null;
    this.unicodeCodes = enc instanceof Name && /UCS2|UTF16/.test(enc.name);
    const cid = cm?.cid ?? [];
    this.width = (c) => {
      let id = c;
      for (const [lo, hi, to] of cid) if (c >= lo && c <= hi) { id = to + c - lo; break; }
      return widths.get(id) ?? dw;
    };
  }

  /** [{code, len, w, ch}] for one string operand. */
  decode(str) {
    const out = [];
    if (this.sub !== 'Type0') {
      for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        out.push({ code: c, len: 1, w: this.width(c) * this.scale, ch: this.symbolic ? '' : this.uni?.map.get(c) ?? this.chars[c] ?? '', space: c === 32 });
      }
      return out;
    }
    for (let i = 0; i < str.length;) {
      let len = 2, code = 0;
      if (this.sizes) {
        for (let l = 1, v = 0; l <= 4 && i + l <= str.length; l++) {
          v = v * 256 + str.charCodeAt(i + l - 1);
          if (this.sizes.some((s) => s.len === l && v >= s.lo && v <= s.hi)) { len = l; break; }
        }
      }
      for (let k = 0; k < len; k++) code = code * 256 + (str.charCodeAt(i + k) || 0);
      const ch = this.uni?.map.get(code) ?? (this.unicodeCodes ? String.fromCharCode(code) : '');
      out.push({ code, len, w: this.width(code) * 0.001, ch, space: len === 1 && code === 32 });
      i += len;
    }
    return out;
  }
}
export const toHexString = (codes) => new PStr(latin1(fromLatin1(codes.map((g) => {
  let s = '';
  for (let k = g.len - 1; k >= 0; k--) s += String.fromCharCode((g.code / 256 ** k) & 255);
  return s;
}).join(''))), true);
