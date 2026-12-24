#!/usr/bin/env node
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { scan, clean, RULES, LEVELS, EXTENSIONS } from '../src/index.js';

const HELP = `spillcheck: see what your file is giving away before you send it

  spillcheck <files or folders>            check
  spillcheck <files or folders> --clean    check, then write clean copies next to the originals

  --out <folder>      put clean copies in this folder
  --keep <ids>        leave these findings in the clean copy, for example --keep comments,author
  --fail-on <level>   exit with 1 at this level: spill (default), trace, note or never
  --hush              do not print the recovered text, only where it is (good for build logs)
  --json              machine-readable output
  --list              show every finding id
  --version, --help

Exit codes: 0 nothing hidden, 1 something found, 2 a file could not be checked.
Everything runs on this computer. Nothing is uploaded.`;

const args = process.argv.slice(2), opt = { keep: [], failOn: 'spill' }, paths = [];
const die = (m) => { console.error(m); process.exit(2); };
for (let i = 0; i < args.length; i++) {
  const a = args[i], value = () => args[++i] ?? die(`${a} needs a value`);
  if (a === '--help' || a === '-h') { console.log(HELP); process.exit(0); }
  else if (a === '--version' || a === '-v') { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version); process.exit(0); }
  else if (a === '--list') { for (const [id, r] of Object.entries(RULES)) console.log(`${id.padEnd(22)}${r.level.padEnd(8)}${r.title}`); process.exit(0); }
  else if (a === '--clean') opt.clean = true;
  else if (a === '--out') opt.out = value();
  else if (a === '--keep') opt.keep = value().split(',').map((x) => x.trim()).filter(Boolean);
  else if (a === '--fail-on') opt.failOn = value();
  else if (a === '--hush') opt.hush = true;
  else if (a === '--json') opt.json = true;
  else if (a.startsWith('-') && a !== '-') die(`Unknown option ${a}. Try --help`);
  else paths.push(a);
}
if (!paths.length) { console.log(HELP); process.exit(2); }
if (![...LEVELS, 'never'].includes(opt.failOn)) die('--fail-on takes spill, trace, note or never');
for (const k of opt.keep) if (!RULES[k]) die(`There is no finding called "${k}". Run spillcheck --list`);

// File names and recovered text come from other people. Left as they are, control characters can rewrite the
// terminal, and a line starting with :: is a command in a GitHub build log.
const plain = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ');
const data = (s) => plain(s).replace(/%/g, '%25'), prop = (s) => data(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

const OLD = ['doc', 'xls', 'ppt', 'xlsb', 'odt', 'ods', 'odp'], SKIP = new Set(['node_modules', '.git']);
const files = [];
const walk = (p, top) => {
  let s;
  try { s = statSync(p); } catch { die(`No such file: ${p}`); }
  if (s.isDirectory()) {
    let names;
    try { names = readdirSync(p).sort(); } catch { if (top) die(`This folder could not be opened: ${p}`); console.error(`Skipped a folder that could not be opened: ${plain(p)}`); return; }
    // Shortcuts inside a folder are not followed. They can point in a circle, at nothing, or outside the folder.
    for (const n of names) if (!SKIP.has(n) && !lstatSync(join(p, n)).isSymbolicLink()) walk(join(p, n));
  }
  else if (top || [...EXTENSIONS, ...OLD].includes(extname(p).slice(1).toLowerCase())) files.push(p);
};
for (const p of paths) walk(p, true);

const tty = process.stdout.isTTY && !process.env.NO_COLOR, paint = (c) => (s) => (tty ? `\u001b[${c}m${s}\u001b[0m` : s);
const bold = paint(1), dim = paint(2), red = paint(31), blue = paint(34), mark = paint('30;43'), tone = { spill: red, trace: blue, note: dim };
const gh = process.env.GITHUB_ACTIONS === 'true' && !opt.json;
const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const freeName = (p) => { let q = p; for (let i = 2; existsSync(q); i++) q = p.replace(/(\.[^.]+)?$/, (e) => `-${i}${e}`); return q; };
const results = [];
let worst = 99, blocked = 0;
for (const f of files) {
  let bytes;
  try { bytes = new Uint8Array(readFileSync(f)); } catch { bytes = null; }
  const r = bytes ? scan(bytes) : { status: 'blocked', type: null, findings: [], warnings: [], reason: 'unread', message: 'This file could not be opened.' }, out = { file: relative('.', f) || f, ...r };
  if (r.status === 'blocked') blocked++;
  for (const x of r.findings) worst = Math.min(worst, LEVELS.indexOf(x.level));
  if (opt.clean && r.findings.some((x) => x.fix === 'auto')) {
    try {
      const c = await clean(bytes, { keep: opt.keep }), name = basename(f).replace(/(\.[^.]+)?$/, (e) => `-clean${e}`);
      const to = freeName(join(opt.out ? resolve(opt.out) : dirname(f), name));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, c.bytes);
      out.cleaned = { file: relative('.', to) || to, removed: c.removed, left: c.left.filter((id) => !opt.keep.includes(id)), partial: c.after.warnings.length > 0 };
    } catch (e) { out.cleanError = e.message; }
  }
  for (const x of out.findings) {
    for (const e of x.evidence) { delete e.image; if (opt.hush) { for (const k of ['text', 'rows', 'geo', 'who']) delete e[k]; if (x.id === 'linked-workbook' || x.id === 'connections') delete e.where; } }
  }
  results.push(out);
  if (!opt.json) print(out);
}

function print(r) {
  const name = plain(r.file);
  if (r.status === 'blocked') {
    console.log(`\n${bold(name)}  ${red('not checked')}\n  ${r.message}`);
    if (gh) console.log(`::warning file=${prop(r.file)}::spillcheck: ${r.message}`);
    return;
  }
  const warn = () => { for (const w of r.warnings) console.log(`  ${red('!')} ${plain(w)}`); };
  if (!r.findings.length) { console.log(`\n${bold(name)}  nothing hidden found${r.warnings.length ? ' in the part that was checked' : ''}`); warn(); return; }
  const spills = r.findings.filter((x) => x.level === 'spill').length;
  console.log(`\n${bold(name)}  ${spills ? red('do not send this yet') : dim('nothing hidden, some details about you')}`);
  warn();
  for (const x of r.findings) {
    const rule = RULES[x.id];
    console.log(`\n  ${tone[x.level](rule.title)}${x.count > 1 ? dim(`  ${x.count}`) : ''}  ${dim(x.id)}`);
    if (x.level === 'spill') console.log(dim(`  ${rule.why}`));
    for (const e of x.evidence.slice(0, 5)) {
      const by = plain([e.who, e.where, e.note].filter(Boolean).join(', ')), text = plain(e.text);
      console.log(opt.hush ? `    ${by || 'found'}` : `    ${x.level === 'spill' ? mark(` ${text} `) : text}${by ? dim(`  ${by}`) : ''}`);
    }
    if (x.evidence.length > 5) console.log(dim(`    and ${x.evidence.length - 5} more`));
    if (rule.fix === 'manual' && x.level !== 'note') console.log(`    To fix: ${rule.how}`);
    if (gh && x.level !== 'note') console.log(`::${x.level === 'spill' ? 'error' : 'notice'} file=${prop(r.file)},title=${prop(rule.title)}::${data(rule.why)}`);
  }
  if (r.cleaned) console.log(`\n  Clean copy: ${bold(plain(r.cleaned.file))}${r.cleaned.left.length ? `, still contains ${r.cleaned.left.join(', ')}` : r.cleaned.partial ? ', checked again, but not every part could be checked' : ', checked again, nothing left'}`);
  if (r.cleanError) console.log(`\n  ${red('No clean copy was made.')} ${plain(r.cleanError)}`);
}

if (opt.json) console.log(JSON.stringify(results, null, 2));
else {
  const bad = results.filter((r) => r.status === 'spilling').length;
  console.log(`\n${many(files.length, 'file')} checked${bad ? `, ${red(`${bad} with hidden content`)}` : ''}${blocked ? `, ${blocked} could not be checked` : ''}.${bad && !opt.clean ? ` Add ${bold('--clean')} to make clean copies.` : ''}`);
}
process.exitCode = opt.failOn !== 'never' && worst <= LEVELS.indexOf(opt.failOn) ? 1 : blocked ? 2 : 0;
