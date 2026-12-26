import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { analyzePng } from "./png";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0);
  return Buffer.concat([header, data, crc]);
}

/** Builds an 8-bit RGB PNG; rows are raw scanlines including filter byte. */
function rgbPng(width: number, height: number, scanlines: Buffer): string {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(scanlines)),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

function solidScanlines(width: number, height: number, rgb: [number, number, number]): Buffer {
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(0);
    for (let x = 0; x < width; x++) rows.push(...rgb);
  }
  return Buffer.from(rows);
}

describe("analyzePng", () => {
  test("blank single-colour render reports one colour and no background contrast", () => {
    const analysis = analyzePng(rgbPng(16, 16, solidScanlines(16, 16, [255, 255, 255])));
    expect(analysis).toEqual({
      width: 16,
      height: 16,
      distinctColors: 1,
      nonBackgroundFraction: 0,
    });
  });

  test("painted content reports colour diversity and non-background pixels", () => {
    const rows: number[] = [];
    for (let y = 0; y < 16; y++) {
      rows.push(0);
      for (let x = 0; x < 16; x++) {
        // White page with a dark heading band and a coloured button.
        if (y < 4) rows.push(20, 20, 20);
        else if (x >= 4 && x < 12 && y >= 8 && y < 12) rows.push(30, 100, 220);
        else rows.push(255, 255, 255);
      }
    }
    const analysis = analyzePng(rgbPng(16, 16, Buffer.from(rows)));
    expect(analysis.width).toBe(16);
    expect(analysis.height).toBe(16);
    expect(analysis.distinctColors).toBe(3);
    expect(analysis.nonBackgroundFraction).toBeGreaterThan(0.3);
  });

  test("Sub and Up scanline filters are reversed", () => {
    // Row 0: filter 1 (Sub) over red,green,blue,white pixels.
    // Row 1: filter 2 (Up) identical to row 0, so filtered bytes are 0.
    const pixels = [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255];
    const subRow = pixels.map((value, index) =>
      index < 3 ? value : (value - pixels[index - 3]!) & 0xff,
    );
    const scanlines = Buffer.from([1, ...subRow, 2, ...new Array(12).fill(0)]);
    const analysis = analyzePng(rgbPng(4, 2, scanlines));
    expect(analysis.distinctColors).toBe(4);
    expect(analysis.nonBackgroundFraction).toBe(0.75);
  });

  test("non-PNG and truncated input fail closed", () => {
    expect(() => analyzePng(Buffer.from("not a png").toString("base64"))).toThrow("not a PNG");
    const valid = Buffer.from(rgbPng(4, 4, solidScanlines(4, 4, [0, 0, 0])), "base64");
    expect(() => analyzePng(valid.subarray(0, 20).toString("base64"))).toThrow();
  });
});
