import { useLayoutEffect, useRef, type RefObject } from "react";
import { glyphs } from "./glyphs";
import { calm } from "./motion";

type Point = readonly [number, number];
type Contour = { ops: string[]; points: Point[]; on: boolean[]; hole: boolean }; // "on" marks the points the line runs through. The rest bend it.

// The size of a locked amount, in em. Keep these the same as .lock in index.css.
const WIDTH = 0.55, HEIGHT = 0.82, GAP = 0.2, PAD = 0.18, DROP = 0.06, STROKES = 6;
const LEAN = (HEIGHT * Math.tan((23.6 * Math.PI) / 180)) / 2;
export const LOCK_WIDTH = STROKES * WIDTH + (STROKES - 1) * GAP + 2 * PAD;

/** The corners of one locked stroke, clockwise from the top left. The baseline is y = 0. */
export function stroke(i: number): Point[] {
  const x = PAD + i * (WIDTH + GAP);
  return [[x + LEAN, DROP - HEIGHT], [x + WIDTH + LEAN, DROP - HEIGHT], [x + WIDTH - LEAN, DROP], [x - LEAN, DROP]];
}

const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const area = (points: Point[]) => points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]!; return sum + x * ny - nx * y; }, 0) / 2;

/** Splits a glyph into closed shapes. A shape that turns the other way is a hole. */
export function contours(path: string): Contour[] {
  const shapes = path.split("M").slice(1).map((part) => {
    const ops = ["M", ...(part.match(/[LQ]/g) ?? [])];
    const numbers = part.match(/-?\d+/g)!.map((n) => Number(n) / 1000);
    return { ops, on: ops.flatMap((op) => (op === "Q" ? [false, true] : [true])), points: numbers.flatMap((n, i) => (i % 2 ? [] : [[n, numbers[i + 1]!] as const])) };
  });
  const turn = Math.sign(shapes.map((s) => area(s.points)).reduce((big, a) => (Math.abs(a) > Math.abs(big) ? a : big), 0));
  return shapes.map((s) => ({ ...s, hole: Math.sign(area(s.points)) !== turn }));
}

/** Where each point of a glyph sits while it is still a stroke. Corners go to corners. Holes start as a closed slit. */
export function folded(shape: Contour, box: { top: number; bottom: number }, corners: Point[]): Point[] {
  const { points, on } = shape;
  if (shape.hole)
    return points.map(([, y]) => {
      const t = 0.25 + ((y - box.top) / (box.bottom - box.top)) / 2;
      return between(between(corners[0]!, corners[1]!, 0.5), between(corners[3]!, corners[2]!, 0.5), t);
    });
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const nearest = ([x, y]: Point) => { const far = points.map((p, i) => (on[i] ? Math.hypot(p[0] - x, p[1] - y) : Infinity)); return far.indexOf(Math.min(...far)); };
  const anchors = [nearest([left, top]), nearest([right, top]), nearest([right, bottom]), nearest([left, bottom])];
  const n = points.length, out: Point[] = [];
  for (let side = 0; side < 4; side++) {
    const from = anchors[side]!, count = (anchors[(side + 1) % 4]! - from + n) % n;
    const steps = [0];
    for (let k = 1; k <= count; k++) { const a = points[(from + k - 1) % n]!, b = points[(from + k) % n]!; steps.push(steps[k - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    for (let k = 0; k < count; k++) out[(from + k) % n] = between(corners[side]!, corners[(side + 1) % 4]!, steps[k]! / steps[count]!);
  }
  return out;
}

const cache = new Map<string, { shapes: Contour[]; top: number; bottom: number }>();
function glyph(family: string, char: string) {
  const key = family + char;
  let found = cache.get(key);
  if (!found) {
    const shapes = contours(glyphs[family]![char]!);
    const ys = shapes.flatMap((s) => s.points.map((p) => p[1]));
    cache.set(key, (found = { shapes, top: Math.min(...ys), bottom: Math.max(...ys) }));
  }
  return found;
}

type Layout = { text: string; at: number[]; width: number; sign: number };
type Piece = { ops: string[]; from: Point[]; to: Point[]; wait: number };

/** Pairs strokes with figures. More figures than strokes: a stroke splits. Fewer: two strokes join. Commas and points drip off a stroke's foot. */
export function pieces(family: string, layout: Layout, size: number, shift: { strokes: number; figures: number }): Piece[] {
  const digits = [...layout.text].flatMap((char, i) => (/\d/.test(char) ? [{ char, i }] : []));
  const count = Math.max(digits.length, STROKES);
  const place = (points: Point[], x: number) => points.map(([px, py]): Point => [px * size + x, py * size]);
  const add = (char: string, i: number, strokeIndex: number, mark: boolean) => {
    const { shapes, ...box } = glyph(family, char);
    const corners = stroke(strokeIndex);
    return shapes.map((shape) => ({
      ops: shape.ops,
      from: place(mark ? shape.points.map(() => corners[2]!) : folded(shape, box, corners), shift.strokes),
      to: place(shape.points, layout.at[i]! + shift.figures),
      wait: strokeIndex / (STROKES - 1),
    }));
  };
  return [
    ...Array.from({ length: count }, (_, k) => { const { char, i } = digits[Math.floor((k * digits.length) / count)]!; return add(char, i, Math.floor((k * STROKES) / count), false); }),
    ...[...layout.text].map((char, i) => (/[,.]/.test(char) ? add(char, i, Math.min(STROKES - 1, Math.floor((digits.filter((d) => d.i < i).length * STROKES) / digits.length)), true) : [])),
  ].flat();
}

const ease = (t: number) => (t < 0.5 ? 8 * t ** 4 : 1 - (2 - 2 * t) ** 4 / 2); // the same curve as --ease-in-out
const TURN = 380, WAVE = 110; // ms
export const LENGTH = TURN + WAVE;
/** Locking is quicker than unlocking. */
export const BACK = 1.8;

function measure(box: HTMLElement, text: string): Layout | undefined {
  const node = box.querySelector("span")?.firstChild;
  if (!(node instanceof Text)) return undefined;
  const { left, width } = box.getBoundingClientRect();
  const range = document.createRange();
  const at = [...text].map((_, i) => { range.setStart(node, i); range.setEnd(node, i + 1); return range.getBoundingClientRect().left - left; });
  const before = box.previousSibling; // a minus sign, which a locked amount does not have
  if (before instanceof Text) range.selectNodeContents(before);
  return { text, at, width, sign: before instanceof Text ? left - range.getBoundingClientRect().left : 0 };
}

/** Turns locked strokes into figures and back. Changing direction half way carries on from where the shapes are. What stands beside the amount, like its unit, moves along. */
export function useMorph(ref: RefObject<HTMLElement | null>, text?: string, beside?: RefObject<HTMLElement | null>) {
  const state = useRef<{ text?: string; layout?: Layout; head: number }>({ text, head: text === undefined ? 0 : LENGTH });
  useLayoutEffect(() => {
    const box = ref.current!, now = state.current;
    const turned = (now.text === undefined) !== (text === undefined);
    now.text = text;
    if (text !== undefined) now.layout = measure(box, text);
    const open = text !== undefined, end = open ? LENGTH : 0;
    const place = box.getBoundingClientRect(), style = getComputedStyle(box);
    const family = style.fontFamily.split(",")[0]!.replace(/"| Variable/g, "");
    const visible = place.width > 0 && place.bottom > 0 && place.top < innerHeight;
    if (!turned || !now.layout || !glyphs[family] || !visible || calm()) {
      now.head = end;
      return;
    }

    const size = parseFloat(style.fontSize);
    const spare = now.layout.width - LOCK_WIDTH * size;
    const shift = /right|end/.test(style.textAlign) ? spare : -now.layout.sign; // figures and strokes meet on the side the text is aligned to
    const parts = pieces(family, now.layout, size, open ? { strokes: shift, figures: 0 } : { strokes: 0, figures: -shift });
    const unit = beside?.current;
    const follows = !!unit && unit.getBoundingClientRect().left >= place.right; // not when it wrapped to the next line
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    svg.setAttribute("aria-hidden", "true");
    svg.append(path);
    box.prepend(svg);
    box.dataset.morph = "";

    const turn = (wait: number) => ease(Math.min(1, Math.max(0, (now.head - wait * WAVE) / TURN)));
    const draw = () => {
      path.setAttribute("d", parts.map(({ ops, from, to, wait }) => {
        const t = turn(wait);
        let n = 0;
        const point = () => { const [x, y] = between(from[n]!, to[n++]!, t); return `${x.toFixed(2)} ${y.toFixed(2)}`; };
        return `${ops.map((op) => op + (op === "Q" ? `${point()} ${point()}` : point())).join("")}Z`;
      }).join(""));
      if (follows) unit.style.translate = `${(spare * (turn(1) - (open ? 1 : 0))).toFixed(2)}px`;
    };
    const stop = () => { cancelAnimationFrame(frame); svg.remove(); delete box.dataset.morph; unit?.style.removeProperty("translate"); };
    let before: number | undefined;
    const tick = (time: number) => {
      before ??= time + (open ? (place.top / innerHeight) * 160 : 0); // a list opens from the top down
      const passed = Math.max(0, time - before);
      if (passed) before = time;
      now.head += open ? passed : -passed * BACK;
      if (open ? now.head >= end : now.head <= end) { now.head = end; stop(); return; }
      draw();
      frame = requestAnimationFrame(tick);
    };
    draw();
    let frame = requestAnimationFrame(tick);
    return stop;
  }, [ref, text]);
}
