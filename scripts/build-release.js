// Build the downloadable PixelLens release archive (zero npm dependencies).
// Usage: node scripts/build-release.js
// Output: releases/PixelLens-v<version>.zip + releases/SHA256SUMS.txt
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
const version = manifest.version;
const folder = `PixelLens-v${version}`;
const zipName = `${folder}.zip`;
const outDir = path.join(root, 'releases');
const outFile = path.join(outDir, zipName);

const includeFiles = ['LICENSE', 'README.md', 'CHANGELOG.md'];
const includeDirs = ['extension', 'figma-plugin', 'bridge'];
const skipNames = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

function walk(dir, relPrefix = '') {
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (skipNames.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(abs, rel));
    else if (entry.isFile()) out.push({ abs, rel });
  }
  return out;
}

const files = [];
for (const rel of includeFiles) {
  const abs = path.join(root, rel);
  if (fs.existsSync(abs)) files.push({ abs, rel });
}
for (const dir of includeDirs) {
  const abs = path.join(root, dir);
  if (fs.existsSync(abs)) files.push(...walk(abs, dir));
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() / 2) & 31);
  const day = ((year - 1980) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  return { time, day };
}

const localParts = [];
const centralParts = [];
let offset = 0;
for (const file of files) {
  const data = fs.readFileSync(file.abs);
  const stat = fs.statSync(file.abs);
  const compressed = zlib.deflateRawSync(data, { level: 9 });
  const name = Buffer.from(`${folder}/${file.rel}`, 'utf8');
  const crc = crc32(data);
  const { time, day } = dosDateTime(stat.mtime);
  const flags = 0x0800; // UTF-8 file names

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(day, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  localParts.push(local, name, compressed);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(flags, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(day, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt16LE(0, 30);
  central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34);
  central.writeUInt16LE(0, 36);
  central.writeUInt32LE(0, 38);
  central.writeUInt32LE(offset, 42);
  centralParts.push(central, name);

  offset += local.length + name.length + compressed.length;
}

const centralSize = centralParts.reduce((n, b) => n + b.length, 0);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(0, 4);
eocd.writeUInt16LE(0, 6);
eocd.writeUInt16LE(files.length, 8);
eocd.writeUInt16LE(files.length, 10);
eocd.writeUInt32LE(centralSize, 12);
eocd.writeUInt32LE(offset, 16);
eocd.writeUInt16LE(0, 20);

const zip = Buffer.concat([...localParts, ...centralParts, eocd]);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, zip);
const digest = crypto.createHash('sha256').update(zip).digest('hex');
const sumsFile = path.join(outDir, 'SHA256SUMS.txt');
let existingSums = '';
try { existingSums = fs.readFileSync(sumsFile, 'utf8'); } catch (_) {}
const keptSums = existingSums.split(/\r?\n/).filter(line => line.trim() && !line.trim().endsWith(`  ${zipName}`));
fs.writeFileSync(sumsFile, [...keptSums, `${digest}  ${zipName}`].join('\n') + '\n');

console.log(`Built ${path.relative(root, outFile)}`);
console.log(`${files.length} files · ${(zip.length / 1024).toFixed(1)} KB · sha256 ${digest}`);
