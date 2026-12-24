// Decides which letters on a page a reader cannot see, and why.

const same = (a, b, t = 0.06) => a && b && Math.abs(a[0] - b[0]) < t && Math.abs(a[1] - b[1]) < t && Math.abs(a[2] - b[2]) < t;
const WHITE = [1, 1, 1];

const overlap = (g, p) => {
  const w = Math.min(g.x1, p.x1) - Math.max(g.x0, p.x0), h = Math.min(g.y1, p.y1) - Math.max(g.y0, p.y0);
  const area = (g.x1 - g.x0) * (g.y1 - g.y0);
  return w > 0 && h > 0 && area > 0 ? (w * h) / area : 0;
};

/** Marks each glyph with `why`: covered | camouflaged | cropped | layer | invisible | behind-image, or leaves it visible. */
export function judge(page) {
  const { glyphs, paints, crop } = page;
  const bigImage = paints.some((p) => p.kind === 'image' && (p.x1 - p.x0) * (p.y1 - p.y0) > page.area * 0.5);
  for (const g of glyphs) {
    if (g.blank || g.annot) continue;
    if (g.layer) { g.why = 'layer'; continue; }
    if (g.cx < crop[0] - 1 || g.cx > crop[2] + 1 || g.cy < crop[1] - 1 || g.cy > crop[3] + 1) {
      const m = page.media;
      if (g.cx >= m[0] && g.cx <= m[2] && g.cy >= m[1] && g.cy <= m[3]) g.why = 'cropped';
      else g.gone = true; // beyond the sheet itself
      continue;
    }
    if (g.tr === 3 || g.alpha < 0.02) { // normal for scans, where the picture shows the same words
      const overPicture = bigImage || paints.some((p) => p.kind === 'image' && g.cx > p.x0 && g.cx < p.x1 && g.cy > p.y0 && g.cy < p.y1);
      g.why = overPicture ? 'ocr' : 'invisible';
      continue;
    }
    if (g.cx < g.clip[0] || g.cx > g.clip[2] || g.cy < g.clip[1] || g.cy > g.clip[3]) { g.gone = true; continue; }
    if (g.tr > 3) continue; // letters used as a stencil: what shows through them is the point
    let i = paints.length - 1, unclear = false;
    for (; i >= 0; i--) {
      const p = paints[i];
      if (g.cx < p.x0 || g.cx > p.x1 || g.cy < p.y0 || g.cy > p.y1 || p.layer) continue;
      if (p.seq > g.seq) {
        if (!p.color) unclear = true; // a gradient or picture blended over it: no way to be sure
        if (!p.opaque || !p.exact || overlap(g, p) < 0.7) continue;
        if (p.kind === 'shade') continue;
        const large = (p.x1 - p.x0) * (p.y1 - p.y0) > page.area * 0.5;
        if (p.kind === 'image') g.why = large ? 'ocr' : 'covered';
        else g.why = 'covered';
        g.by = p;
        break;
      }
      if (p.opaque && p.exact && p.color && g.tr === 0 && !g.drawn && !unclear) { if (same(p.color, g.color)) { g.why = 'camouflaged'; g.by = p; } } // text the same colour as the box behind it
      break; // something else is behind it, so assume it can be read
    }
    if (i < 0 && g.tr === 0 && !g.drawn && !unclear && same(g.color, WHITE, 0.02)) g.why = 'camouflaged';
  }
  // Text drawn twice, once under a box and once on top, is not a leak.
  const seen = new Set(), cell = (x, y, c) => `${Math.round(x / 3)}|${Math.round(y / 3)}|${c}`;
  for (const g of glyphs) if (!g.why && !g.blank && !g.gone) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) seen.add(`${Math.round(g.cx / 3) + dx}|${Math.round(g.cy / 3) + dy}|${g.ch}`);
  for (const g of glyphs) if (g.why && g.why !== 'ocr' && seen.has(cell(g.cx, g.cy, g.ch))) g.why = undefined;
}

/** Join glyphs into readable runs, splitting on jumps and on changes of cover. */
export function runs(glyphs, pick) {
  const out = [];
  let cur = null, last = null;
  for (const g of glyphs) {
    if (g.annot) continue;
    if (g.blank && cur && last && (pick(last) || last.blank)) { if (!cur.text.endsWith(' ')) cur.text += ' '; last = g; continue; }
    if (!pick(g)) { if (!g.blank) { cur = null; } last = g; continue; }
    const jump = last && (g.dir ? Math.abs(g.cy - last.cy) > g.size * 0.6 : Math.abs(g.cx - last.cx) > g.size * 0.6);
    const gap = last && (g.dir ? Math.abs(g.x0 - last.x1) : Math.min(Math.abs(g.y0 - last.y1), Math.abs(last.y0 - g.y1)));
    if (!cur) { cur = { text: '', glyphs: [], by: g.by }; out.push(cur); }
    else if (cur.by !== g.by && !(jump === false && gap < g.size)) { cur = { text: '', glyphs: [], by: g.by }; out.push(cur); }
    else if ((jump || gap > g.size * 0.18) && !cur.text.endsWith(' ')) cur.text += ' ';
    cur.text += g.ch || '\u25af';
    cur.glyphs.push(g);
    last = g;
  }
  return out.map((r) => ({ ...r, text: r.text.replace(/\s+/g, ' ').trim() }));
}

/** Dark boxes drawn over pictures or scans, sorted by whether the picture below still shows something. */
export function boxedScans(page, look) {
  const { paints, glyphs } = page, out = [], size = (p) => (p.x1 - p.x0) * (p.y1 - p.y0);
  const scans = paints.filter((p) => p.kind === 'image' && p.stream && size(p) > page.area * 0.1);
  if (!scans.length) return out;
  for (const p of paints) {
    if (p.kind !== 'fill' || !p.opaque || !p.exact || !p.color || p.layer) continue;
    const w = p.x1 - p.x0, h = p.y1 - p.y0;
    if (w < 14 || h < 5 || w * h > page.area * 0.4 || Math.max(...p.color) > 0.15) continue;
    const under = scans.findLast((c) => c.seq < p.seq && p.x0 >= c.x0 - 1 && p.x1 <= c.x1 + 1 && p.y0 >= c.y0 - 1 && p.y1 <= c.y1 + 1 && w * h < size(c) * 0.6);
    if (!under) continue;
    if (glyphs.some((g) => !g.blank && g.seq > p.seq && !g.why && g.cx > p.x0 && g.cx < p.x1 && g.cy > p.y0 && g.cy < p.y1)) continue;
    const state = look(under, p);
    if (state !== 'blank') out.push({ ...p, sure: state === 'content' });
  }
  return out;
}
