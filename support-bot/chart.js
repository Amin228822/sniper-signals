/**
 * Мини-рендер PNG-графиков для бота поддержки — без внешних зависимостей.
 *
 * PNG собирается вручную (IHDR/IDAT/IEND + zlib из Node), свечи рисуются на
 * пиксельном буфере. Шрифт — свой 5×7 только для цифр и знаков, которые нужны
 * для ценников на оси: 0-9 . $ k M x + - % e.
 *
 *   const { renderCandles } = require("./chart");
 *   const png = renderCandles({ candles, hlines, vlines });
 */
"use strict";

const zlib = require("zlib");

/* ------------------------------------------------------------------ PNG */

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
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** RGB/RGBA буфер → PNG (цветной, 8 бит на канал, RGBA). */
function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // фильтр 0
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------ шрифт 5×7 */

const GLYPHS = {
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": [".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", "..#..", "..#..", "..#.."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  ".": [".....", ".....", ".....", ".....", ".....", "..##.", "..##."],
  $: ["..#..", ".####", "#.#..", ".###.", "..#.#", "####.", "..#.."],
  k: ["#....", "#....", "#..#.", "#.#..", "##...", "#.#..", "#..#."],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  x: [".....", ".....", "#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  "%": ["##..#", "##.#.", "...#.", "..#..", ".#...", ".#.##", "#..##"],
  e: [".....", ".....", ".###.", "#...#", "#####", "#....", ".###."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

const CHAR_W = 5;
const CHAR_H = 7;
const CHAR_GAP = 1;

class Canvas {
  constructor(w, h, bg = [11, 14, 20]) {
    this.w = w;
    this.h = h;
    this.d = Buffer.alloc(w * h * 4);
    this.fill(bg);
  }

  fill(rgb) {
    for (let i = 0; i < this.w * this.h; i++) {
      this.d[i * 4] = rgb[0];
      this.d[i * 4 + 1] = rgb[1];
      this.d[i * 4 + 2] = rgb[2];
      this.d[i * 4 + 3] = 255;
    }
  }

  px(x, y, rgb) {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= this.w || yi >= this.h) return;
    const i = (yi * this.w + xi) * 4;
    this.d[i] = rgb[0];
    this.d[i + 1] = rgb[1];
    this.d[i + 2] = rgb[2];
    this.d[i + 3] = 255;
  }

  rect(x, y, w, h, rgb) {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = Math.round(x + w);
    const y1 = Math.round(y + h);
    for (let yy = Math.min(y0, y1); yy < Math.max(y0, y1); yy++) {
      for (let xx = Math.min(x0, x1); xx < Math.max(x0, x1); xx++) this.px(xx, yy, rgb);
    }
  }

  hline(x1, x2, y, rgb, dash = 0, gap = 0) {
    const xx0 = Math.round(Math.min(x1, x2));
    const xx1 = Math.round(Math.max(x1, x2));
    for (let x = xx0; x <= xx1; x++) {
      if (dash > 0 && (x - xx0) % (dash + gap) >= dash) continue;
      this.px(x, y, rgb);
    }
  }

  vline(x, y1, y2, rgb, dash = 0, gap = 0) {
    const yy0 = Math.round(Math.min(y1, y2));
    const yy1 = Math.round(Math.max(y1, y2));
    for (let y = yy0; y <= yy1; y++) {
      if (dash > 0 && (y - yy0) % (dash + gap) >= dash) continue;
      this.px(x, y, rgb);
    }
  }

  /** Текст шрифтом 5×7: (x,y) — левый верхний угол. */
  text(str, x, y, rgb, scale = 2) {
    let cx = Math.round(x);
    const cy = Math.round(y);
    for (const ch of String(str)) {
      const g = GLYPHS[ch] || GLYPHS[" "];
      for (let row = 0; row < CHAR_H; row++) {
        for (let col = 0; col < CHAR_W; col++) {
          if (g[row][col] !== "#") continue;
          this.rect(cx + col * scale, cy + row * scale, scale, scale, rgb);
        }
      }
      cx += (CHAR_W + CHAR_GAP) * scale;
    }
  }

  static textWidth(str, scale = 2) {
    return String(str).length * (CHAR_W + CHAR_GAP) * scale;
  }

  png() {
    return encodePng(this.w, this.h, this.d);
  }
}

/* -------------------------------------------------------- цена и свечи */

/** Короткая цена для оси: 0.00123 → "0.00123", 1.2e-7 → "1.2e-7". */
function fmtPrice(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1) return n.toFixed(2).replace(/\.?0+$/, "");
  if (n >= 0.01) return n.toFixed(4).replace(/\.?0+$/, "");
  if (n >= 0.0001) return n.toFixed(6).replace(/\.?0+$/, "");
  const exp = Math.floor(Math.log10(n));
  const mant = n / 10 ** exp;
  return `${mant.toFixed(1)}e${exp}`;
}

const COLORS = {
  bg: [11, 14, 20],
  grid: [31, 38, 51],
  up: [0, 255, 204],
  down: [255, 0, 85],
  entry: [77, 163, 255],
  peak: [255, 204, 0],
  exit: [230, 237, 243],
  text: [139, 148, 158],
};

/**
 * Свечной график 5-минуток с линиями входа/пика/выхода.
 * @param {{candles:Array<{t:number,o:number,h:number,l:number,c:number}>,
 *          hlines?:Array<{price:number,color?:number[],label?:string}>,
 *          vlines?:Array<{t:number,color?:number[]}>,
 *          width?:number,height?:number}} opts
 * @returns {Buffer} PNG
 */
function renderCandles({ candles = [], hlines = [], vlines = [], width = 780, height = 420 } = {}) {
  const cv = new Canvas(width, height, COLORS.bg);
  const padL = 10;
  const padR = 104;
  const padT = 14;
  const padB = 14;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (!candles.length) {
    cv.text("no data", padL + 10, padT + 10, COLORS.text, 3);
    return cv.png();
  }

  const prices = [];
  for (const c of candles) prices.push(c.l, c.h, c.o, c.c);
  for (const l of hlines) if (Number.isFinite(l.price) && l.price > 0) prices.push(l.price);
  let min = Math.min(...prices);
  let max = Math.max(...prices);
  if (!(max > min)) {
    max = min * 1.05 || 1;
    min = min * 0.95 || 0;
  }
  const span = max - min;
  min -= span * 0.06;
  max += span * 0.06;

  const yOf = (p) => padT + ((max - p) / (max - min)) * plotH;
  const n = candles.length;
  const step = plotW / Math.max(1, n);
  const bodyW = Math.max(2, Math.min(14, Math.floor(step * 0.62)));

  // сетка (4 горизонтальные линии)
  for (let i = 0; i <= 4; i++) {
    const p = min + ((max - min) * i) / 4;
    const y = Math.round(yOf(p));
    cv.hline(padL, padL + plotW, y, COLORS.grid, 3, 4);
    const label = fmtPrice(p);
    cv.text(label, padL + plotW + 8, y - CHAR_H, COLORS.text, 2);
  }

  // свечи
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const x = padL + i * step + step / 2;
    const up = c.c >= c.o;
    const col = up ? COLORS.up : COLORS.down;
    cv.vline(x, yOf(c.h), yOf(c.l), col);
    const yO = yOf(c.o);
    const yC = yOf(c.c);
    const top = Math.min(yO, yC);
    const h = Math.max(2, Math.abs(yC - yO));
    cv.rect(x - bodyW / 2, top, bodyW, h, col);
  }

  // вертикальные маркеры (вход/выход по времени)
  const t0 = candles[0].t;
  const t1 = candles[n - 1].t;
  for (const v of vlines) {
    if (!v || !Number.isFinite(v.t)) continue;
    if (v.t < t0 || v.t > t1 || !(t1 > t0)) continue;
    const idx = ((v.t - t0) / (t1 - t0)) * (n - 1);
    const x = padL + idx * step + step / 2;
    cv.vline(x, padT, padT + plotH, v.color || COLORS.entry, 5, 5);
  }

  // горизонтальные уровни (без подписей: цвета расшифрованы в подписи к фото)
  for (const l of hlines) {
    if (!Number.isFinite(l.price) || l.price <= 0) continue;
    const y = Math.round(yOf(l.price));
    cv.hline(padL, padL + plotW, y, l.color || COLORS.entry, 8, 5);
  }

  return cv.png();
}

module.exports = { encodePng, renderCandles, fmtPrice, Canvas, COLORS, GLYPHS };

