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
const squiggle = '<svg viewBox="0 0 70 26"><g fill="none" stroke="#c8102e" stroke-width="3.2" stroke-linecap="round"><path d="M2 6q4-6 8 0t8 0 8 0 8 0 8 0 8 0 8 0 8 0"/><path stroke-width="5" d="M46 8v7M46 22.5v.01"/></g></svg>';
const logo = (size, ink) => `<div style="position:relative;display:inline-block;font:800 ${size}px/1 S;letter-spacing:-.04em;color:${ink};padding-bottom:${size * 0.42}px">spillcheck<div style="position:absolute;left:0;top:${size * 1.02}px;width:${size * 2.06}px">${squiggle}</div></div>`;
const shot = async (html, w, h, path, transparent) => { const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 }); await p.setContent(`<style>${fonts}*{box-sizing:border-box;margin:0}</style>${html}`); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200); await p.screenshot({ path, omitBackground: transparent }); await p.close(); };

await shot(`<div style="padding:14px 20px">${logo(72, '#17202b')}</div>`, 420, 140, `${root}assets/logo.png`, true);
await shot(`<div style="padding:14px 20px">${logo(72, '#e9eef3')}</div>`, 420, 140, `${root}assets/logo-dark.png`, true);
const y = (t) => `<span style="background:#ffe45c;padding:.08em .22em">${t}</span>`, k = (n) => `<span style="display:inline-block;background:#17202b;height:1.25em;width:${n}px;vertical-align:-.25em"></span>`;
await shot(`<div style="width:1280px;height:640px;background:#dfe5ea;color:#17202b;display:flex;padding:72px 0 0 76px;gap:64px;overflow:hidden">
  <div style="width:610px">${logo(52, '#17202b')}<div style="font:800 74px/1 S;letter-spacing:-.035em;margin-top:58px">See what your file says behind your back.</div><div style="font:400 25px/1.45 S;margin-top:30px;color:#4a5663">Hidden sheets, tracked changes, fake redactions, photo locations. Nothing leaves your device.</div></div>
  <div style="width:560px;height:660px;background:#fff;padding:52px 48px;font:400 26px/1.85 T;box-shadow:0 20px 50px -20px rgb(23 32 43/.4)"><b style="font:800 24px/1 S">Old Port Solutions</b><br><br>Dear ${y('Tomas Reyes')},<br>Your yearly salary will be ${y('AED 312,000')}, matching the package of ${k(172)} in the same team.<br>Reason for the opening: ${k(300)}</div></div>`, 1280, 640, `${root}docs/social.png`);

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
