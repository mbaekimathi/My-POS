// Generates the PWA PNG icons by rasterizing the favicon.svg design
// (rounded gradient square + white house/ledger mark) — no dependencies.
//
//   node scripts/gen-pwa-icons.mjs
//
// Outputs into public/:
//   icons/icon-192.png            standard
//   icons/icon-512.png            standard
//   icons/icon-maskable-192.png   maskable (full-bleed, safe-zone glyph)
//   icons/icon-maskable-512.png   maskable
//   apple-touch-icon.png          180px, full-bleed (iOS applies its own mask)

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const SS = 4; // supersampling for anti-aliasing

// ---- favicon geometry, in a 64x64 viewBox -----------------------------------
const GRAD_A = [0x63, 0x66, 0xf1];
const GRAD_B = [0x8b, 0x5c, 0xf6];
const CORNER_R = 14;
const STROKE_HALF = 2.5; // stroke-width 5 / 2
const PATH_PTS = [
  [18, 44],
  [18, 28],
  [32, 18],
  [46, 28],
  [46, 44],
];
const DOT = [32, 38, 6];

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)),
  );
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// signed distance to the 64x64 rounded rect (negative inside)
function rrectSd(x, y, r) {
  const qx = Math.abs(x - 32) - (32 - r);
  const qy = Math.abs(y - 32) - (32 - r);
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
  );
}

// Returns [r,g,b,a] for a point in 64x64 icon space.
// mode "any": rounded rect on transparent bg. "full": full-bleed square,
// glyph scaled into the safe zone (maskable / apple-touch).
function shade(x, y, mode) {
  const full = mode !== "any";
  if (!full && rrectSd(x, y, CORNER_R) > 0) return [0, 0, 0, 0];

  const t = Math.min(1, Math.max(0, (x + y) / 128));
  const rgb = GRAD_A.map((c, i) => Math.round(c + (GRAD_B[i] - c) * t));

  // Glyph: for full-bleed icons pull it toward the centre so it survives the
  // platform's mask (maskable safe zone ~= central 80%).
  const s = mode === "maskable" ? 0.78 : mode === "apple" ? 0.85 : 1;
  const gx = (x - 32) / s + 32;
  const gy = (y - 32) / s + 32;

  let stroke = Infinity;
  for (let i = 0; i < PATH_PTS.length - 1; i++) {
    const [ax, ay] = PATH_PTS[i];
    const [bx, by] = PATH_PTS[i + 1];
    stroke = Math.min(stroke, distToSeg(gx, gy, ax, ay, bx, by));
  }
  const dot = Math.hypot(gx - DOT[0], gy - DOT[1]) - DOT[2];

  if (stroke <= STROKE_HALF || dot <= 0) return [255, 255, 255, 255];
  return [...rgb, 255];
}

function render(size, mode) {
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((x + (sx + 0.5) / SS) / size) * 64;
          const v = ((y + (sy + 0.5) / SS) / size) * 64;
          const [pr, pg, pb, pa] = shade(u, v, mode);
          // unpremultiplied average: weight colour by coverage
          r += pr * pa;
          g += pg * pa;
          b += pb * pa;
          a += pa;
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      const alpha = Math.round(a / (n * 255) * 255);
      px[i] = a ? Math.round(r / a) : 0;
      px[i + 1] = a ? Math.round(g / a) : 0;
      px[i + 2] = a ? Math.round(b / a) : 0;
      px[i + 3] = alpha;
    }
  }
  return px;
}

// ---- minimal PNG encoder ----------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- generate ---------------------------------------------------------------
const out = join(PUBLIC, "icons");
mkdirSync(out, { recursive: true });

const jobs = [
  ["icons/icon-192.png", 192, "any"],
  ["icons/icon-512.png", 512, "any"],
  ["icons/icon-maskable-192.png", 192, "maskable"],
  ["icons/icon-maskable-512.png", 512, "maskable"],
  ["apple-touch-icon.png", 180, "apple"],
];

for (const [file, size, mode] of jobs) {
  writeFileSync(join(PUBLIC, file), encodePng(size, render(size, mode)));
  console.log(`wrote public/${file} (${size}px, ${mode})`);
}
