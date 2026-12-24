import { readFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { Zip } from '../src/zip.js';

export const sample = (n) => new Uint8Array(readFileSync(new URL(`../samples/${n}`, import.meta.url)));
export const ids = (r) => r.findings.map((f) => f.id);
export const texts = (r, id) => r.findings.find((f) => f.id === id)?.evidence.map((e) => e.text) ?? [];

/** Every readable byte in a file: zip entries unpacked, PDF streams inflated with Node's own zlib. */
export function everything(bytes) {
  const b = Buffer.from(bytes);
  let out = b.toString('latin1') + b.toString('utf8');
  if (b.subarray(0, 2).toString() === 'PK') { const z = Zip.read(bytes); for (const n of z.names()) out += `\n${n}\n${everything(z.get(n))}`; }
  if (out.startsWith('%PDF')) {
    for (const m of b.toString('latin1').matchAll(/stream\r?\n/g)) { try { out += inflateSync(b.subarray(m.index + m[0].length), { finishFlush: 2 }).toString('latin1'); } catch { /* not a flate stream */ } }
    out += [...out.matchAll(/<([0-9a-f\s]{4,})>/gi)].map((m) => Buffer.from(m[1].replace(/\s/g, ''), 'hex').toString('latin1')).join('\n');
  }
  return out;
}

/** A tiny PDF writer for tests. `page` is the content stream, `extra` adds numbered objects from 6 up. */
export function pdf(page, { pageKeys = '', extra = [], root = '', compress = false } = {}) {
  const body = compress ? deflateSync(Buffer.from(page, 'latin1')).toString('latin1') : page;
  const objs = [
    `<</Type/Catalog/Pages 2 0 R${root}>>`, '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 400]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>${pageKeys}>>`,
    `<</Length ${body.length}${compress ? '/Filter/FlateDecode' : ''}>>\nstream\n${body}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', ...extra,
  ];
  let s = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const p = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(s, 'latin1'));
}
/** Append an incremental save that replaces one object. */
export function resave(bytes, num, obj, size) {
  const s = Buffer.from(bytes).toString('latin1'), prev = /startxref\n(\d+)/.exec(s)[1], at = s.length, o = `${num} 0 obj\n${obj}\nendobj\n`;
  return new Uint8Array(Buffer.from(`${s}${o}xref\n${num} 1\n${String(at).padStart(10, '0')} 00000 n \ntrailer\n<</Size ${size}/Root 1 0 R/Prev ${prev}>>\nstartxref\n${at + o.length}\n%%EOF\n`, 'latin1'));
}

const NS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"', T = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
export const rels = (list) => `<?xml version="1.0"?><Relationships ${NS}>${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${T}${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
export const pack = (parts) => { const z = new Zip(); for (const [n, d] of Object.entries(parts)) z.set(n, d); return z.write(); };

const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
/** sheets: [{name, state, xml, rels}] where xml is the inside of <worksheet> */
export const xlsx = (sheets, { strings = [], workbook = '', book = [], parts = {} } = {}) => pack({
  '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>',
  '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml']]),
  'xl/workbook.xml': `<?xml version="1.0"?><workbook ${X}><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="s${i + 1}"/>`).join('')}</sheets>${workbook}</workbook>`,
  'xl/_rels/workbook.xml.rels': rels([...sheets.map((s, i) => [`s${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['sst', 'sharedStrings', 'sharedStrings.xml'], ...book]),
  'xl/sharedStrings.xml': `<?xml version="1.0"?><sst ${X}>${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`,
  ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0"?><worksheet ${X}>${s.xml}</worksheet>`])),
  ...Object.fromEntries(sheets.flatMap((s, i) => (s.rels ? [[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rels(s.rels)]] : []))),
  ...parts,
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export const docx = (body, parts = {}) => pack({
  '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>',
  '_rels/.rels': rels([['rId1', 'officeDocument', 'word/document.xml']]),
  'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`, ...parts,
});
export const part = (bytes, name) => new TextDecoder().decode(Zip.read(bytes).get(name));
