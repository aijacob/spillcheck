/* global Spillcheck, SAMPLES */
(() => {
  const $ = (id) => document.getElementById(id);
  const source = '<!doctype html>\n' + document.documentElement.outerHTML; // kept for "Save this page"
  const { RULES } = Spillcheck;
  const h = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'class') n.className = v;
      else if (k === 'style') n.style.cssText = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
    return n;
  };
  const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;

  /* ---------- the engine runs in a worker so big files do not freeze the page ---------- */
  let worker = null, seq = 0;
  const waiting = new Map();
  try {
    const glue = ';onmessage=async(e)=>{const{id,op,bytes,keep}=e.data;try{const r=op==="scan"?Spillcheck.scan(bytes):await Spillcheck.clean(bytes,{keep});postMessage({id,r})}catch(x){postMessage({id,error:x.message})}}';
    worker = new Worker(URL.createObjectURL(new Blob([$('engine').textContent, glue], { type: 'text/javascript' })));
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.error) w.no(new Error(data.error)); else w.ok(data.r); };
    worker.onerror = () => { worker = null; for (const w of waiting.values()) w.retry(); waiting.clear(); };
  } catch { worker = null; }
  const here = async (op, bytes, keep) => (op === 'scan' ? Spillcheck.scan(bytes) : Spillcheck.clean(bytes, { keep }));
  const run = (op, bytes, keep) => (worker
    ? new Promise((ok, no) => { const id = ++seq; waiting.set(id, { ok, no, retry: () => here(op, bytes, keep).then(ok, no) }); worker.postMessage({ id, op, bytes, keep }); })
    : here(op, bytes, keep));

  /* ---------- state ---------- */
  let files = [], current = 0;
  const box = $('result');
  const read = async (f) => f.sample ?? new Uint8Array(await f.file.arrayBuffer());
  const save = (bytes, name, type = 'application/octet-stream') => {
    const url = URL.createObjectURL(new Blob([bytes], { type })), a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const cleanName = (n) => n.replace(/(\.[^.]+)?$/, (e) => `-clean${e}`);

  async function take(list) {
    const next = [...list].map((x) => (x instanceof File ? { name: x.name, file: x } : { name: x.name, sample: x.sample }));
    if (!next.length) return;
    files = next; current = 0;
    box.hidden = false;
    box.replaceChildren(h('div', { class: 'verdict' }, h('div', {}, h('h2', {}, 'Checking\u2026'), h('p', {}, many(files.length, 'file')))));
    box.scrollIntoView({ block: 'start' });
    for (const f of files) {
      try { f.report = await run('scan', await read(f)); } catch { f.report = { status: 'blocked', findings: [], warnings: [], message: 'This file could not be opened.' }; }
      f.keep = new Set();
    }
    const worst = files.findIndex((f) => f.report.status === 'spilling');
    current = Math.max(0, worst);
    show(true);
    box.querySelector('h2').focus({ preventScroll: true });
  }

  /* ---------- drawing the result ---------- */
  const CHECKED = {
    docx: ['Tracked changes', 'Comments', 'Hidden and white text', 'Embedded files', 'Cropped pictures', 'Photo locations', 'Names, dates and folder paths'],
    xlsx: ['Hidden sheets', 'Hidden rows and columns', 'Cells made to look empty', 'Pivot table data', 'Links to other workbooks', 'Comments', 'Names, printer and folder paths'],
    pptx: ['Speaker notes', 'Hidden slides', 'Hidden or off-slide objects', 'Workbooks behind charts', 'Cropped pictures', 'Comments', 'Names and dates'],
    pdf: ['Text under boxes', 'Invisible text', 'Unapplied redactions', 'Earlier versions', 'Cropped areas and hidden layers', 'Comments and attachments', 'Names and dates'],
    mp4: ['Location', 'Movement track', 'Device, names and dates'],
    zip: ['Keys and passwords', 'System leftovers', 'Everything inside each supported file'],
    image: ['Location', 'Serial numbers', 'Names and captions', 'Hidden video or leftover data', 'Preview from before a crop', 'AI prompts'],
  };
  const verdict = (f) => {
    const { status, findings } = f.report, n = findings.length;
    if (status === 'blocked') return ['This file was not checked', f.report.message];
    if (status === 'spilling') return ['Do not send this yet', `${f.name} gives away ${many(findings.filter((x) => x.level === 'spill').length, 'thing')} you probably did not mean to share.`];
    if (status === 'notes' && findings.some((x) => x.level === 'trace')) return ['Nothing hidden, but it names you', `${f.name} still says who made it, when, or with what.`];
    if (n) return ['Nothing private found', `${f.name} has ${many(n, 'thing')} worth knowing about.`];
    return ['Nothing hidden found', `${f.name} looks ready to send.`];
  };

  const mark = (e, i) => {
    const t = (s) => h('mark', { style: `--i:${Math.min(i, 14)}` }, e.struck ? h('del', {}, s) : s);
    const rows = e.rows?.length ? e.rows : [e.text], by = [/^(Deleted|Added)$/.test(e.where) && e.who ? `${e.where} by ${e.who}` : [e.who, e.where].filter(Boolean).join(', '), e.note].filter(Boolean).join(', ');
    return h('li', {},
      rows.map((r) => h('p', { class: 'said', dir: 'auto' }, t(r))),
      e.image && h('img', { class: 'preview', alt: 'The preview stored inside this picture', src: URL.createObjectURL(new Blob([e.image.bytes], { type: e.image.type })) }),
      by && h('p', { class: 'by' }, by),
      e.geo && h('p', { class: 'by' }, h('a', { href: `https://www.openstreetmap.org/?mlat=${e.geo.lat}&mlon=${e.geo.lon}#map=17/${e.geo.lat}/${e.geo.lon}`, target: '_blank', rel: 'noreferrer noopener' }, 'Open on a map'), ' (sends the coordinates to openstreetmap.org)'));
  };

  function finding(f, x, start) {
    const r = RULES[x.id], facts = x.level === 'trace' && x.evidence.every((e) => e.where) && x.id !== 'file-paths';
    let list;
    if (facts) list = h('dl', { class: 'facts' }, x.evidence.map((e) => [h('dt', {}, e.where), h('dd', { dir: 'auto' }, e.text)]));
    else {
      list = h('ul', { class: 'lines' }, x.evidence.slice(0, 5).map((e, i) => mark(e, start + i)));
      const rest = x.evidence.slice(5);
      if (rest.length) {
        const more = h('p', { class: 'more' }, h('button', { type: 'button', class: 'plain', onclick: () => { list.append(...rest.slice(0, 300).map((e) => mark(e, 0))); more.remove(); } }, `Show ${rest.length} more`));
        list = h('div', {}, list, more);
        list.append = (...n) => list.firstChild.append(...n);
      }
    }
    const note = h('div', { class: 'margin' }, h('p', {}, r.why));
    if (x.fix === 'auto') {
      const input = h('input', { type: 'checkbox', checked: !f.keep.has(x.id), onchange: (ev) => { if (ev.target.checked) f.keep.delete(x.id); else f.keep.add(x.id); f.done = null; bar(f); } });
      note.append(h('div', { class: 'do' }, h('label', {}, input, 'Remove from the clean copy'), h('p', { class: 'how' }, r.done)));
    } else note.append(h('div', { class: 'do' }, h('p', { class: 'self' }, x.fix === 'keep' ? 'Left as it is' : 'This one is up to you'), h('p', { class: 'how' }, r.how)));
    return h('article', { class: `find ${x.level}` }, h('div', {}, h('h3', {}, h('span', {}, r.title), x.count > 1 && !facts && h('em', {}, `${x.count} found`)), list), note);
  }

  function bar(f) {
    const old = box.querySelector('.act'), auto = f.report.findings.filter((x) => x.fix === 'auto'), going = auto.filter((x) => !f.keep.has(x.id));
    if (!old) return;
    if (f.done) {
      const left = f.done.after.findings.filter((x) => !f.keep.has(x.id) && x.fix !== 'keep');
      old.replaceChildren(
        h('p', {}, `Saved ${cleanName(f.name)} and checked it again. `, left.length ? `Still in there: ${left.map((x) => RULES[x.id].title.toLowerCase()).join(', ')}.` : 'Nothing hidden is left.'),
        h('button', { type: 'button', class: 'plain', onclick: () => save(f.done.bytes, cleanName(f.name)) }, 'Download it again'));
      return;
    }
    const go = h('button', { type: 'button', class: 'button', onclick: async () => {
      go.disabled = true; go.textContent = 'Cleaning\u2026';
      try { f.done = await run('clean', await read(f), [...f.keep]); save(f.done.bytes, cleanName(f.name)); bar(f); } catch (e) { old.replaceChildren(h('p', {}, `The clean copy was not made. ${e.message}. Your original file is untouched.`)); }
    } }, 'Download a clean copy');
    if (going.length) old.replaceChildren(h('p', {}, `Removes ${going.length === auto.length ? (auto.length === 1 ? 'the item above' : `all ${auto.length} items that can be removed`) : `${going.length} of ${auto.length} items`}. Your original file stays as it is.`), go);
    else old.replaceChildren(h('p', {}, 'Nothing is ticked for removal.'));
  }

  function show(fresh) {
    const f = files[current], [title, sub] = verdict(f), { findings, warnings, status, type } = f.report;
    const kids = [];
    if (files.length > 1) {
      kids.push(h('ul', { class: 'files', 'aria-label': 'Checked files' }, files.map((x, i) => h('li', {}, h('button', { type: 'button', class: x.report.status, 'aria-current': i === current ? 'true' : null, title: x.name, onclick: () => { current = i; show(true); } }, x.name)))));
    }
    const tools = h('p', {}, h('button', { type: 'button', class: 'plain', onclick: () => { $('pick').value = ''; $('pick').click(); } }, 'Check another file'));
    if (files.filter((x) => x.report.findings.some((y) => y.fix === 'auto')).length > 1) tools.append(h('br'), h('button', { type: 'button', class: 'plain', onclick: all }, 'Download all clean copies'));
    kids.push(h('div', { class: 'verdict' }, h('div', {}, h('h2', { tabindex: '-1' }, title), h('p', {}, sub)), tools));
    for (const w of warnings ?? []) kids.push(h('p', { class: 'warn' }, `${w}.`));
    if (status !== 'blocked') {
      const sheet = h('div', { class: `paper sheet${fresh ? ' fresh' : ''}` });
      let i = 0;
      for (const x of findings) { sheet.append(finding(f, x, i)); i += Math.min(5, x.evidence.length); }
      if (!findings.length) sheet.append(h('div', { class: 'checked' }, h('p', {}, 'None of these were found:'), h('ul', {}, (CHECKED[type] ?? CHECKED.image).map((t) => h('li', {}, t)))));
      kids.push(h('div', {}, sheet, findings.some((x) => x.fix === 'auto') && h('div', { class: 'act' })));
    }
    box.replaceChildren(...kids);
    if (status !== 'blocked') bar(f);
  }

  async function all(ev) {
    const b = ev.target, out = [];
    b.disabled = true; b.textContent = 'Cleaning\u2026';
    for (const f of files) {
      if (!f.report.findings.some((x) => x.fix === 'auto')) continue;
      try { f.done ??= await run('clean', await read(f), [...f.keep]); out.push([cleanName(f.name), f.done.bytes]); } catch { /* reported on the file itself */ }
    }
    save(await Spillcheck.zip(out), 'clean-copies.zip', 'application/zip');
    show(false);
  }

  /* ---------- ways in ---------- */
  $('pick').addEventListener('change', (e) => take(e.target.files));
  let depth = 0;
  const isFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  addEventListener('dragenter', (e) => { if (isFiles(e)) { depth++; $('veil').hidden = false; } });
  addEventListener('dragleave', (e) => { if (isFiles(e) && --depth <= 0) { depth = 0; $('veil').hidden = true; } });
  addEventListener('dragover', (e) => { if (isFiles(e)) e.preventDefault(); });
  addEventListener('drop', (e) => { if (!isFiles(e)) return; e.preventDefault(); depth = 0; $('veil').hidden = true; take(e.dataTransfer.files); });
  addEventListener('paste', (e) => { if (e.clipboardData?.files.length) take(e.clipboardData.files); });
  $('save-page').addEventListener('click', () => save(new TextEncoder().encode(source), 'spillcheck.html', 'text/html'));

  const unpack = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  $('samples').append(...SAMPLES.map((s) => h('li', {}, h('button', { type: 'button', onclick: () => take([{ name: s.name, sample: unpack(s.data) }]) }, h('b', {}, s.title), h('small', {}, s.about)))));

  const KINDS = [
    ['Word', 'Tracked changes and who made them, comments, hidden text, white text, whole workbooks behind charts, the uncropped version of cropped pictures, and how long you spent editing.'],
    ['Excel', 'Hidden sheets, even the ones Excel does not list, hidden or filtered rows and columns, cells made to look empty, the full data behind pivot tables, values copied from other workbooks, and your printer\u2019s network name.'],
    ['PowerPoint', 'Speaker notes, hidden slides, objects parked outside the slide or switched off, comments, and workbooks behind charts.'],
    ['PDF', 'Text under black boxes, redactions that were marked but never applied, invisible text, cropped-off areas, hidden layers, earlier versions of the document, comments and attachments.'],
    ['Photos', 'Where the photo was taken, camera serial numbers, the short video inside motion photos, the preview from before you cropped, leftovers of an old screenshot, and AI prompts. JPEG, PNG, WebP, HEIC and SVG.'],
    ['Videos', 'Where and when it was filmed, on what phone, and movement tracks from action cameras. MP4 and MOV.'],
    ['Zip files', 'Everything above for each file inside, plus passwords, keys, project history and system leftovers.'],
  ];
  $('kinds').append(...KINDS.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));

  /* ---------- the letter: three boxes slide off once, the last is left for you to try ---------- */
  const bars = [...document.querySelectorAll('.bar')], still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  bars.forEach((b, i) => { b.addEventListener('click', () => b.classList.toggle('up')); if (still) b.classList.toggle('up', i % 2 === 1); else if (i < bars.length - 1) setTimeout(() => b.classList.add('up'), 900 + i * 420); });
})();
