// Word, Excel and PowerPoint: finding what is hidden.
import { Package } from './package.js';
import { attr, child, find, local, parseXml, tagText, textOf, unescapeXml, walk } from './xml.js';
import { latin1, snippet } from './bytes.js';
import { imageType, scanImage } from './image.js';
import { sheetModel, colName } from './sheet.js';

const on = (n) => n && !/^(0|false|off|none)$/i.test(attr(n, 'w:val') ?? '1');
const has = (s) => /[\p{L}\p{N}]/u.test(s);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const STORY = /^word\/(glossary\/)?(document\d*|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
/** Every part of a Word file that holds text. Follows the links as well, because parts can have any name. */
export const stories = (pkg) => {
  const main = pkg.main(), linked = main ? [main, ...pkg.rels(main).filter((r) => /^(header|footer|footnotes|endnotes)$/.test(r.type)).map((r) => r.path)] : [];
  return [...new Set([...linked.filter((p) => p && pkg.has(p)), ...pkg.names(STORY)])];
};
const isFilePath = (t) => /^file:|^\\\\|^[a-z]:[\\/]|^\/(Users|home)\//i.test(t);
const prettyPath = (t) => { let p = t.replace(/^file:\/\/\/?(?=[a-z]:)/i, '').replace(/^file:\/{2,3}/i, (m) => (m.length === 8 ? '/' : '\\\\')); try { p = decodeURIComponent(p); } catch { /* keep as is */ } return p; };

function shared(pkg, ctx) {
  const core = pkg.text('docProps/core.xml'), app = pkg.text('docProps/app.xml'), who = [];
  const put = (where, text) => { if (text && has(text)) who.push({ text: snippet(text), where }); };
  put('Author', tagText(core, 'creator'));
  const last = tagText(core, 'lastModifiedBy');
  if (last !== tagText(core, 'creator')) put('Last changed by', last);
  put('Company', tagText(app, 'Company')); put('Manager', tagText(app, 'Manager'));
  put('Title', tagText(core, 'title')); put('Subject', tagText(core, 'subject')); put('Keywords', tagText(core, 'keywords')); put('Description', tagText(core, 'description'));
  const time = (t) => t.replace('T', ' ').replace(/:\d\d(\.\d+)?Z$/, ' UTC');
  put('Created', time(tagText(core, 'created'))); put('Last changed', time(tagText(core, 'modified')));
  const mins = parseInt(tagText(app, 'TotalTime'), 10);
  if (mins > 1) put('Time spent editing', mins > 119 ? `${Math.floor(mins / 60)} hours ${mins % 60} minutes` : `${mins} minutes`);
  const rev = parseInt(tagText(core, 'revision'), 10);
  if (rev > 1) put('Times saved', String(rev));
  for (const m of pkg.text('docProps/custom.xml').matchAll(/<(?:\w+:)?property\s([^>]*)>([\s\S]*?)<\/(?:\w+:)?property>/g)) put(attr(m[1], 'name') ?? 'Custom property', unescapeXml(m[2].replace(/<[^>]+>/g, '')));
  if (who.length) ctx.add('author', who);
  if (pkg.names(/^docProps\/thumbnail\./).length) ctx.add('thumbnail', [{ text: 'Saved with the file' }]);
  if (pkg.names(/vbaProject\.bin$/).length) ctx.add('macros', [{ text: 'Contains VBA macros' }]);

  const paths = new Set();
  for (const rel of pkg.names(/\.rels$/)) {
    if (/externalLinks/.test(rel)) continue;
    const part = rel.replace(/_rels\/([^/]*)\.rels$/, '$1');
    for (const r of pkg.rels(part)) if (r.external && isFilePath(r.target)) paths.add(prettyPath(r.target));
  }
  if (paths.size) ctx.add('file-paths', [...paths].map((text) => ({ text: snippet(text) })));

  for (const n of pkg.names(/\/media\/[^/]+$/)) { const b = pkg.bytes(n); if (imageType(b)) ctx.nested(b, `Picture ${n.split('/').pop()}`, scanImage); }
}

/** Files carried inside: chart workbooks, OLE objects, whole documents. */
function embedded(pkg, ctx) {
  const list = [];
  for (const n of pkg.names(/\/embeddings\/[^/]+$/)) {
    const b = pkg.bytes(n), name = n.split('/').pop();
    let text = `${name}, ${Math.max(1, Math.round(b.length / 1024))} KB`;
    if (/\.(xlsx|xlsm|xlsb)$/i.test(name)) {
      try {
        const inner = new Package(b), wb = inner.text(inner.main() ?? 'xl/workbook.xml');
        const sheets = [...wb.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)].map((m) => attr(m[1], 'name'));
        text = `Whole workbook with ${plural(sheets.length, 'sheet')}: ${sheets.slice(0, 5).join(', ')}`;
      } catch { /* not a readable workbook */ }
    }
    list.push({ text });
  }
  if (list.length) ctx.add('embedded-file', list);
}

const cropped = (pkg, re, label, ctx) => {
  const out = [];
  for (const p of Array.isArray(re) ? re : pkg.names(re)) {
    let n = 0;
    for (const m of pkg.text(p).matchAll(/<a:srcRect\s([^>]*)\/?>/g)) if (['l', 't', 'r', 'b'].some((k) => parseInt(attr(m[1], k) ?? '0', 10) >= 2000)) n++;
    if (n) out.push({ text: plural(n, 'cropped picture'), where: label(p) });
  }
  if (out.length) ctx.add('cropped-picture', out);
};

/* ---------- Word ---------- */

export function scanWord(pkg, ctx) {
  const changes = [], hidden = [], white = [];
  for (const part of stories(pkg)) {
    const where = /header/.test(part) ? 'Header' : /footer/.test(part) ? 'Footer' : /foot|end/.test(part) ? 'Notes' : '';
    const tree = parseXml(pkg.text(part));
    let formats = 0, prev = null;
    walk(tree, (n) => {
      if (n.name === 'w:del' || n.name === 'w:moveFrom' || n.name === 'w:ins' || n.name === 'w:moveTo') {
        const text = textOf(n), who = attr(n, 'w:author') ?? '', kind = n.name === 'w:del' || n.name === 'w:moveFrom' ? 'Deleted' : 'Added';
        if (!text.trim()) return undefined;
        if (prev && prev.kind === kind && prev.who === who && prev.parent === n.parent) prev.text += text;
        else changes.push(prev = { kind, who, text, where: kind, parent: n.parent, date: attr(n, 'w:date') });
        return kind === 'Added' ? undefined : false;
      }
      if (/^w:(r|p|sect|tbl|tc|tr)PrChange$/.test(n.name)) { formats++; return false; }
      if (n.name === 'w:r') {
        const pr = child(n, 'w:rPr'), text = textOf(n);
        if (pr && has(text)) {
          const push = (list) => { const l = list[list.length - 1]; if (l && l.p === n.parent) l.text += text; else list.push({ p: n.parent, text, where }); };
          if (on(child(pr, 'w:vanish')) && !find(n, 'w:instrText').length) push(hidden);
          else {
            const c = child(pr, 'w:color');
            if (c && /^f{6}$/i.test(attr(c, 'w:val') ?? '') && !child(pr, 'w:shd') && !child(pr, 'w:highlight')) {
              let a = n.parent, boxed = false;
              for (; a; a = a.parent) {
                const l = local(a);
                if (/^(tbl|txbxContent|background)$/.test(l) || (l === 'p' && find(child(a, 'w:pPr') ?? { children: [] }, 'w:shd').length)) boxed = true;
              }
              if (!boxed) push(white);
            }
          }
        }
      }
      return undefined;
    });
    if (formats && !changes.length) changes.push({ text: plural(formats, 'formatting change'), where: 'Formatting', who: '' });
  }
  const pageColour = /<w:background\s[^>]*w:color="(?!FFFFFF|auto)/i.test(pkg.text(pkg.main() ?? 'word/document.xml'));
  if (changes.length) ctx.add('tracked-changes', changes.map((c) => ({ text: snippet(c.text), where: c.where, who: c.who, struck: c.kind === 'Deleted' })));
  if (hidden.length) ctx.add('hidden-text', hidden.map((h) => ({ text: snippet(h.text), where: h.where })));
  if (white.length && !pageColour) ctx.add('invisible-text', white.map((h) => ({ text: snippet(h.text), where: h.where || 'White text' })));

  const notes = [];
  for (const c of find(parseXml(pkg.text(pkg.rels(pkg.main() ?? '').find((r) => r.type === 'comments')?.path ?? 'word/comments.xml')), 'w:comment')) { const t = find(c, 'w:p').map(textOf).join(' '); if (t.trim()) notes.push({ text: snippet(t), who: attr(c, 'w:author') ?? '' }); }
  if (notes.length) ctx.add('comments', notes);
  cropped(pkg, stories(pkg), () => '', ctx);
  embedded(pkg, ctx);
  shared(pkg, ctx);
}

/* ---------- PowerPoint ---------- */

export const slideList = (pkg) => {
  const main = pkg.main() ?? 'ppt/presentation.xml', rels = new Map(pkg.rels(main).map((r) => [r.id, r.path]));
  return [...pkg.text(main).matchAll(/<p:sldId\s([^>]*)\/?>/g)].map((m) => ({ id: attr(m[1], 'id'), rid: attr(m[1], 'r:id'), path: rels.get(attr(m[1], 'r:id')) })).filter((s) => s.path && pkg.has(s.path));
};
const paras = (n) => find(n, 'a:p').map(textOf).filter((t) => t.trim()).join(' ');

export function scanSlides(pkg, ctx) {
  const main = pkg.main() ?? 'ppt/presentation.xml', size = /<p:sldSz\s([^>]*)>/.exec(pkg.text(main));
  const W = +(attr(size?.[1] ?? '', 'cx') ?? 12192000), H = +(attr(size?.[1] ?? '', 'cy') ?? 6858000);
  const hidden = [], notes = [], gone = [], off = [], comments = [];
  const authors = new Map();
  for (const p of pkg.names(/^ppt\/(commentAuthors|authors)\.xml$/)) for (const m of pkg.text(p).matchAll(/<(?:\w+:)?(?:cmAuthor|author)\s([^>]*)>/g)) authors.set(attr(m[1], 'id'), attr(m[1], 'name'));
  slideList(pkg).forEach((s, i) => {
    const where = `Slide ${i + 1}`, tree = parseXml(pkg.text(s.path)), root = tree.children.find((c) => c.name === 'p:sld');
    if (!root) return;
    if (/^(0|false)$/.test(attr(root, 'show') ?? '1')) hidden.push({ text: snippet(paras(root)) || 'No text, pictures only', where });
    walk(root, (n) => {
      if (!/^p:(sp|pic|graphicFrame|grpSp|cxnSp)$/.test(n.name)) return undefined;
      const nv = n.children.find((c) => /^p:nv/.test(c.name ?? '')), pr = nv && child(nv, 'p:cNvPr'), text = paras(n);
      if (pr && /^(1|true)$/.test(attr(pr, 'hidden') ?? '')) { gone.push({ text: snippet(text) || attr(pr, 'name') || 'Object', where }); return false; }
      const xf = find(child(n, 'p:spPr') ?? child(n, 'p:grpSpPr') ?? { children: [] }, 'a:xfrm')[0];
      if (xf && n.parent.name === 'p:spTree' && has(text)) {
        const o = child(xf, 'a:off'), e = child(xf, 'a:ext');
        if (o && e) { const x = +attr(o, 'x'), y = +attr(o, 'y'), w = +attr(e, 'cx'), h = +attr(e, 'cy'); if (x + w <= 0 || y + h <= 0 || x >= W || y >= H) off.push({ text: snippet(text), where }); }
      }
      return undefined;
    });
    for (const r of pkg.rels(s.path)) {
      if (r.type === 'notesSlide' && pkg.has(r.path)) {
        const t = find(parseXml(pkg.text(r.path)), 'p:sp').filter((sp) => find(sp, 'p:ph').some((ph) => attr(ph, 'type') === 'body')).map(paras).join(' ');
        if (has(t)) notes.push({ text: snippet(t), where });
      } else if (/comments$/i.test(r.type) && pkg.has(r.path)) {
        const x = parseXml(pkg.text(r.path));
        walk(x, (n) => { if (local(n) === 'cm' || local(n) === 'reply') { const old = find(n, 'p:text'), t = old.length ? old.map(textOf).join(' ') : n.children.filter((c) => local(c) === 'txBody').map(textOf).join(' '); if (t.trim()) comments.push({ text: snippet(t), where, who: authors.get(attr(n, 'authorId')) ?? '' }); } });
      }
    }
  });
  if (hidden.length) ctx.add('hidden-slides', hidden);
  if (notes.length) ctx.add('speaker-notes', notes);
  if (comments.length) ctx.add('comments', comments);
  if (gone.length) ctx.add('hidden-objects', gone);
  if (off.length) ctx.add('off-slide', off);
  const order = new Map(slideList(pkg).map((s, i) => [s.path, `Slide ${i + 1}`]));
  cropped(pkg, /^ppt\/slides\/slide\d+\.xml$/, (p) => order.get(p) ?? '', ctx);
  embedded(pkg, ctx);
  shared(pkg, ctx);
}

/* ---------- Excel ---------- */

const byRow = (cells, max = 6) => { const m = new Map(); for (const c of cells) { if (!m.has(c.row)) { if (m.size === max) break; m.set(c.row, []); } m.get(c.row).push(c.value); } return [...m.values()].map((r) => snippet(r.slice(0, 8).join('  |  '), 120)); };

export function scanSheets(pkg, ctx) {
  const m = sheetModel(pkg);
  const hidden = m.sheets.filter((s) => s.state !== 'visible' && s.path);
  if (hidden.length) {
    ctx.add('hidden-sheets', hidden.map((s) => {
      const cells = s.cells().filter((c) => c.value !== '');
      return { text: cells.length ? snippet(cells.slice(0, 12).map((c) => c.value).join(' | ')) : 'Empty', rows: byRow(cells), where: `${s.name}${s.state === 'veryHidden' ? ' (not listed under Unhide)' : ''}`, count: cells.length, note: plural(cells.length, 'filled cell') };
    }));
  }
  const rows = [], fake = [];
  for (const s of m.sheets) {
    if (s.state !== 'visible' || !s.path) continue;
    const h = s.hidden();
    if (h.rows.size || h.cols.length) {
      const lost = s.cells().filter((c) => c.value !== '' && s.isHidden(c));
      if (lost.length) {
        const parts = [];
        const hr = new Set(lost.filter((c) => h.rows.has(c.row)).map((c) => c.row)), hc = new Set(lost.filter((c) => !h.rows.has(c.row)).map((c) => c.col));
        if (hr.size) parts.push(`${plural(hr.size, 'row')} ${s.filtered ? 'filtered out' : 'hidden'}`);
        if (hc.size) parts.push(`column${hc.size > 1 ? 's' : ''} ${[...hc].slice(0, 6).map(colName).join(', ')}${hc.size > 6 ? ' and more' : ''} hidden`);
        rows.push({ text: snippet(lost.slice(0, 12).map((c) => c.value).join(' | ')), rows: byRow(lost), where: s.name, note: parts.join(', ') });
      }
    }
    const blank = s.cells().filter((c) => c.value !== '' && !s.isHidden(c) && (m.styles.onlyFormat(c.style) || (m.styles.invisible(c.style) && !m.tinted(s))));
    if (blank.length) fake.push({ text: snippet(blank.slice(0, 12).map((c) => c.value).join(' | ')), where: `${s.name}, ${blank.slice(0, 3).map((c) => c.ref).join(', ')}${blank.length > 3 ? ` and ${blank.length - 3} more` : ''}` });
  }
  if (rows.length) ctx.add('hidden-cells', rows);
  if (fake.length) ctx.add('disguised-cells', fake);

  const shown = new Set(m.sheets.filter((s) => s.state === 'visible').map((s) => s.name)), pivots = [];
  for (const p of pkg.names(/pivotCache\/pivotCacheDefinition\d*\.xml$/)) {
    const x = pkg.text(p), rec = pkg.rels(p).find((r) => r.type === 'pivotCacheRecords'), src = attr(/<(?:\w+:)?worksheetSource\s([^>]*)>/.exec(x)?.[1] ?? '', 'sheet');
    if (!rec || !pkg.has(rec.path)) continue;
    const count = (pkg.text(rec.path).match(/<(?:\w+:)?r[\s>]/g) ?? []).length;
    if (!count || (src && shown.has(src))) continue; // the same rows are already in plain view
    const fields = [...x.matchAll(/<(?:\w+:)?cacheField\s([^>]*)>/g)].map((f) => attr(f[1], 'name'));
    pivots.push({ text: `${plural(count, 'row')} with ${fields.slice(0, 8).join(', ')}${fields.length > 8 ? '\u2026' : ''}`, where: src ? `Copied from ${src}` : 'Copied from a source that is not in this file' });
  }
  if (pivots.length) ctx.add('pivot-data', pivots);

  const links = [];
  for (const p of pkg.names(/externalLinks\/externalLink\d+\.xml$/)) {
    const target = pkg.rels(p).find((r) => r.external)?.target ?? '', vals = [...pkg.text(p).matchAll(/<(?:\w+:)?v>([^<]*)</g)].map((v) => unescapeXml(v[1]));
    if (/^https?:/i.test(target) && !vals.length) continue;
    links.push({ text: vals.length ? snippet(vals.slice(0, 12).join(' | ')) : 'Link only', where: snippet(prettyPath(target), 120) });
  }
  if (links.length) ctx.add('linked-workbook', links);

  const cons = [...pkg.text('xl/connections.xml').matchAll(/<(?:\w+:)?connection\s([^>]*)>([\s\S]*?)(?=<(?:\w+:)?connection\s|$)/g)].map((c) => ({ text: snippet(attr(/<(?:\w+:)?dbPr\s([^>]*)>/.exec(c[2])?.[1] ?? '', 'connection') ?? attr(/<(?:\w+:)?webPr\s([^>]*)>/.exec(c[2])?.[1] ?? '', 'url') ?? ''), where: attr(c[1], 'name') ?? '' })).filter((c) => c.text && !/Location=Query1|Mashup/i.test(c.text) && !/^ThisWorkbookDataModel$/.test(c.where));
  if (cons.length) ctx.add('connections', cons);

  const left = m.unusedStrings().filter(has);
  if (left.length) ctx.add('leftover-strings', left.slice(0, 40).map((t) => ({ text: snippet(t) })), left.length);

  const notes = [], people = new Map();
  for (const p of pkg.names(/persons\/person\d*\.xml$/)) for (const x of pkg.text(p).matchAll(/<(?:\w+:)?person\s([^>]*)>/g)) people.set(attr(x[1], 'id'), attr(x[1], 'displayName'));
  for (const s of m.sheets) {
    if (!s.path) continue;
    const rels = pkg.rels(s.path), th = rels.find((r) => r.type === 'threadedComment'), old = rels.find((r) => r.type === 'comments');
    if (th && pkg.has(th.path)) for (const c of find(parseXml(pkg.text(th.path)), 'threadedComment')) notes.push({ text: snippet(textOf(c)), where: `${s.name}, ${attr(c, 'ref')}`, who: people.get(attr(c, 'personId')) ?? '' });
    else if (old && pkg.has(old.path)) {
      const x = parseXml(pkg.text(old.path)), au = [];
      walk(x, (n) => { if (local(n) === 'author') au.push(textOf(n)); });
      walk(x, (n) => { if (local(n) === 'comment') { const t = textOf(n); if (t.trim()) notes.push({ text: snippet(t), where: `${s.name}, ${attr(n, 'ref')}`, who: au[+attr(n, 'authorId')] ?? '' }); } });
    }
  }
  if (notes.length) ctx.add('comments', notes);

  const printers = new Set();
  for (const p of pkg.names(/printerSettings\d*\.bin$/)) { const b = pkg.bytes(p), t = b[0] >= 32 && b[1] === 0 ? new TextDecoder('utf-16le').decode(b.subarray(0, 64)).split('\0')[0] : ''; if (/^[\x20-\x7e]{4,}$/.test(t)) printers.add(t); else if (startsPlist(b)) { const q = /PMPrinter(?:Name|Product)?[\s\S]{0,200}?<string>([^<]+)</.exec(latin1(b)); if (q) printers.add(q[1]); } }
  if (printers.size) ctx.add('printer', [...printers].map((text) => ({ text })));
  cropped(pkg, /^xl\/drawings\/drawing\d+\.xml$/, () => '', ctx);
  embedded(pkg, ctx);
  shared(pkg, ctx);
}
const startsPlist = (b) => latin1(b, 0, 5) === '<?xml';
