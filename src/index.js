// spillcheck: what is this file giving away?
import { indexOf, latin1, startsWith } from './bytes.js';
import { Zip } from './zip.js';
import { TooBig, limited } from './inflate.js';
import { Package } from './package.js';
import { RULES, LEVELS, REASONS } from './rules.js';
import { imageType, scanImage, cleanImage } from './image.js';
import { isVideo, scanVideo, cleanVideo } from './video.js';
import { scanPdf } from './pdf/scan.js';
import { scanWord, scanSlides, scanSheets } from './office.js';
import { cleanWord, cleanSlides, cleanSheets } from './office-clean.js';
import { cleanPdf } from './pdf/clean.js';

export { RULES, LEVELS, REASONS };
export const EXTENSIONS = ['docx', 'docm', 'dotx', 'xlsx', 'xlsm', 'xltx', 'pptx', 'pptm', 'ppsx', 'pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'avif', 'svg', 'mp4', 'mov', 'm4v', 'm4a', 'zip'];

const SECRET = /(^|\/)(\.git\/config|\.env(\.\w+)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]+\.(pem|key|pfx|p12|kdbx|ovpn)|\.npmrc|\.netrc|\.htpasswd|\.aws\/credentials|wp-config\.php|\.bash_history|\.zsh_history)$/i;
const JUNK = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\._[^/]+|~\$[^/]+)$|^__MACOSX\//i;
const isGit = (n) => /(^|\/)\.git\//.test(n);
const SAMPLE = /\.env\.(example|sample|template|dist)$/i;

export function detect(b) {
  if (indexOf(b, '%PDF-', 0, Math.min(b.length, 1024)) >= 0) return 'pdf';
  const img = imageType(b);
  if (img) return img;
  if (startsWith(b, '\xd0\xcf\x11\xe0')) return 'old';
  if (startsWith(b, 'PK\x03\x04') || startsWith(b, 'PK\x05\x06')) {
    const z = Zip.read(b);
    if (z.has('mimetype') && /opendocument/.test(latin1(z.get('mimetype')))) return 'odf';
    if (!z.has('[Content_Types].xml')) return 'zip';
    const main = new Package(b).main() ?? '';
    if (/\.bin$/.test(main)) return 'xlsb';
    return /^\/?word\//.test(main) ? 'docx' : /^\/?xl\//.test(main) ? 'xlsx' : /^\/?ppt\//.test(main) ? 'pptx' : main ? null : 'zip';
  }
  return isVideo(b) ? 'mp4' : null;
}

class Context {
  constructor(opts) { this.map = new Map(); this.budget = opts.budget; this.depth = opts.depth ?? 0; this.prefix = ''; this.warnings = []; }
  add(id, evidence, count) {
    const f = this.map.get(id) ?? { id, level: RULES[id].level, fix: RULES[id].fix, count: 0, evidence: [] };
    for (const e of evidence) {
      const item = { ...e };
      for (const k of ['where', 'who', 'note']) if (!item[k]) delete item[k];
      if (this.prefix) item.where = item.where ? `${this.prefix}, ${item.where}` : this.prefix;
      f.evidence.push(item);
    }
    f.count += count ?? evidence.length;
    this.map.set(id, f);
  }
  cannot(reason) { this.blocked = reason; }
  partial(msg) { this.warnings.push(msg); }
  nested(bytes, where, fn) { const old = this.prefix; this.prefix = old ? `${old}, ${where}` : where; try { fn(bytes, this); } catch (e) { if (e instanceof TooBig) this.partial(`${where} is too large to check`); /* one bad picture must not stop the rest */ } this.prefix = old; }
}

const SCANNERS = {
  pdf: scanPdf, mp4: scanVideo,
  docx: (b, c) => scanWord(new Package(b), c), xlsx: (b, c) => scanSheets(new Package(b), c), pptx: (b, c) => scanSlides(new Package(b), c),
  zip: (b, c) => {
    const z = Zip.read(b), secret = [], junk = [], unchecked = [];
    let known = 0, other = 0;
    const git = z.names().filter(isGit).length;
    if (git) secret.push({ text: `.git folder with the full project history, ${git} files` });
    for (const n of z.names()) {
      if (n.endsWith('/') || isGit(n)) continue;
      if (SECRET.test(n) && !SAMPLE.test(n)) { secret.push({ text: n }); continue; }
      if (JUNK.test(n)) { junk.push({ text: n }); continue; }
      if (c.depth >= 2) continue;
      const inner = scan(z.get(n), { depth: c.depth + 1 });
      if (inner.status !== 'blocked') known++;
      else if (inner.reason === 'unknown') other++;
      else unchecked.push(n);
      for (const w of inner.warnings) c.partial(`${n}: ${w}`);
      for (const f of inner.findings) c.add(f.id, f.evidence.map((e) => ({ ...e, where: e.where ? `${n}, ${e.where}` : n })), f.count);
    }
    if (secret.length) c.add('secret-files', secret);
    if (junk.length) c.add('junk', junk);
    if (!known && !unchecked.length && !secret.length && !junk.length) return c.cannot('unknown');
    if (other) c.partial(`${other} file${other > 1 ? 's' : ''} inside ${other > 1 ? 'are' : 'is'} of a type this tool does not check`);
    if (unchecked.length) c.partial(`Could not be checked: ${unchecked.slice(0, 5).join(', ')}${unchecked.length > 5 ? ` and ${unchecked.length - 5} more` : ''}`);
    return undefined;
  },
};

/**
 * Check one file.
 * @param {Uint8Array} bytes
 * @returns {{status:'clean'|'notes'|'spilling'|'blocked', type:string|null, findings:Array, warnings:string[], reason?:string}}
 */
export function scan(bytes, opts = {}) {
  return opts.depth ? check(bytes, opts) : limited(() => check(bytes, opts));
}
function check(bytes, opts) {
  const ctx = new Context(opts);
  let type = null;
  try {
    type = detect(bytes);
    if (type === 'old' || type === 'odf' || type === 'xlsb') ctx.cannot(type);
    else if (!type) ctx.cannot('unknown');
    else (SCANNERS[type] ?? scanImage)(bytes, ctx);
  } catch (e) {
    ctx.cannot(e instanceof TooBig || /call stack/.test(e.message) ? 'big' : /password/.test(e.message) ? 'locked' : 'damaged');
    if (opts.debug) throw e;
  }
  const order = Object.keys(RULES);
  const findings = [...ctx.map.values()].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || order.indexOf(a.id) - order.indexOf(b.id));
  const status = ctx.blocked ? 'blocked' : findings.some((f) => f.level === 'spill') ? 'spilling' : findings.length ? 'notes' : 'clean';
  return { status, type, findings: ctx.blocked ? [] : findings, warnings: ctx.warnings, ...(ctx.blocked ? { reason: ctx.blocked, message: REASONS[ctx.blocked] } : {}) };
}

async function cleanZip(b, opts) {
  const z = Zip.read(b);
  for (const n of z.names()) {
    if (n.endsWith('/')) continue;
    if ((!opts.keep.has('secret-files') && ((SECRET.test(n) && !SAMPLE.test(n)) || isGit(n))) || (!opts.keep.has('junk') && JUNK.test(n))) { z.remove(n); continue; }
    if ((opts.depth ?? 0) >= 2) continue;
    const data = z.get(n), type = safeType(data);
    if (type && (CLEANERS[type] || imageType(data))) { try { z.set(n, await cleanBytes(data, type, { ...opts, depth: (opts.depth ?? 0) + 1 })); } catch { /* keep the original, the re-check will report it */ } }
  }
  return z.write();
}
const safeType = (b) => { try { return detect(b); } catch { return null; } };

const CLEANERS = {
  pdf: cleanPdf, mp4: async (b) => cleanVideo(b), zip: cleanZip,
  docx: (b, o) => cleanWord(new Package(b), o), xlsx: (b, o) => cleanSheets(new Package(b), o), pptx: (b, o) => cleanSlides(new Package(b), o),
};
const cleanBytes = (b, type, opts) => (CLEANERS[type] ?? (async (x) => cleanImage(x)))(b, opts);

/**
 * Make a clean copy, then check that copy again.
 * @param {Uint8Array} bytes
 * @param {{keep?: string[]}} opts finding ids to leave alone
 * @returns {Promise<{bytes: Uint8Array, before: object, after: object, removed: string[], left: string[]}>}
 */
export async function clean(bytes, opts = {}) {
  const before = scan(bytes, opts);
  if (before.status === 'blocked') throw new Error(before.message);
  const out = await cleanBytes(bytes, before.type, { keep: new Set(opts.keep ?? []) });
  const after = scan(out, opts), left = after.findings.map((f) => f.id);
  if (after.status === 'blocked') throw new Error('The clean copy could not be verified, so it was thrown away');
  return { bytes: out, before, after, removed: before.findings.map((f) => f.id).filter((id) => !left.includes(id)), left };
}
