import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { pictures } from "../src/ui/art";
import { BARE, clearOfText, LEAN, outline, print, widths, type Plate, type View } from "../src/ui/engrave";

const folder = new URL("../public/art/", import.meta.url);
/** Width and height of a plain WebP file. */
const size = (webp: Buffer) => [webp.readUInt16LE(26) & 0x3fff, webp.readUInt16LE(28) & 0x3fff];

/** Stands in for the browser's Path2D and keeps the corners. */
class Path {
  points: [number, number][] = [];
  moveTo(x: number, y: number) { this.points.push([x, y]); }
  lineTo(x: number, y: number) { this.points.push([x, y]); }
  closePath() {}
}
vi.stubGlobal("Path2D", Path);

const done: View = { zoom: 0, ink: 1, relief: 1, light: 1, turn: 0 };
const inks = { dark: "dark", light: "light", tint: 0.17 };
/** Prints one card and returns the corners of each ink. */
function card(plate: Plate | undefined, view: Partial<View> = {}, text = false) {
  const filled: Record<string, Path["points"]> = {};
  const ctx = { clearRect() {}, fillStyle: "", globalAlpha: 1, fill(path: Path) { filled[this.fillStyle] = path.points; } };
  print(ctx as unknown as CanvasRenderingContext2D, 60, 40, 40, plate, inks, { ...done, ...view }, text);
  return filled;
}
const flat = (tone: number): Plate => ({ tones: new Uint8ClampedArray(60 * 40).fill(tone), width: 60, height: 40 });

describe("card pictures", () => {
  it("has a file for every picture, and no others", () => {
    expect(pictures.filter((name) => !existsSync(new URL(`${name}.webp`, folder)))).toEqual([]);
    expect(readdirSync(folder).sort()).toEqual(pictures.map((name) => `${name}.webp`).sort());
  });

  it("has them all in the shape of their card", () => {
    for (const name of pictures) expect([name, ...size(readFileSync(new URL(`${name}.webp`, folder)))]).toEqual([name, ...(name.endsWith("-wide") ? [960, 300] : [480, 320])]);
  });
});

describe("two inks", () => {
  it("prints only the tint on empty paper", () => expect(widths(BARE, 0.17, 1)).toEqual([0.17, 0]));
  it("swells in the shadows and never fills a whole stroke", () => {
    expect(widths(60, 0.17, 1)[0]).toBeGreaterThan(widths(120, 0.17, 1)[0]);
    expect(widths(0, 0.17, 1)[0]).toBeCloseTo(0.94);
  });
  it("prints no light ink while amounts are locked", () => {
    for (let tone = 0; tone < 256; tone++) expect(widths(tone, 0.17, 0)[1]).toBe(0);
    expect(card(flat(255), { light: 0 }).light).toEqual([]);
    expect(card(flat(255)).light!.length).toBeGreaterThan(0);
  });
  it("prints nothing without ink", () => expect(card(flat(0), { ink: 0 })).toEqual({}));
  it("keeps the plain tint when a picture is missing", () => expect(card(undefined).dark!.length).toBeGreaterThan(0));
});

describe("light ink and white text", () => {
  it("stays off the text and is full on the right", () => {
    for (const y of [20, 88, 110, 136, 220]) {
      expect(clearOfText(353 * 0.45, y, 353)).toBe(0);
      expect(clearOfText(353 * 0.85, y, 353)).toBe(1);
    }
  });
  it("clears the same corner on a wide card, not half of it", () => {
    expect(clearOfText(200, 60, 1088, 340)).toBe(0);
    expect(clearOfText(430, 60, 1088, 340)).toBe(1);
  });
});

describe("the outline of a stroke", () => {
  const draw = (halves: number[]) => { const path = new Path(); outline(path as unknown as Path2D, Float32Array.from(halves), halves.length, 100, 0, 1); return path.points; };
  it("needs four corners for a straight stroke, on the slant of the logo", () => {
    const points = draw(Array(50).fill(1));
    expect(points).toHaveLength(4);
    expect((points[0]![0] - points[1]![0]) / (points[1]![1] - points[0]![1])).toBeCloseTo(LEAN);
  });
  it("breaks where there is no ink", () => expect(draw([1, 1, 1, 0, 0, 1, 1, 1])).toHaveLength(8));
  it("stays within a tenth of a pixel of the picture", () => {
    const halves = Array.from({ length: 200 }, (_, i) => 1 + Math.sin(i / 9) * 0.6);
    const points = draw(halves), left = points.slice(0, points.length / 2);
    expect(left.length).toBeLessThan(100);
    halves.forEach((half, y) => {
      const k = Math.max(1, left.findIndex((p) => p[1] >= y)), [a, b] = [left[k - 1]!, left[k]!];
      const x = a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
      expect(Math.abs(x - (100 - LEAN * y - half))).toBeLessThan(0.1);
    });
  });
});

describe("the vault wheel", () => {
  const wheel = { x: 30, y: 20, r: 14, hub: 5, arm: 0.2, half: 2, bar: { from: 28, to: 32, row: 2 } };
  const tones = new Uint8ClampedArray(60 * 40).map((_, i) => (i % 60 > 30 ? 20 : BARE));
  it("turns the print, and only where there is a wheel", () => {
    const plate = { tones, width: 60, height: 40, wheel }, still = card(plate).dark!;
    expect(card(plate, { turn: 0.3 }).dark).not.toEqual(still);
    expect(card({ tones, width: 60, height: 40 }, { turn: 0.3 }).dark).toEqual(still);
  });
});
