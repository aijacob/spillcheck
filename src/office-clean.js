// Word, Excel and PowerPoint: making a clean copy.
import { attr, child, detach, dropAttr, escapeXml, find, local, parseXml, serialize, tagText, unwrap, walk } from './xml.js';
import { cleanImage, imageType } from './image.js';
import { slideList, stories } from './office.js';
import { CELL, ROW, colName, colNum, sheetModel } from './sheet.js';

const edit = (pkg, part, fn) => { const t = parseXml(pkg.text(part)); fn(t); pkg.set(part, serialize(t)); };

function sharedParts(pkg, keep, main) {
  if (!keep.has('author')) {
    if (pkg.has('docProps/core.xml')) pkg.set('docProps/core.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>');
    if (pkg.has('docProps/app.xml')) {
      // The program name and version stay: Office and LibreOffice use them to decide how charts are drawn.
      const app = pkg.text('docProps/app.xml'), tag = (n) => { const v = tagText(app, n); return v ? `<${n}>${escapeXml(v)}</${n}>` : ''; };
      pkg.set('docProps/app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">${tag('Application')}${tag('AppVersion')}</Properties>`);
    }
    pkg.filterRels('', (r) => r.type !== 'custom-properties');
  }
  if (!keep.has('thumbnail')) pkg.filterRels('', (r) => r.type !== 'thumbnail');
  for (const n of pkg.names(/\/media\/[^/]+$/)) { const b = pkg.bytes(n); if (imageType(b) && !keep.has('location')) pkg.set(n, cleanImage(b)); }
  if (!keep.has('embedded-file')) dropEmbedded(pkg);
  if (!keep.has('file-paths')) dropPaths(pkg, main);
}

/** Charts keep their cached numbers when the workbook behind them goes. OLE objects keep their preview picture. */
function dropEmbedded(pkg) {
  const isEmbed = (r) => !r.external && /\/embeddings\/[^/]+$/.test(r.path ?? '');
  for (const rel of pkg.names(/\.rels$/)) {
    const part = rel.replace(/_rels\/([^/]*)\.rels$/, '$1');
    if (!pkg.has(part)) continue;
    const gone = new Set(pkg.rels(part).filter(isEmbed).map((r) => r.id));
    if (!gone.size) continue;
    edit(pkg, part, (t) => walk(t, (n) => {
      const l = local(n);
      if (l === 'externalData' && gone.has(attr(n, 'r:id'))) { detach(n); return false; }
      if ((l === 'OLEObject' || l === 'oleObject') && gone.has(attr(n, 'r:id'))) {
        if (n.name === 'p:oleObj') return undefined;
        const alt = n.parent && local(n.parent) === 'Choice' ? n.parent.parent : null; // Excel wraps these in AlternateContent
        detach(alt ?? n);
        return false;
      }
      if (n.name === 'p:oleObj' && gone.has(attr(n, 'r:id'))) { // swap the object for its own preview picture
        const pic = find(n, 'p:pic')[0], frame = (() => { let a = n.parent; while (a && a.name !== 'p:graphicFrame') a = a.parent; return a; })();
        if (frame) { if (pic) { pic.parent = frame.parent; frame.parent.children[frame.parent.children.indexOf(frame)] = pic; } else detach(frame); }
        return false;
      }
      return undefined;
    }));
    // An emptied Excel wrapper is not valid on its own
    edit(pkg, part, (t) => { for (const e of find(t, 'oleObjects')) if (!e.children.some((c) => c.name)) detach(e); for (const o of find(t, 'w:object')) if (!find(o, 'o:OLEObject').length) { o.name = 'w:pict'; o.attrs = ''; } });
    pkg.filterRels(part, (r) => !isEmbed(r));
  }
}

function dropPaths(pkg) {
  const isPath = (r) => r.external && /^file:|^\\\\|^[a-z]:[\\/]|^\/(Users|home)\//i.test(r.target);
  for (const rel of pkg.names(/\.rels$/)) {
    if (/externalLinks/.test(rel)) continue;
    const part = rel.replace(/_rels\/([^/]*)\.rels$/, '$1');
    if (!pkg.has(part)) continue;
    const gone = new Set(pkg.rels(part).filter(isPath).map((r) => r.id));
    if (!gone.size) continue;
    let stuck = false;
    edit(pkg, part, (t) => walk(t, (n) => {
      const l = local(n);
      const id = attr(n, 'r:id') ?? attr(n, 'r:link');
      if (!id || !gone.has(id)) return undefined;
      if (l === 'attachedTemplate' || l === 'hlinkClick' || l === 'hlinkHover') detach(n);
      else if (l === 'hyperlink') { if (n.name === 'w:hyperlink') unwrap(n); else detach(n); }
      else if (l === 'blip' && attr(n, 'r:embed')) n.attrs = dropAttr(n.attrs, 'r:link');
      else stuck = true;
      return undefined;
    }));
    if (!stuck) pkg.filterRels(part, (r) => !isPath(r));
    else pkg.set(rel, pkg.text(rel).replace(/\sTarget\s*=\s*("[^"]*"|'[^']*')/g, (m, v) => (isPath({ external: true, target: v.slice(1, -1) }) ? ' Target="NULL"' : m))); // what Office itself writes for a missing link
  }
}

/* ---------- Word ---------- */

const CHANGE = /^w:(r|p|sect|tbl|tc|tr|tblGrid|tblPrEx|numbering)(Pr)?Change$/;
const RANGE = /^w:(moveFrom|moveTo|customXml(Ins|Del|MoveFrom|MoveTo))Range(Start|End)$/;

function acceptChanges(t) {
  // Rows and paragraph marks first: their markers live in the properties, not around the content.
  for (const pr of find(t, 'w:trPr')) {
    if (child(pr, 'w:del')) { const row = pr.parent, tbl = row.parent; detach(row); if (!find(tbl, 'w:tr').length) detach(tbl); }
    else for (const c of pr.children.filter((x) => x.name === 'w:ins')) detach(c);
  }
  const merges = [];
  for (const p of find(t, 'w:p')) {
    const pr = child(p, 'w:pPr'), mark = pr && child(pr, 'w:rPr');
    if (!mark) continue;
    if (child(mark, 'w:del') || child(mark, 'w:moveFrom')) merges.push(p);
    for (const c of mark.children.filter((x) => /^w:(ins|del|moveFrom|moveTo)$/.test(x.name ?? ''))) detach(c);
  }
  walk(t, (n) => {
    if (n.name === 'w:del' || n.name === 'w:moveFrom' || CHANGE.test(n.name) || RANGE.test(n.name)) { detach(n); return false; }
    if (/^w:cell(Ins|Del|Merge)$/.test(n.name)) { detach(n); return false; }
    return undefined;
  });
  for (;;) { const w = [...find(t, 'w:ins'), ...find(t, 'w:moveTo')]; if (!w.length) break; for (const n of w) unwrap(n); }
  for (const p of merges) { // a deleted paragraph mark joins the paragraph to the next one
    const sib = p.parent.children, i = sib.indexOf(p), nextP = sib.slice(i + 1).find((x) => x.name), body = p.children.filter((c) => c.name && c.name !== 'w:pPr');
    if (nextP?.name === 'w:p') {
      const at = nextP.children.findIndex((c) => c.name === 'w:pPr') + 1;
      for (const b of body) b.parent = nextP;
      nextP.children.splice(at, 0, ...body);
      detach(p);
    } else if (!body.some((b) => find(b, 'w:t').length || find(b, 'w:drawing').length) && sib.filter((x) => x.name === 'w:p').length > 1) detach(p);
  }
}

export async function cleanWord(pkg, { keep }) {
  const main = pkg.main() ?? 'word/document.xml';
  const colouredPage = /<w:background\s/.test(pkg.text(main));
  for (const part of stories(pkg)) {
    edit(pkg, part, (t) => {
      if (!keep.has('tracked-changes')) acceptChanges(t);
      if (!keep.has('comments')) walk(t, (n) => {
        if (/^w:commentRange(Start|End)$/.test(n.name)) { detach(n); return false; }
        if (n.name === 'w:commentReference') { const r = n.parent; detach(n); if (r.name === 'w:r' && !r.children.some((c) => c.name && c.name !== 'w:rPr')) detach(r); return false; }
        return undefined;
      });
      walk(t, (n) => {
        if (n.name === 'w:r') {
          const pr = child(n, 'w:rPr'), v = pr && child(pr, 'w:vanish'), c = pr && child(pr, 'w:color');
          const field = n.children.some((x) => /^w:(fldChar|instrText)$/.test(x.name ?? ''));
          if (!keep.has('hidden-text') && v && !/^(0|false|off)$/i.test(attr(v, 'w:val') ?? '1') && !field) { detach(n); return false; }
          if (!keep.has('invisible-text') && c && /^f{6}$/i.test(attr(c, 'w:val') ?? '') && !child(pr, 'w:shd') && !child(pr, 'w:highlight') && !field) {
            let a = n.parent, boxed = false;
            for (; a; a = a.parent) { const l = local(a); if (/^(tbl|txbxContent)$/.test(l) || (l === 'p' && find(child(a, 'w:pPr') ?? { children: [] }, 'w:shd').length)) boxed = true; }
            if (!boxed && !colouredPage) { detach(n); return false; }
          }
        }
        if (n.attrs) n.attrs = dropAttr(n.attrs, 'w:rsid\\w*');
        return undefined;
      });
    });
  }
  if (pkg.has('word/settings.xml')) edit(pkg, 'word/settings.xml', (t) => walk(t, (n) => {
    if (n.name === 'w:rsids' || (n.name === 'w:trackRevisions' && !keep.has('tracked-changes')) || (n.name === 'w:docVars' && !keep.has('author'))) { detach(n); return false; }
    return undefined;
  }));
  if (!keep.has('comments')) pkg.filterRels(main, (r) => !/^(comments\w*|people)$/.test(r.type));
  sharedParts(pkg, keep, main);
  pkg.collect();
  return pkg.write();
}

/* ---------- PowerPoint ---------- */

export async function cleanSlides(pkg, { keep }) {
  const main = pkg.main() ?? 'ppt/presentation.xml', all = slideList(pkg);
  const shown = (s) => !/<p:sld\s[^>]*show\s*=\s*"(0|false)"/.test(pkg.text(s.path));
  const gone = keep.has('hidden-slides') || !all.some(shown) ? [] : all.filter((s) => !shown(s));
  if (gone.length) {
    const ids = new Set(gone.map((s) => s.id)), rids = new Set(gone.map((s) => s.rid)), paths = new Set(gone.map((s) => s.path));
    edit(pkg, main, (t) => walk(t, (n) => {
      if ((n.name === 'p:sldId' || n.name === 'p14:sldId') && ids.has(attr(n, 'id'))) { detach(n); return false; }
      if (n.name === 'p:sld' && rids.has(attr(n, 'r:id'))) { detach(n); return false; }
      return undefined;
    }));
    pkg.filterRels(main, (r) => !rids.has(r.id));
    for (const s of all) { // links that jump to a removed slide
      if (paths.has(s.path)) continue;
      const dead = new Set(pkg.rels(s.path).filter((r) => r.type === 'slide' && paths.has(r.path)).map((r) => r.id));
      if (!dead.size) continue;
      edit(pkg, s.path, (t) => walk(t, (n) => { if (/^a:hlink(Click|Hover|MouseOver)$/.test(n.name) && dead.has(attr(n, 'r:id'))) { detach(n); return false; } return undefined; }));
      pkg.filterRels(s.path, (r) => !dead.has(r.id));
    }
  }
  for (const s of slideList(pkg)) {
    pkg.filterRels(s.path, (r) => !(r.type === 'notesSlide' && !keep.has('speaker-notes')) && !(/comments$/i.test(r.type) && !keep.has('comments')));
    if (!keep.has('hidden-objects')) edit(pkg, s.path, (t) => walk(t, (n) => {
      if (!/^p:(sp|pic|graphicFrame|grpSp|cxnSp)$/.test(n.name)) return undefined;
      const nv = n.children.find((c) => /^p:nv/.test(c.name ?? '')), pr = nv && child(nv, 'p:cNvPr');
      if (pr && /^(1|true)$/.test(attr(pr, 'hidden') ?? '')) { detach(n); return false; }
      return undefined;
    }));
  }
  if (!keep.has('comments')) pkg.filterRels(main, (r) => !/^(commentAuthors|authors)$/.test(r.type));
  sharedParts(pkg, keep, main);
  pkg.collect();
  return pkg.write();
}

/* ---------- Excel ---------- */

const quoteName = (n) => n.replace(/''/g, "'");
/** References inside a formula as {sheet, c1, r1, c2, r2}. Text in quotes is skipped. */
export function references(formula, home) {
  const f = formula.replace(/"(?:[^"]|"")*"/g, '""'), out = [];
  const re = /(?:(?:'((?:[^']|'')+)'|([\p{L}_][\p{L}\p{N}_.]*(?::[\p{L}_][\p{L}\p{N}_.]*)?))!)?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+|#REF!)?/gu;
  for (const m of f.matchAll(re)) {
    if (!m[0]) continue;
    const sheet = m[1] ? quoteName(m[1]) : m[2];
    if (!sheet && !m[3]) continue;
    const [a, b = a] = (m[3] ?? 'A:XFD').replace(/\$/g, '').split(':');
    const c = (s) => { const l = /^[A-Z]+/.exec(s); return l ? colNum(l[0]) : null; }, r = (s) => { const d = /\d+$/.exec(s); return d ? +d[0] : null; };
    out.push({ sheet: sheet ?? home, c1: c(a) ?? 1, r1: r(a) ?? 1, c2: c(b) ?? 16384, r2: r(b) ?? 1048576 });
  }
  return out;
}

export async function cleanSheets(pkg, { keep }) {
  const m = sheetModel(pkg), { main } = m, wbText = pkg.text(main);
  const gone = keep.has('hidden-sheets') ? [] : m.sheets.filter((s) => s.state !== 'visible');
  const goneNames = new Set(gone.map((s) => s.name.toLowerCase())), stay = m.sheets.filter((s) => !gone.includes(s) && s.path);
  const cellsOff = !keep.has('hidden-cells'), fakeOff = !keep.has('disguised-cells'), linksOff = !keep.has('linked-workbook');

  // 1. Which cells are emptied, per sheet
  const plan = new Map();
  for (const s of stay) {
    const heads = pkg.rels(s.path).filter((r) => r.type === 'table').map((r) => { const t = pkg.text(r.path), ref = references(attr(/<(?:\w+:)?table\s([^>]*)>/.exec(t)?.[1] ?? '', 'ref') ?? '', '')[0]; return ref && attr(/<(?:\w+:)?table\s([^>]*)>/.exec(t)[1], 'headerRowCount') !== '0' ? ref : null; }).filter(Boolean);
    const isHead = (c) => heads.some((h) => c.row === h.r1 && c.col >= h.c1 && c.col <= h.c2); // Excel repairs a file whose table headings are gone
    const kill = new Set();
    if (s.state === 'visible') for (const c of s.cells()) {
      if (c.value === '' && !c.formula) continue;
      const hid = cellsOff && s.isHidden(c), fake = fakeOff && !s.isHidden(c) && c.value !== '' && (m.styles.onlyFormat(c.style) || (m.styles.invisible(c.style) && !m.tinted(s)));
      if ((hid || fake) && !isHead(c)) kill.add(c.ref);
    }
    plan.set(s.name.toLowerCase(), kill);
  }
  const lostBox = new Map([...plan].filter(([, k]) => k.size).map(([n, k]) => [n, [...k].map((r) => ({ c: colNum(r.replace(/\d+/g, '')), r: +r.replace(/\D+/g, '') }))]));
  const names = new Map([...wbText.matchAll(/<(?:\w+:)?definedName\s([^>]*)>([^<]*)</g)].map((d) => [(attr(d[1], 'name') ?? '').toLowerCase(), d[2]]));
  const touches = (formula, home, depth = 0) => {
    if (linksOff && /\[\d+\]/.test(formula)) return true;
    for (const r of references(formula, home)) {
      const k = r.sheet.toLowerCase();
      if (goneNames.has(k)) return true;
      if (k.includes(':') && (gone.length || lostBox.size)) return true; // 3D range across sheets
      if (lostBox.get(k)?.some((x) => x.c >= r.c1 && x.c <= r.c2 && x.r >= r.r1 && x.r <= r.r2)) return true;
    }
    if (/\w\[/.test(formula) && lostBox.size) return true; // table reference
    if (depth < 5) for (const w of formula.replace(/"(?:[^"]|"")*"/g, '').matchAll(/[\p{L}_\\][\p{L}\p{N}_.\\]*/gu)) { const d = names.get(w[0].toLowerCase()); if (d && touches(d, home, depth + 1)) return true; }
    return false;
  };

  // 2. Rewrite the sheets that stay
  for (const s of stay) {
    const kill = plan.get(s.name.toLowerCase());
    let x = pkg.text(s.path);
    const frozen = new Set();
    for (const f of x.matchAll(/<(?:\w+:)?f(\s[^>]*)?>([^<]*)</g)) if (attr(f[1] ?? '', 't') === 'shared' && f[2] && touches(f[2], s.name)) frozen.add(attr(f[1], 'si'));
    // Copies of a shared formula look at neighbouring cells, so if the sheet lost any, freeze those groups too
    if (kill.size || lostBox.size) for (const f of x.matchAll(/<(?:\w+:)?f(\s[^>]*)?>([^<]*)</g)) if (attr(f[1] ?? '', 't') === 'shared' && f[2] && (kill.size || references(f[2], s.name).some((r) => lostBox.has(r.sheet.toLowerCase())))) frozen.add(attr(f[1], 'si'));
    let row = 0;
    x = x.replace(ROW, (all, ns, ra, body) => {
      row = +(attr(ra ?? '', 'r') ?? row + 1);
      if (!body) return all;
      let col = 0;
      const next = body.replace(CELL, (cell, cns, ca, cb) => {
        const a = ca ?? '', ref = attr(a, 'r');
        col = ref ? colNum(ref.replace(/\d+/g, '').toUpperCase()) : col + 1;
        const id = ref ?? `${colName(col)}${row}`;
        if (kill.has(id)) return `<${cns}c${dropAttr(a, 't|cm|vm')}/>`;
        if (!cb) return cell;
        const f = /<(?:\w+:)?f(\s[^>]*?)?(?:\/>|>([^<]*)<\/(?:\w+:)?f>)/.exec(cb);
        if (!f) return cell;
        const shared = attr(f[1] ?? '', 't') === 'shared' ? attr(f[1], 'si') : null;
        if ((shared !== null && frozen.has(shared)) || (f[2] && touches(f[2], s.name))) return `<${cns}c${dropAttr(a, 'cm')}>${cb.replace(f[0], '')}</${cns}c>`;
        return cell;
      });
      return `<${ns}row${ra ?? ''}>${next}</${ns}row>`;
    });
    if (!keep.has('comments')) {
      const vml = pkg.rels(s.path).find((r) => r.type === 'vmlDrawing' && x.includes(`legacyDrawing r:id="${r.id}"`));
      if (vml && pkg.has(vml.path)) {
        const v = pkg.text(vml.path).replace(/<v:shape\s[\s\S]*?<\/v:shape>/g, (sh) => (/ObjectType\s*=\s*"Note"/.test(sh) ? '' : sh));
        if (/<v:shape\s/.test(v)) pkg.set(vml.path, v);
        else { x = x.replace(new RegExp(`<(?:\\w+:)?legacyDrawing\\s[^>]*r:id="${vml.id}"[^>]*/>`), ''); pkg.filterRels(s.path, (r) => r.id !== vml.id); }
      }
      pkg.filterRels(s.path, (r) => !/^(comments|threadedComment)$/.test(r.type));
    }
    pkg.set(s.path, x);
  }

  if (!keep.has('printer')) for (const rel of pkg.names(/\.rels$/)) {
    const part = rel.replace(/_rels\/([^/]*)\.rels$/, '$1'), ids = new Set(pkg.rels(part).filter((r) => r.type === 'printerSettings').map((r) => r.id));
    if (!ids.size || !pkg.has(part)) continue;
    pkg.set(part, pkg.text(part).replace(/<((?:\w+:)?)pageSetup(\s[^>]*?)(\/?)>/g, (al, ns, a, z) => (ids.has(attr(a, 'r:id')) ? `<${ns}pageSetup${dropAttr(a, 'r:id')}${z}>` : al)));
    pkg.filterRels(part, (r) => r.type !== 'printerSettings');
  }

  // 3. Workbook: sheet list, names, links, pivot sources
  let wb = wbText;
  if (gone.length) {
    const index = m.sheets.map((s) => (gone.includes(s) ? -1 : 0));
    let k = 0;
    for (let i = 0; i < index.length; i++) if (index[i] === 0) index[i] = k++;
    const rids = new Set(gone.map((s) => s.rid));
    wb = wb.replace(/<(?:\w+:)?sheet\s([^>]*?)\/?>(?:<\/(?:\w+:)?sheet>)?/g, (al, a) => (goneNames.has((attr(a, 'name') ?? '').toLowerCase()) ? '' : al));
    wb = wb.replace(/<((?:\w+:)?)definedName\s([^>]*)>([^<]*)<\/\1definedName>/g, (al, ns, a, body) => {
      const id = attr(a, 'localSheetId');
      if (id !== undefined && index[+id] === -1) return '';
      if (references(body, '').some((r) => goneNames.has(r.sheet.toLowerCase()))) return '';
      return id !== undefined ? al.replace(/localSheetId\s*=\s*"\d+"/, `localSheetId="${index[+id]}"`) : al;
    });
    wb = wb.replace(/(<(?:\w+:)?workbookView\s[^>]*)/g, (al) => dropAttr(al, 'activeTab|firstSheet'));
    pkg.filterRels(main, (r) => !rids.has(r.id));
  }
  if (linksOff && pkg.rels(main).some((r) => r.type === 'externalLink')) {
    wb = wb.replace(/<((?:\w+:)?)externalReferences>[\s\S]*?<\/\1externalReferences>/, '').replace(/<((?:\w+:)?)definedName\s[^>]*>[^<]*\[\d+\][^<]*<\/\1definedName>/g, '');
    pkg.filterRels(main, (r) => r.type !== 'externalLink');
  }
  wb = wb.replace(/<((?:\w+:)?)definedNames>\s*<\/\1definedNames>/, '');

  // 4. Charts that drew from cells we removed keep their numbers as fixed values
  for (const p of pkg.names(/charts\/chart\w*\.xml$/)) {
    edit(pkg, p, (t) => walk(t, (n) => {
      if (n.name !== 'c:numRef' && n.name !== 'c:strRef' && n.name !== 'c:multiLvlStrRef') return undefined;
      const f = child(n, 'c:f'), txt = f ? f.children.map((c) => c.text ?? '').join('').replace(/&apos;/g, "'").replace(/&amp;/g, '&') : '';
      if (!touches(txt, '')) return false;
      let cache = n.children.find((c) => /Cache$/.test(c.name ?? ''));
      if (!cache && n.name !== 'c:multiLvlStrRef') { // some programs save no numbers in the chart, so read them from the sheet
        const pts = [];
        let code = '';
        for (const r of references(txt, '')) {
          const s = m.sheets.find((q) => q.path && q.name.toLowerCase() === r.sheet.toLowerCase());
          if (!s) continue;
          const at = new Map(s.cells().map((c) => [`${c.row}|${c.col}`, c.value]));
          code ||= m.styles.code(s.cells().find((c) => c.row === r.r1 && c.col === r.c1)?.style ?? 0);
          for (let y = r.r1; y <= Math.min(r.r2, r.r1 + 2000); y++) for (let q = r.c1; q <= Math.min(r.c2, r.c1 + 200); q++) pts.push(at.get(`${y}|${q}`) ?? '');
        }
        if (!pts.length) { detach(n); return false; }
        const el = parseXml(`<x>${n.name === 'c:numRef' ? `<c:formatCode>${escapeXml(code)}</c:formatCode>` : ''}<c:ptCount val="${pts.length}"/>${pts.map((v, i) => (v === '' ? '' : `<c:pt idx="${i}"><c:v>${escapeXml(v)}</c:v></c:pt>`)).join('')}</x>`).children[0];
        cache = el;
      }
      if (!cache) { detach(n); return false; }
      if (n.name === 'c:multiLvlStrRef') { detach(f); return false; }
      if (n.parent.name === 'c:tx') { const v = find(cache, 'c:v')[0]; if (v) { v.parent = n.parent; n.parent.children = [v]; } return false; }
      cache.name = n.name === 'c:numRef' ? 'c:numLit' : 'c:strLit'; cache.parent = n.parent;
      n.parent.children[n.parent.children.indexOf(n)] = cache;
      return false;
    }));
  }

  // 5. Pivot caches: drop the copied rows, and the value lists of fields the table does not show
  if (!keep.has('pivot-data')) {
    const live = new Set(stay.flatMap((s) => pkg.rels(s.path).filter((r) => r.type === 'pivotTable').map((r) => r.path)));
    const cacheOf = (p) => pkg.rels(p).find((r) => r.type === 'pivotCacheDefinition')?.path;
    const shown = new Set(m.sheets.filter((s) => s.state === 'visible').map((s) => s.name));
    for (const r of pkg.rels(main).filter((q) => q.type === 'pivotCacheDefinition')) {
      const tables = [...live].filter((p) => cacheOf(p) === r.path);
      if (!tables.length) { wb = wb.replace(new RegExp(`<(?:\\w+:)?pivotCache\\s[^>]*r:id="${r.id}"[^>]*/>`), ''); pkg.filterRels(main, (q) => q.id !== r.id); continue; }
      const x = pkg.text(r.path), src = attr(/<(?:\w+:)?worksheetSource\s([^>]*)>/.exec(x)?.[1] ?? '', 'sheet');
      if (src && shown.has(src) && !lostBox.has(src.toLowerCase())) continue;
      const used = new Set();
      for (const p of tables) [...pkg.text(p).matchAll(/<((?:\w+:)?)pivotField(\s[^>]*?)?(\/>|>)/g)].forEach((f, i) => { if (/axis\s*=/.test(f[2] ?? '')) used.add(i); });
      edit(pkg, r.path, (t) => {
        const def = t.children.find((c) => local(c) === 'pivotCacheDefinition');
        def.attrs = `${dropAttr(def.attrs, 'r:id|saveData|refreshOnLoad|refreshedBy|refreshedDate|recordCount')} saveData="0"`;
        const fields = [];
        walk(def, (n) => { if (local(n) === 'cacheField') { fields.push(n); return false; } return undefined; });
        fields.forEach((f, i) => { if (!used.has(i)) for (const c of f.children) if (local(c) === 'sharedItems') { c.attrs = ''; c.children = []; } });
      });
      pkg.filterRels(r.path, (q) => q.type !== 'pivotCacheRecords');
    }
    wb = wb.replace(/<((?:\w+:)?)pivotCaches>\s*<\/\1pivotCaches>/, '');
  }
  if (!keep.has('author')) wb = wb.replace(/<x15ac:absPath\s[^>]*\/>/g, '').replace(/<mc:AlternateContent[^>]*>\s*<mc:Choice[^>]*>\s*<\/mc:Choice>\s*<\/mc:AlternateContent>/g, '');
  pkg.set(main, wb);
  if (!keep.has('comments')) pkg.filterRels(main, (r) => r.type !== 'person');
  pkg.filterRels(main, (r) => r.type !== 'calcChain'); // Excel rebuilds this list by itself
  sharedParts(pkg, keep, main);
  pkg.collect();

  // 6. Clear text that no cell points to any more
  if (!keep.has('leftover-strings') && pkg.has(m.sst)) {
    const used = new Set();
    for (const s of stay) for (const r of pkg.text(s.path).matchAll(ROW)) for (const c of (r[3] ?? '').matchAll(CELL)) if (attr(c[2] ?? '', 't') === 's') { const v = /<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)</.exec(c[3] ?? ''); if (v) used.add(+v[1]); }
    let i = 0;
    pkg.set(m.sst, pkg.text(m.sst).replace(/<((?:\w+:)?)si(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/\1si>)/g, (al, ns) => (used.has(i++) ? al : `<${ns}si><${ns}t/></${ns}si>`)));
  }
  return pkg.write();
}
