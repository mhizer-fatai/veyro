import { useLayoutEffect, useRef, type RefObject } from "react";
import { print, type Inks, type Plate, type View } from "./engrave";
import { BACK, ease, LENGTH } from "./morph";
import { calm } from "./motion";

/** What a screen is about, from real paydays of the 1940s. Sources are in the README. */
export const pictures = ["queue", "slip", "queue-wide", "slip-wide", "typewriter", "badge", "vault", "ledger"] as const;
export type ArtName = (typeof pictures)[number];

const onOrange: Inks = { dark: "#6b2304", light: "#ffd2b0", tint: 0.17 };
const onPaper: Inks = { dark: "#c2470a", light: "#ffffff", tint: 0.07 };
const details: Partial<Record<ArtName, Partial<Plate>>> = { vault: { wheel: { x: 365.3, y: 160, r: 114, hub: 57.5, arm: -0.131, half: 9, bar: { from: 348, to: 376, row: 61 } } }, ledger: { spare: 90 } };
const WAIT = 900; // ms. A picture that takes longer than this fades in instead of zooming in
const SWING = 230; // ms. By then a whip pan has the new page in place

const plates = new Map<ArtName, Plate>();
const loading = new Map<ArtName, Promise<Plate>>();
function load(name: ArtName) {
  const work = loading.get(name) ?? (async () => {
    const img = new Image();
    img.src = `/art/${name}.webp`;
    await img.decode();
    const { naturalWidth: width, naturalHeight: height } = img;
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, width, height);
    const plate: Plate = { tones: new Uint8ClampedArray(width * height).map((_, i) => data[i * 4]!), width, height, ...details[name] };
    plates.set(name, plate);
    return plate;
  })();
  loading.set(name, work);
  work.catch(() => loading.delete(name)); // try again next time
  return work;
}
/** All of them together are smaller than one photo, so every card has its picture ready. */
if (typeof Image !== "undefined") pictures.forEach((name) => void load(name).catch(() => {}));

/** Each picture zooms in once per visit. After that it is just there. */
const seen = new Set<ArtName>();

const out = (t: number) => 1 - (1 - t) ** 4;
const into = (t: number) => t * t;
type Move = { key: keyof View; to: number; at: number; time: number; ease: (t: number) => number; from?: number };

/** Prints on one canvas and moves the print. Every move starts from where the print is, so a new one can take over at any time. With words given, it prints on paper, below them. A poster is as large as the screen: it prints on orange, in thicker strokes, and on a wide screen it stands beside the words and below their first line. */
function press(canvas: HTMLCanvasElement, words?: HTMLElement | null, poster = false) {
  const ctx = canvas.getContext("2d")!;
  const view: View = { zoom: 0, ink: 1, relief: 1, light: 0, turn: 0 };
  const born = performance.now(), landed = /next|back/.test(document.documentElement.dataset.move ?? "") ? born + SWING : born;
  let plate: Plate | undefined, wanted: ArtName | undefined, lit = false, shown = false, moves: Move[] = [], cue: { at: number; run: () => void } | undefined, frame = 0, stale = true;

  const measure = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (poster && words) {
      const wide = width >= 1024, above = (wide ? words.firstElementChild : words) as HTMLElement, unit = wide ? width / 900 : 1;
      const room = height - above.offsetTop - above.offsetHeight - 24;
      return { width: width / unit, height: height / unit, tall: Math.min(room, width * (wide ? 0.28 : 1.15)) / unit, pixels: (devicePixelRatio || 1) * unit };
    }
    const below = words && width < 640 ? height - words.offsetTop - words.offsetHeight : height; // on a wide screen the picture stands beside the words
    return { width, height, tall: Math.min(below, width * 1.15), pixels: devicePixelRatio || 1 };
  };
  let size = measure();
  /** While something moves, a print takes fewer pixels and follows the picture less closely, so a slow phone keeps up. The last print of a move is a full one. */
  const draw = () => {
    stale = false;
    const { width, height, tall, pixels } = size, moving = moves.some((move) => move.from !== undefined), ratio = Math.min(moving ? 2 : 3, pixels);
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    print(ctx, width, height, tall, plate, words && !poster ? onPaper : onOrange, view, !words, moving ? 2 : 1);
  };
  const tick = (now: number) => {
    frame = 0;
    if (cue && now >= cue.at) { const { run } = cue; cue = undefined; run(); }
    for (const move of moves) {
      if (now < move.at) continue;
      move.from ??= view[move.key];
      view[move.key] = move.from + (move.to - move.from) * move.ease(Math.min(1, (now - move.at) / move.time));
      stale = true;
    }
    moves = moves.filter((move) => now < move.at + move.time);
    if (stale) draw();
    if (moves.length || cue) frame ||= requestAnimationFrame(tick);
    else if (wanted) seen.add(wanted);
  };
  const move = (key: keyof View, to: number, time: number, wait = 0, curve = ease) => {
    moves = [...moves.filter((m) => m.key !== key), { key, to, at: performance.now() + wait, time, ease: curve }];
    frame ||= requestAnimationFrame(tick);
  };
  const shine = (time = lit ? LENGTH : LENGTH / BACK, wait = 0) => {
    if (calm()) time = 200;
    move("light", lit ? 1 : 0, time, wait);
    if (plate?.wheel && !calm()) move("turn", lit ? 1 : 0, time * 1.6, wait);
  };

  /** Puts a picture on the press. `arrive` says how it comes in: at once, out of the plain tint, or out of the lens. */
  const put = (name: ArtName, next: Plate, arrive: "still" | "rise" | "zoom") => {
    if (name !== wanted) return; // another picture was asked for while this one loaded
    plate = next;
    stale = true;
    Object.assign(view, { zoom: 0, relief: 1, light: lit ? 1 : 0, turn: 0 });
    if (arrive === "still") return void seen.add(name);
    if (arrive === "rise") { view.relief = 0; return move("relief", 1, 300); }
    // Crash zoom: the first strokes are as large as the ones that hide an amount. Then the light ink prints. After a whip pan it waits until the page is there.
    const wait = Math.max(0, landed - performance.now());
    Object.assign(view, { zoom: 4.4, light: 0 });
    move("zoom", 0, 900, wait, out);
    shine(420, wait + 440);
  };
  const ask = (name: ArtName, arrive: "still" | "rise" | "zoom") => {
    const ready = plates.get(name);
    if (ready) return void put(name, ready, arrive);
    load(name).then((next) => { put(name, next, arrive === "zoom" && performance.now() - born < WAIT ? "zoom" : "rise"); frame ||= requestAnimationFrame(tick); }, () => {}); // no picture: the card keeps its plain tint
  };

  return {
    /** The camera rushes at the picture until only plain orange is left. */
    leave() {
      if (calm()) return;
      move("zoom", 6, 460, 0, into);
      move("ink", 0, 180, 280);
    },
    /** A payment: the print rushes past the lens, "Payment sent" stands on plain orange, and the next picture comes back out of the strokes. useJustPaid in Run.tsx lasts as long as this. */
    pay(name: ArtName) {
      wanted = name;
      moves = moves.filter((m) => m.key !== "relief");
      view.relief = 1;
      if (calm()) move("ink", 0, 200);
      else { move("zoom", 6, 460, 0, into); move("ink", 0, 180, 280); }
      cue = { at: performance.now() + 1500, run: () => {
        ask(name, calm() ? "still" : "zoom");
        move("ink", 1, 200);
      } };
    },
    show(name: ArtName | undefined, open: boolean) {
      const turned = lit !== open, late = shown;
      lit = open;
      shown = true;
      if (name && name !== wanted) {
        const before = wanted;
        wanted = name;
        if (before) { move("relief", 0, 160); cue = { at: performance.now() + 170, run: () => ask(name, "rise") }; }
        else if (!calm() && !seen.has(name) && document.documentElement.dataset.move !== "match") ask(name, "zoom");
        else ask(name, late ? "rise" : "still");
      } else if (turned) shine();
      draw();
    },
    /** For a new size or a new number of pixels. */
    fit() {
      const now = measure();
      if (Object.keys(now).every((key) => now[key as keyof typeof now] === size[key as keyof typeof size])) return;
      size = now;
      draw();
    },
    stop: () => cancelAnimationFrame(frame),
  };
}

/** The picture on a card, printed over all of it in the strokes of the logo. While amounts are locked it prints in one ink. Unlocking brings the second. */
export function Art({ name, open = true, news = false, words, poster = false, leaving = false }: { name?: ArtName; open?: boolean; news?: boolean; words?: RefObject<HTMLElement | null>; poster?: boolean; leaving?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const machine = useRef<ReturnType<typeof press>>(undefined);
  const told = useRef(false);
  useLayoutEffect(() => {
    const on = (machine.current = press(canvas.current!, words?.current, poster));
    const watch = new ResizeObserver(on.fit);
    watch.observe(canvas.current!);
    if (words?.current) watch.observe(words.current);
    window.addEventListener("resize", on.fit); // zooming the page changes the pixels, not the size
    return () => { on.stop(); watch.disconnect(); window.removeEventListener("resize", on.fit); };
  }, [words, poster]);
  useLayoutEffect(() => {
    if (news && !told.current && name) machine.current!.pay(name);
    told.current = news;
    machine.current!.show(name, open);
  }, [name, open, news, words, poster]);
  useLayoutEffect(() => { if (leaving) machine.current!.leave(); }, [leaving]);
  return <canvas ref={canvas} className="art" aria-hidden="true" />;
}
