// What the web page needs, bundled by scripts/build.js
import { Zip } from './zip.js';
export { scan, clean, RULES } from './index.js';
export const zip = (files) => { const z = new Zip(); for (const [name, data] of files) { let n = name, i = 2; while (z.has(n)) n = name.replace(/(\.[^.]+)?$/, (e) => `-${i}${e}`), i++; z.set(n, data); } return z.write(); };
