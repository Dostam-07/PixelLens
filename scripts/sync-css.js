// Generates extension/content-css.js (the Shadow DOM stylesheet text) from extension/content.css.
// Run after editing extension/content.css: node scripts/sync-css.js
// tests/run-selftest.js verifies the generated file stays in sync.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const cssPath = path.join(root, 'extension', 'content.css');
const outPath = path.join(root, 'extension', 'content-css.js');
const css = fs.readFileSync(cssPath, 'utf8');
const out = `// AUTO-GENERATED from extension/content.css by scripts/sync-css.js — do not edit by hand.\nwindow.__PL_CSS_TEXT = ${JSON.stringify(css)};\n`;
fs.writeFileSync(outPath, out, 'utf8');
console.log(`Wrote ${path.relative(root, outPath)} (${out.length} bytes)`);
