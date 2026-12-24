// Phone videos (MP4, MOV, M4A) store where and when they were filmed. We blank those boxes in place, so nothing is re-encoded.
import { view, latin1, utf8, startsWith, snippet } from './bytes.js';
import { locationEvidence } from './image.js';

export const isVideo = (b) => startsWith(b, 'ftyp', 4) || startsWith(b, 'moov', 4) || startsWith(b, 'wide', 4) || startsWith(b, 'mdat', 4);

function boxes(b, s, e) {
  const v = view(b), out = [];
  for (let p = s; p + 8 <= e;) {
    let n = v.getUint32(p), h = 8;
    if (n === 1 && p + 16 <= e) { n = Number(v.getBigUint64(p + 8)); h = 16; }
    if (n === 0) n = e - p;
    if (n < h || p + n > e) break;
    out.push({ type: latin1(b, p + 4, p + 8), at: p, s: p + h, e: p + n });
    p += n;
  }
  return out;
}
const iso6709 = (t) => { const m = /([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(t); return m ? { lat: +m[1], lon: +m[2] } : null; };

function survey(b) {
  const found = { drop: [], times: [], gps: null, info: [], track: false };
  const v = view(b);
  const meta = (x) => { // Apple key/value metadata
    let s = x.s;
    if (v.getUint32(s) === 0) s += 4;
    const kids = boxes(b, s, x.e), keys = kids.find((k) => k.type === 'keys'), ilst = kids.find((k) => k.type === 'ilst'), names = [];
    if (keys) for (let p = keys.s + 8; p + 8 <= keys.e;) { const n = v.getUint32(p); if (n < 8) break; names.push(utf8(b.subarray(p + 8, p + n))); p += n; }
    for (const it of ilst ? boxes(b, ilst.s, ilst.e) : []) {
      const key = names[v.getUint32(it.at + 4) - 1] ?? it.type, d = boxes(b, it.s, it.e).find((k) => k.type === 'data');
      if (d) value(key, utf8(b.subarray(d.s + 8, Math.min(d.e, d.s + 600))));
    }
  };
  const value = (key, t) => {
    t = t.replace(/\0/g, '').trim();
    if (!t || /\ufffd/.test(t)) return;
    if (/location\.ISO6709|xyz/.test(key)) { found.gps ??= iso6709(t); return; }
    const label = /\.make$|\u00a9mak/.test(key) ? 'Make' : /\.model$|\u00a9mod/.test(key) ? 'Device' : /creationdate|\u00a9day/.test(key) ? 'Filmed' : /software$|\u00a9swr/.test(key) ? 'Software' : /artist|author|\u00a9ART|\u00a9aut/i.test(key) ? 'Author' : /comment|\u00a9cmt/.test(key) ? 'Comment' : /title|\u00a9nam/.test(key) ? 'Title' : null;
    if (label) found.info.push({ text: snippet(t), where: label });
  };
  const udta = (x) => {
    for (const k of boxes(b, x.s, x.e)) {
      if (k.type === 'meta') meta(k);
      else if (k.type.charCodeAt(0) === 0xa9 && k.e - k.s > 4) value(k.type, utf8(b.subarray(k.s + 4, Math.min(k.e, k.s + 400))));
    }
  };
  const go = (s, e, depth) => {
    for (const x of boxes(b, s, e)) {
      if (x.type === 'udta') { udta(x); found.drop.push(x); }
      else if (x.type === 'meta' && depth) { meta(x); found.drop.push(x); }
      else if (['mvhd', 'tkhd', 'mdhd'].includes(x.type)) found.times.push(x);
      else if (x.type === 'stsd' && x.e - x.s > 16 && /gpmd|camm/.test(latin1(b, x.s + 8, x.s + 16))) found.track = true;
      else if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(x.type) && depth < 8) go(x.s, x.e, depth + 1);
    }
  };
  go(0, b.length, 0);
  const t = found.times[0];
  if (t) { const sec = b[t.s] ? Number(v.getBigUint64(t.s + 4)) : v.getUint32(t.s + 4), ms = (sec - 2082844800) * 1000; if (ms > 9e11 && ms < 4e12) found.created = new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; }
  return found;
}

export function scanVideo(b, ctx) {
  const f = survey(b);
  if (f.gps && (f.gps.lat || f.gps.lon)) ctx.add('location', [locationEvidence(f.gps)]);
  if (f.track) ctx.add('gps-track', [{ text: 'Second-by-second movement data from the camera' }]);
  const who = f.info.filter((i) => ['Author', 'Comment', 'Title'].includes(i.where)), cam = f.info.filter((i) => !who.includes(i));
  if (who.length) ctx.add('author', who);
  if (f.created && !cam.some((c) => c.where === 'Filmed')) cam.push({ text: f.created, where: 'Filmed' });
  if (cam.length) ctx.add('camera', cam);
}

export function cleanVideo(b) {
  const out = b.slice(), f = survey(b);
  for (const x of f.drop) { out.set([0x66, 0x72, 0x65, 0x65], x.at + 4); out.fill(0, x.s, x.e); }
  for (const x of f.times) out.fill(0, x.s + 4, x.s + (b[x.s] ? 20 : 12));
  return out;
}
