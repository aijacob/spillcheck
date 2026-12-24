// Bundles everything into one HTML file that works offline: docs/index.html
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url), rd = (p, enc) => readFileSync(new URL(p, root), enc);
const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL('src/browser.js', root))], bundle: true, minify: true, format: 'iife', globalName: 'Spillcheck', target: 'es2022', write: false, charset: 'ascii' });
const safe = (s) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const engine = safe(outputFiles[0].text.trim());
const b64 = (p) => rd(p).toString('base64');
const samples = [
  ['offer-letter-redacted.pdf', 'Offer letter', 'PDF with four names and numbers blacked out'],
  ['quote-harbour-cafe.xlsx', 'Client quote', 'Excel file with one normal-looking sheet'],
  ['proposal-harbour-cafe.docx', 'Project proposal', 'Word file, ready for the client'],
  ['balcony-view.jpg', 'Balcony photo', 'A sunset, posted without a caption'],
].map(([name, title, about]) => ({ name, title, about, data: b64(`samples/${name}`) }));
const app = safe(`const SAMPLES=${JSON.stringify(samples)};\n${rd('web/app.js', 'utf8')}`);
const font = (family, file) => `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${b64(file)}) format("woff2");font-weight:200 900;font-display:swap}`;
const css = rd('web/style.css', 'utf8').replace('/*FONTS*/', font('Schibsted Grotesk', 'web/fonts/schibsted-grotesk.woff2') + font('Source Serif 4', 'web/fonts/source-serif-4.woff2'));
const hash = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
// The browser itself blocks every connection: connect-src is 'none', and only these exact scripts may run.
const csp = `default-src 'none'; script-src ${hash(engine)} ${hash(app)}; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
const fill = (html, tag, value) => html.replace(`<!--${tag}-->`, () => value);
let html = rd('web/index.html', 'utf8');
// Same drawing as assets/logo.svg, with the bar following the page's light or dark colours
const logo = rd('assets/logo.svg', 'utf8').trim().replace('role="img" aria-label="spillcheck"', 'aria-hidden="true"').replace(/<path fill="#17202b" d="(M\d+ 0h)/, '<path class="bar-shape" d="$1').replace('<path fill="#ffffff"', '<path class="bar-text"');
if (!logo.includes('bar-shape') || !logo.includes('bar-text')) throw new Error('The logo changed shape, update scripts/build.js');
html = fill(html, 'LOGO', logo);
html = fill(html, 'ICON', `data:image/svg+xml,${encodeURIComponent(rd('assets/mark.svg', 'utf8').trim())}`);
html = fill(html, 'CSP', `<meta http-equiv="Content-Security-Policy" content="${csp}">`);
html = fill(html, 'STYLE', `<style>${css}</style>`);
html = fill(html, 'SCRIPTS', `<script id="engine">${engine}</script>\n<script>${app}</script>`);
writeFileSync(new URL('docs/index.html', root), html);
console.log(`docs/index.html ${(html.length / 1024).toFixed(0)} KB (engine ${(engine.length / 1024).toFixed(0)} KB)`);
