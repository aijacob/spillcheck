// Open Packaging: the zip layout shared by Word, Excel and PowerPoint files.
import { decodeXml } from './bytes.js';
import { Zip } from './zip.js';
import { attr, escapeXml } from './xml.js';

const norm = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const out = base.split('/').slice(0, -1);
  for (const p of target.split('/')) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
};
export const relsPath = (part) => {
  const i = part.lastIndexOf('/');
  return `${part.slice(0, i + 1)}_rels/${part.slice(i + 1)}.rels`;
};

export class Package {
  constructor(bytes) { this.zip = Zip.read(bytes); this.relCache = new Map(); }

  names(re) { const n = this.zip.names(), any = re && new RegExp(re.source, 'i'); return any ? n.filter((x) => any.test(x)) : n; }
  has(p) { return this.zip.has(p); }
  text(p) { const b = this.zip.get(p); return b ? decodeXml(b) : ''; }
  bytes(p) { return this.zip.get(p); }
  set(p, data) { this.zip.set(p, data); if (p.endsWith('.rels')) this.relCache.clear(); }
  remove(p) { this.zip.remove(p); this.zip.remove(relsPath(p)); this.relCache.clear(); }

  /** Relationships of a part: [{id, type, target, path, external}] */
  rels(part) {
    const p = part === '' ? '_rels/.rels' : relsPath(part);
    if (!this.relCache.has(p)) {
      const list = [];
      for (const m of this.text(p).matchAll(/<(?:\w+:)?Relationship\s((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/g)) {
        const target = attr(m[1], 'Target') ?? '', external = attr(m[1], 'TargetMode') === 'External';
        list.push({ id: attr(m[1], 'Id'), type: (attr(m[1], 'Type') ?? '').split('/').pop(), fullType: attr(m[1], 'Type'), target, external, path: external ? null : ((q) => this.zip.key(q) ?? q)(norm(part, target.split('#')[0])) });
      }
      this.relCache.set(p, list);
    }
    return this.relCache.get(p);
  }

  /** Keep only the relationships the filter accepts. */
  filterRels(part, keep) {
    const p = part === '' ? '_rels/.rels' : relsPath(part);
    const all = this.rels(part), kept = all.filter(keep);
    if (kept.length === all.length) return false;
    if (!kept.length) this.zip.remove(p);
    else {
      this.zip.set(p, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${kept.map((r) =>
        `<Relationship Id="${escapeXml(r.id)}" Type="${escapeXml(r.fullType)}" Target="${escapeXml(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`);
    }
    this.relCache.clear();
    return true;
  }

  /** The main document part, found the proper way through the root relationships. */
  main() { return this.rels('').find((r) => r.type === 'officeDocument')?.path; }

  /** Drop every part nothing points to any more, then tidy the content type list. */
  collect() {
    const real = (n) => this.zip.key(n) ?? n;
    const seen = new Set(['[Content_Types].xml', '_rels/.rels'].map(real)), todo = [''];
    while (todo.length) {
      const part = todo.pop();
      for (const r of this.rels(part)) {
        if (r.external || !r.path || seen.has(r.path) || !this.has(r.path)) continue;
        seen.add(r.path); seen.add(real(relsPath(r.path))); todo.push(r.path);
      }
    }
    for (const n of this.names()) if (!seen.has(n)) this.zip.remove(n);
    this.relCache.clear();
    const ct = this.text('[Content_Types].xml');
    this.zip.set('[Content_Types].xml', ct.replace(/<(?:\w+:)?Override\s((?:[^>"']|"[^"]*"|'[^']*')*?)\/>/g, (m, a) =>
      this.has(decodeURIComponent((attr(a, 'PartName') ?? '').replace(/^\//, ''))) || this.has((attr(a, 'PartName') ?? '').replace(/^\//, '')) ? m : ''));
  }

  write() {
    const ct = this.zip.key('[Content_Types].xml');
    if (ct && ct !== '[Content_Types].xml') { const d = this.zip.get(ct); this.zip.remove(ct); this.zip.set('[Content_Types].xml', d); }
    return this.zip.write();
  }
}
