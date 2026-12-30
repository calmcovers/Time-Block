import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Generate a valid RGBA PNG icon with an indigo/sky gradient and centered clock motif. */
function generateIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.34;
  const innerR = size * 0.27;
  const strokeW = Math.max(3, size * 0.035);

  for (let y = 0; y < size; y++) {
    const rowOffset = y * (1 + size * 4);
    raw[rowOffset] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * size);
      let r = Math.round(99 * (1 - t) + 56 * t);
      let g = Math.round(102 * (1 - t) + 189 * t);
      let b = Math.round(241 * (1 - t) + 248 * t);
      const a = 255;

      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // White clock ring
      const onRing = dist <= outerR && dist >= innerR;
      // Vertical 12-o'clock hand
      const onVHand = Math.abs(dx) <= strokeW && dy <= 0 && dy >= -outerR * 0.58;
      // Angled 4-o'clock hand
      const onHHand = Math.abs(dy) <= strokeW && dx >= 0 && dx <= outerR * 0.48;
      // Center dot
      const onCenter = dist <= strokeW * 1.4;

      if (onRing || onVHand || onHHand || onCenter) {
        r = 248;
        g = 250;
        b = 252;
      }

      const px = rowOffset + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function ensureIcons() {
  for (const size of [192, 512]) {
    const target = path.join(publicDir, `icon-${size}.png`);
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, generateIconPng(size));
    }
  }
}

export function buildStaticBundle() {
  ensureIcons();
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });
  fs.cpSync(publicDir, distDir, { recursive: true });
  fs.cpSync(srcDir, path.join(distDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(distDir, '.nojekyll'), '');
}

buildStaticBundle();
console.log(`Built static PWA bundle at ${distDir}`);
