// Renders README images from the real page. Needs Playwright, Chrome and ffmpeg, so it is not part of the normal build.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)('playwright');
const root = new URL('..', import.meta.url).pathname, page = `file://${root}docs/index.html`, tmp = mkdtempSync(join(tmpdir(), 'spill-img-'));
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });

const font = (f) => readFileSync(join(root, 'web/fonts', f)).toString('base64');
const fonts = `@font-face{font-family:S;src:url(data:font/woff2;base64,${font('schibsted-grotesk.woff2')});font-weight:200 900}@font-face{font-family:T;src:url(data:font/woff2;base64,${font('source-serif-4.woff2')});font-weight:200 900}`;
const svg = (f) => readFileSync(join(root, 'assets', f), 'utf8');
const shot = async (html, w, h, path, transparent) => { const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }); await p.setContent(`<style>${fonts}*{box-sizing:border-box;margin:0}svg{display:block;width:100%}</style>${html}`); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200); await p.screenshot({ path, omitBackground: transparent }); await p.close(); };

// Social preview, 1280x640: one line a stranger understands at thumbnail size
await shot(`<div style="width:1280px;height:640px;background:#fff;color:#17202b;position:relative;overflow:hidden">
  <p style="font:400 104px/1.3 T;letter-spacing:-.02em;padding:62px 72px 0;width:1280px">Your yearly salary<br>will be <span style="background:#ffe45c;padding:0 .3em 0 .14em;margin-left:-.04em">AED 312,000</span></p>
  <div style="position:absolute;left:1032px;top:193px;width:520px;height:142px;background:#17202b;transform:rotate(-6deg);transform-origin:0 100%"></div>
  <div style="position:absolute;inset:auto 0 0;height:212px;background:#17202b;color:#fff;display:flex;align-items:center;gap:56px;padding:0 72px"><div style="width:404px;flex:none">${svg('logo-dark.svg')}</div><p style="font:700 40px/1.22 S;letter-spacing:-.02em">See what your file says<br>behind your back.</p></div></div>`, 1280, 640, `${root}docs/social.png`);

// Demo: still frames with their real timing, which compress far better than a screen recording
const c = await b.newContext({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 0.8, acceptDownloads: true }), p = await c.newPage(), frames = [];
let on = true;
const film = async () => {
  while (on) {
    const f = join(tmp, `${String(frames.length).padStart(4, '0')}.png`), at = performance.now();
    try { writeFileSync(f, await p.screenshot()); frames.push({ f, at }); } catch (e) { if (on) throw e; }
    await new Promise((r) => setTimeout(r, 15));
  }
};
await p.goto(page);
const filming = film();
await p.waitForTimeout(3600);
await p.click('.samples li:nth-child(2) button');
await p.waitForSelector('.find');
await p.waitForTimeout(2600);
await p.evaluate(() => new Promise((ok) => { const from = scrollY, t0 = performance.now(); (function f(t) { const k = Math.min(1, (t - t0) / 1200), e = k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2; scrollTo({ top: from + 420 * e, behavior: 'instant' }); if (k < 1) requestAnimationFrame(f); else ok(); })(t0); }));
await p.waitForTimeout(900);
await p.click('.act .button');
await p.waitForTimeout(2600);
on = false; await filming; await c.close();
const lines = frames.map((x, i) => `file '${x.f}'\nduration ${(((frames[i + 1]?.at ?? x.at + 80) - x.at) / 1000).toFixed(3)}`);
writeFileSync(join(tmp, 'list.txt'), `${lines.join('\n')}\nfile '${frames.at(-1).f}'\n`);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-vf', 'fps=12,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', `${root}assets/demo.gif`]);

const s = await b.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1.5 });
await s.goto(page); await s.click('.samples li:nth-child(3) button'); await s.waitForSelector('.find'); await s.waitForTimeout(2200);
await s.screenshot({ path: `${root}assets/proposal.png` });
await b.close();
