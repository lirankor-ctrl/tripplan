// Copies the PDF reader and OCR runtime files from node_modules into
// public/vendor so they are served from the app itself (no CDN, nothing
// leaves the user's device). Runs before `dev` and `build`; the output is
// git-ignored. Only copies when a file is missing or changed.

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = (...p) => join(root, 'node_modules', ...p);
const out = (...p) => join(root, 'public', 'vendor', ...p);

function copy(from, to) {
  if (!existsSync(from)) throw new Error(`missing ${from} — run npm install`);
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to) && statSync(to).size === statSync(from).size) return 0;
  copyFileSync(from, to);
  return 1;
}

function copyDir(from, to, filter = () => true) {
  let n = 0;
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    if (statSync(src).isDirectory()) n += copyDir(src, join(to, name), filter);
    else if (filter(name)) n += copy(src, join(to, name));
  }
  return n;
}

let copied = 0;
// pdf.js (Apache-2.0): worker, CMaps for CJK/Hebrew fonts, standard fonts, image decoders.
copied += copy(nm('pdfjs-dist', 'legacy', 'build', 'pdf.min.mjs'), out('pdfjs', 'pdf.min.mjs'));
copied += copy(nm('pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs'), out('pdfjs', 'pdf.worker.min.mjs'));
copied += copyDir(nm('pdfjs-dist', 'cmaps'), out('pdfjs', 'cmaps'));
copied += copyDir(nm('pdfjs-dist', 'standard_fonts'), out('pdfjs', 'standard_fonts'));
copied += copyDir(nm('pdfjs-dist', 'wasm'), out('pdfjs', 'wasm'));
// Tesseract.js (Apache-2.0): worker + LSTM cores (the browser picks the SIMD variant it supports).
copied += copy(nm('tesseract.js', 'dist', 'worker.min.js'), out('tesseract', 'worker.min.js'));
copied += copyDir(nm('tesseract.js-core'), out('tesseract', 'core'), n => /^tesseract-core(?:-simd|-relaxedsimd)?-lstm\.wasm\.js$/.test(n));
// Language data (Apache-2.0 tessdata, best_int quality): English + Hebrew.
for (const lang of ['eng', 'heb']) {
  copied += copy(nm('@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`), out('tesseract', 'lang', `${lang}.traineddata.gz`));
}
console.log(`vendor assets ready (${copied} copied)`);
