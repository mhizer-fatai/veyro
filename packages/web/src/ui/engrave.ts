/** Prints a picture in slanted strokes, as on a banknote. It is the broken stroke of the logo, the one that also hides a locked amount.
    A stroke swells where the picture is dark. Where the picture is bright, a second, light ink takes over. */

/** How far a stroke moves sideways for each step down. From public/logo.svg. */
export const LEAN = 2.84 / 6.5;
const PITCH = 3.6; // px from one stroke to the next
/** The tone of empty paper in public/art, from 0 to 255. Lower is shadow, higher is light. */
export const BARE = 158;

/** A picture as tones, row by row, in its own pixels. A narrow card cuts off its left side, but no more than `spare`. */
export type Plate = { tones: Uint8ClampedArray; width: number; height: number; spare?: number; wheel?: Wheel };
/** The part of a picture that can turn: a hub with six handles, in front of an upright bar. x and y are its middle, r is its reach, arm the angle of the first handle and half its half width.
    For the bar: where it starts and ends, and a row where nothing covers it. */
export type Wheel = { x: number; y: number; r: number; hub: number; arm: number; half: number; bar: { from: number; to: number; row: number } };
/** tint is how wide a stroke prints on empty paper, as a share of the pitch. */
export type Inks = { dark: string; light: string; tint: number };
/** What can move. zoom: doublings, 0 is the finished print. ink: how much of all ink. relief: how far the picture stands out from the plain tint. light: how much of the light ink. turn: turns of the wheel. */
export type View = { zoom: number; ink: number; relief: number; light: number; turn: number };

const smooth = (from: number, to: number, x: number) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };

/** How wide each ink prints for a tone, as a share of the pitch. */
export function widths(tone: number, tint: number, light: number): [dark: number, light: number] {
  if (tone <= BARE) return [tint + (0.94 - tint) * ((BARE - tone) / BARE) ** 0.85, 0];
  const t = (tone - BARE) / (255 - BARE);
  return [tint * (1 - smooth(0, 0.3, t)), light * 0.84 * smooth(0.12, 1, t) ** 0.8];
}

/** How much light ink may print at a spot on an orange card. None behind its text: the text is white. The figure on top is wider than the lines below it. */
export function clearOfText(x: number, y: number, card: number, height = card) {
  const width = Math.min(card, height * 1.55); // a wide card keeps its words in the same corner
  const top = smooth(0.62 * width, 0.8 * width, x), below = smooth(0.5 * width, 0.64 * width, x);
  return top + (below - top) * smooth(88, 136, y);
}

const THIN = 0.05, HAIR = 0.05; // px. A stroke thinner than this is not drawn. An edge may stray this far from the picture, for each px of a step.
const corners: number[] = [];
/** Adds one ink of one stroke to a path. `halves` is half its width at every step down. Points on a straight line are left out, so a card takes a few thousand corners and a slow phone keeps up. */
export function outline(path: Path2D, halves: Float32Array, count: number, start: number, from: number, step: number) {
  for (let i = 0; i < count; i++) {
    if (halves[i]! < THIN) continue;
    let last = i, least = -Infinity, most = Infinity; // the slopes that still pass within a hair of every point since the last corner
    corners.length = 0;
    corners.push(i);
    for (i++; i < count && halves[i]! >= THIN; i++) {
      let far = i - last, slope = (halves[i]! - halves[last]!) / far;
      if (slope < least || slope > most) {
        corners.push((last = i - 1));
        far = 1;
        slope = halves[i]! - halves[last]!;
        least = -Infinity;
        most = Infinity;
      }
      const spare = (HAIR * step) / far;
      if (slope - spare > least) least = slope - spare;
      if (slope + spare < most) most = slope + spare;
    }
    if (last < i - 1) corners.push(i - 1);
    if (corners.length < 2) continue;
    for (let k = 0; k < corners.length * 2; k++) { // down the left edge, then up the right one
      const right = k >= corners.length, at = corners[right ? corners.length * 2 - 1 - k : k]!, y = from + at * step, x = start - LEAN * y + (right ? halves[at]! : -halves[at]!);
      if (k) path.lineTo(x, y);
      else path.moveTo(x, y);
    }
    path.closePath();
  }
}

/** Draws the strokes of a card. The picture stands in the bottom right corner, `tall` px high. `step` is how closely it follows each stroke, in px. */
export function print(ctx: CanvasRenderingContext2D, width: number, height: number, tall: number, plate: Plate | undefined, inks: Inks, view: View, text: boolean, step = 1) {
  ctx.clearRect(0, 0, width, height);
  if (view.ink <= 0) return;
  const near = 2 ** view.zoom, pitch = PITCH * near;
  const size = plate ? tall / plate.height : 1;
  const left = plate ? Math.max(width - plate.width * size, -(plate.spare ?? plate.width) * size) : 0, top = plate ? height - plate.height * size : 0;
  // The zoom goes for the subject. x0 and y0 are where the card's corner falls in the finished print.
  const toward = plate ? [left + plate.width * size * 0.73, top + plate.height * size * 0.55] : [width / 2, height / 2];
  const x0 = toward[0]! * (1 - 1 / near), y0 = toward[1]! * (1 - 1 / near);
  const table = Array.from({ length: 256 }, (_, tone) => widths(BARE + (tone - BARE) * view.relief, inks.tint, view.light));
  const angle = view.turn * Math.PI * 2, cos = Math.cos(angle), sin = Math.sin(angle), wheel = angle ? plate?.wheel : undefined;

  const tone = (x: number, y: number) => {
    if (!plate) return BARE;
    let u = (x - left) / size, v = (y - top) / size;
    if (u < 0 || v < 0) return BARE;
    if (wheel) {
      const du = u - wheel.x, dv = v - wheel.y, far = Math.hypot(du, dv);
      if (far < wheel.r) {
        const a = du * cos + dv * sin, b = dv * cos - du * sin; // where this spot of the wheel was before it turned
        if (far < wheel.hub || Math.abs(Math.sin(3 * (Math.atan2(b, a) - wheel.arm))) * far < 3 * wheel.half) { u = wheel.x + a; v = wheel.y + b; }
        else if (u > wheel.bar.from && u < wheel.bar.to) v = wheel.bar.row;
        else return BARE;
      }
    }
    u = Math.min(u, plate.width - 1.001);
    v = Math.min(v, plate.height - 1.001);
    const a = u | 0, b = v | 0, fu = u - a, fv = v - b, i = b * plate.width + a, { tones } = plate, below = i + plate.width;
    return (tones[i]! * (1 - fu) + tones[i + 1]! * fu) * (1 - fv) + (tones[below]! * (1 - fu) + tones[below + 1]! * fu) * fv;
  };

  const paths = [new Path2D(), new Path2D()] as const;
  const halves = [0, 1].map(() => new Float32Array(Math.ceil(height / step) + 4)) as [Float32Array, Float32Array];
  // Strokes count from the card's own corner, so two cards of one size share the same lines.
  const first = Math.floor((x0 + LEAN * y0) / PITCH), last = Math.ceil((x0 + width / near + LEAN * (y0 + height / near)) / PITCH);
  for (let n = first; n <= last; n++) {
    const start = (n * PITCH - LEAN * y0 - x0) * near; // where the stroke crosses the card's top edge
    const from = Math.max(-1, (start - width - pitch) / LEAN), to = Math.min(height + step, (start + pitch) / LEAN);
    let count = 0;
    for (let y = from; y <= to; y += step, count++) {
      const px = x0 + (start - LEAN * y) / near, py = y0 + y / near;
      const [dark, light] = table[Math.round(tone(px, py))]!;
      halves[0][count] = (dark * pitch) / 2;
      halves[1][count] = ((light && text ? light * clearOfText(px, py, width, width > height * 2.5 ? height : width) : light) * pitch) / 2;
    }
    outline(paths[0], halves[0], count, start, from, step);
    outline(paths[1], halves[1], count, start, from, step);
  }
  ctx.globalAlpha = view.ink;
  ctx.fillStyle = inks.dark;
  ctx.fill(paths[0]);
  ctx.fillStyle = inks.light;
  ctx.fill(paths[1]);
  ctx.globalAlpha = 1;
}
