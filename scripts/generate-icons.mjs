/**
 * Zero-dependency PNG icon generator for iOS Apple Touch Icon (180x180) and PWA icons (192x192, 512x512).
 * Uses Node.js built-in zlib to produce crisp, anti-aliased RGBA PNG files.
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const iconsDir = join(__dirname, '..', 'icons');
mkdirSync(iconsDir, { recursive: true });

// CRC32 table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blendPixel(buf, idx, r, g, b, a) {
  if (a <= 0) return;
  const alpha = clamp(a, 0, 1);
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function renderIcon(size, rounded = false) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = size / 512;
  const aa = 1.2 / scale; // anti-aliasing feather in 512-space

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / scale;
      const py = (y + 0.5) / scale;
      const idx = (y * size + x) * 4;

      // Background gradient (#4f46e5 -> #1e1b4b)
      const tBg = clamp((px + py) / 1024, 0, 1);
      let r = lerp(79, 30, tBg);
      let g = lerp(70, 27, tBg);
      let b = lerp(229, 75, tBg);

      // Optional rounded corners (iOS adds its own mask, so full bleed is best for apple-touch-icon)
      let bgAlpha = 255;
      if (rounded) {
        const rad = 112;
        const dx = Math.max(0, Math.abs(px - 256) - (256 - rad));
        const dy = Math.max(0, Math.abs(py - 256) - (256 - rad));
        const dCorner = Math.hypot(dx, dy) - rad;
        bgAlpha = Math.round(clamp(0.5 - dCorner / aa, 0, 1) * 255);
      }
      rgba[idx] = Math.round(r);
      rgba[idx + 1] = Math.round(g);
      rgba[idx + 2] = Math.round(b);
      rgba[idx + 3] = bgAlpha;
      if (bgAlpha === 0) continue;

      // Subtle inner glow
      const dCenter = Math.hypot(px - 256, py - 276);
      if (dCenter < 158) {
        const fillA = clamp((158 - dCenter) / aa, 0, 1) * 0.35;
        blendPixel(rgba, idx, 15, 23, 42, fillA);
      }

      // Stopwatch crown top bar
      const dCrown = distToSegment(px, py, 232, 78, 280, 78) - 14;
      if (dCrown < aa) {
        blendPixel(rgba, idx, 224, 231, 255, clamp(0.5 - dCrown / aa, 0, 1));
      }
      // Crown stem
      if (px >= 242 && px <= 270 && py >= 88 && py <= 118) {
        blendPixel(rgba, idx, 199, 210, 254, 1);
      }

      // Outer ring (r=158, thickness=24)
      const dRing = Math.abs(dCenter - 158) - 12;
      if (dRing < aa) {
        const ringA = clamp(0.5 - dRing / aa, 0, 1);
        const angle = Math.atan2(py - 276, px - 256); // -PI/2 is top
        const isAmberArc = angle >= -Math.PI / 2 && angle <= -Math.PI / 8;
        if (isAmberArc) {
          blendPixel(rgba, idx, 245, 158, 11, ringA);
        } else {
          const tR = clamp((px + py) / 900, 0, 1);
          blendPixel(rgba, idx, lerp(56, 167, tR), lerp(189, 139, tR), lerp(248, 250, tR), ringA);
        }
      }

      // Cardinal ticks
      const ticks = [
        [256, 148, 256, 170, true],
        [256, 382, 256, 404, false],
        [128, 276, 150, 276, false],
        [362, 276, 384, 276, false],
      ];
      for (const [x1, y1, x2, y2, bright] of ticks) {
        const dt = distToSegment(px, py, x1, y1, x2, y2) - 5;
        if (dt < aa) {
          const a = clamp(0.5 - dt / aa, 0, 1);
          if (bright) blendPixel(rgba, idx, 224, 231, 255, a);
          else blendPixel(rgba, idx, 148, 163, 184, a);
        }
      }

      // Minute hand (vertical)
      const dMin = distToSegment(px, py, 256, 276, 256, 186) - 8;
      if (dMin < aa) {
        blendPixel(rgba, idx, 255, 255, 255, clamp(0.5 - dMin / aa, 0, 1));
      }

      // Second/active hand (amber)
      const dSec = distToSegment(px, py, 256, 276, 330, 238) - 6;
      if (dSec < aa) {
        blendPixel(rgba, idx, 251, 191, 36, clamp(0.5 - dSec / aa, 0, 1));
      }

      // Center cap
      const dCap = dCenter - 17;
      if (dCap < aa) {
        blendPixel(rgba, idx, 255, 255, 255, clamp(0.5 - dCap / aa, 0, 1));
      }
      const dInnerCap = dCenter - 7.5;
      if (dInnerCap < aa) {
        blendPixel(rgba, idx, 79, 70, 229, clamp(0.5 - dInnerCap / aa, 0, 1));
      }
    }
  }
  return encodePng(size, size, rgba);
}

writeFileSync(join(iconsDir, 'apple-touch-icon.png'), renderIcon(180, false));
writeFileSync(join(iconsDir, 'icon-192.png'), renderIcon(192, true));
writeFileSync(join(iconsDir, 'icon-512.png'), renderIcon(512, false));
console.log('Generated apple-touch-icon.png (180x180), icon-192.png, and icon-512.png');
