import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { glyphs } from "../src/ui/glyphs";
import { area, contours, folded, pieces, stroke } from "../src/ui/morph";

type Point = readonly [number, number];

/** Follows the curves of a drawn shape, so the test sees what the eye sees. */
function outline(ops: string[], points: Point[]): Point[] {
  let n = 0;
  const out: Point[] = [];
  for (const op of ops) {
    if (op !== "Q") { out.push(points[n++]!); continue; }
    const [a, b, c] = [out[out.length - 1]!, points[n++]!, points[n++]!];
    for (const t of [0.25, 0.5, 0.75, 1]) out.push([0, 1].map((k) => (1 - t) ** 2 * a[k]! + 2 * t * (1 - t) * b[k]! + t * t * c[k]!) as unknown as Point);
  }
  return out;
}

const digits = Object.entries(glyphs).flatMap(([font, set]) => Object.entries(set).filter(([char]) => /\d/.test(char)).map(([char, path]) => [font, char, path] as const));

describe.each(["Geist", "Inter"])("amounts that unlock in %s", (font) => {
  it.each(digits)("%s %s starts as a full, sharp stroke", (_font, _char, path) => {
    const shapes = contours(path), ys = shapes.flatMap((s) => s.points.map((p) => p[1]));
    const box = { top: Math.min(...ys), bottom: Math.max(...ys) }, full = Math.abs(area(stroke(0)));
    for (const shape of shapes) expect(Math.abs(area(outline(shape.ops, folded(shape, box, stroke(0))))) / full).toBeCloseTo(shape.hole ? 0 : 1, 3);
  });

  it.each(["5.00", "420.00", "9,000.00", "10,000.00", "1,234,567.89"])("%s uses all six strokes and ends on every figure", (text) => {
    const at = [...text].map((_, i) => i * 10);
    const parts = pieces(font, { text, at, width: 100, sign: 0 }, 16, { strokes: 0, figures: 0 });
    const starts = new Set(parts.map((p) => p.wait));
    expect(starts.size).toBe(6);
    const ends = new Set(parts.map((p) => Math.floor(Math.min(...p.to.map(([x]) => x)) / 10)));
    expect([...ends].sort((a, b) => a - b)).toEqual(at.map((x) => x / 10));
  });

  it("draws the strokes where the style sheet does", () => {
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(css).toContain(".lock { display: inline-flex; gap: 0.2em; padding-inline: 0.18em; vertical-align: -0.06em; }");
    expect(css).toContain(".lock i { width: 0.55em; height: 0.82em; background: currentColor; transform: skewX(-23.6deg); }");
  });
});
