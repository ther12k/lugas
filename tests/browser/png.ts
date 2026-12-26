/**
 * Minimal zero-dependency PNG analysis for browser-lane screenshots.
 *
 * The qualification tests previously asserted only the PNG signature and
 * IHDR dimensions, so a blank (single-colour) render at the right
 * viewport passed silently. This decoder inflates IDAT, reverses the
 * per-scanline filters, and reports colour diversity so tests can
 * assert the screenshot actually painted page content.
 *
 * Scope is deliberately narrow: 8-bit, non-interlaced grayscale /
 * RGB / grayscale+alpha / RGBA — what Chromium's
 * Page.captureScreenshot emits. Anything else fails closed with a
 * descriptive error instead of guessing.
 */
import { inflateSync } from "node:zlib";

export type PngAnalysis = {
  readonly width: number;
  readonly height: number;
  /** Distinct RGB colours present (alpha ignored). */
  readonly distinctColors: number;
  /** Fraction of pixels whose colour differs from the most common colour. */
  readonly nonBackgroundFraction: number;
};

const CHANNELS: Record<number, number> = {
  0: 1, // grayscale
  2: 3, // RGB
  4: 2, // grayscale + alpha
  6: 4, // RGBA
};

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function analyzePng(base64: string): PngAnalysis {
  const bytes = Buffer.from(base64, "base64");
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || signature.some((byte, index) => bytes[index] !== byte)) {
    throw new Error("screenshot is not a PNG (bad signature)");
  }
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (data.length < length) throw new Error(`truncated PNG chunk ${type}`);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8]!;
      const colorType = data[9]!;
      const interlace = data[12]!;
      if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`);
      if (interlace !== 0) throw new Error("unsupported interlaced PNG screenshot");
      const found = CHANNELS[colorType];
      if (found === undefined) throw new Error(`unsupported PNG colour type ${colorType}`);
      channels = found;
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (width === 0 || height === 0 || channels === 0 || idat.length === 0) {
    throw new Error("PNG screenshot missing IHDR or IDAT");
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) {
    throw new Error("PNG pixel data shorter than IHDR dimensions");
  }
  const counts = new Map<number, number>();
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart]!;
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const value = raw[rowStart + 1 + x]!;
      const left = x >= channels ? row[x - channels]! : 0;
      const up = previous[x]!;
      const upLeft = x >= channels ? previous[x - channels]! : 0;
      let recon: number;
      switch (filter) {
        case 0:
          recon = value;
          break;
        case 1:
          recon = value + left;
          break;
        case 2:
          recon = value + up;
          break;
        case 3:
          recon = value + Math.floor((left + up) / 2);
          break;
        case 4:
          recon = value + paeth(left, up, upLeft);
          break;
        default:
          throw new Error(`unsupported PNG scanline filter ${filter}`);
      }
      row[x] = recon & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const at = x * channels;
      const r = row[at]!;
      const g = channels >= 3 ? row[at + 1]! : r;
      const b = channels >= 3 ? row[at + 2]! : r;
      const key = (r << 16) | (g << 8) | b;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    previous = row;
  }
  const total = width * height;
  let background = 0;
  for (const count of counts.values()) background = Math.max(background, count);
  return {
    width,
    height,
    distinctColors: counts.size,
    nonBackgroundFraction: total === 0 ? 0 : 1 - background / total,
  };
}
