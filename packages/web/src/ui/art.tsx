import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { calm } from "./motion";
import { BACK, LENGTH } from "./morph";

const SLIP = ["/payslip-blank.webp", "/payslip-strokes.webp"];
const WAIT = 900; // ms. If the pictures take longer than this, the finished one shows instead.

/** What a screen is for, as a picture in its card. */
export const pictures = ["payday", "envelope", "calculator", "wallet", "cashbox"] as const;
export type ArtName = (typeof pictures)[number];
/** These open when the amounts unlock. */
const lids: readonly ArtName[] = ["envelope", "cashbox"];
const PAYMENT = ["envelope-sent", "envelope-back", "envelope-in"];
/** Every file the cards use. The films come from the same 3D scenes as the pictures, and end exactly on them. */
export const files = [...pictures.flatMap((name) => (lids.includes(name) ? [name, `${name}-open`, `${name}-in`, `${name}-opens`] : [name, `${name}-in`])), ...PAYMENT.slice(0, 2)];
const src = (file: string) => `/art/${file}.webp`;

const kept = new Map<string, HTMLImageElement>(); // decoded pictures stay ready while the app is open
function load(url: string) {
  const img = kept.get(url) ?? new Image();
  if (!kept.has(url)) img.src = url;
  kept.set(url, img);
  return img.decode().catch((error) => { kept.delete(url); throw error; });
}
const soon = <T,>(work: Promise<T>) => Promise.race([work, new Promise<never>((_, late) => setTimeout(late, WAIT))]);

/** Gets the payment films ready while the company still reads the figures, so they start the moment the chain confirms. */
export const readyPayment = () => { if (!calm()) void Promise.allSettled(PAYMENT.map((file) => load(src(file)))); };

/** Each picture arrives once per visit. After that it is just there. */
const seen = new Set<string>();

/** "wait" holds the space while the pictures load, "play" runs them, "still" is the finished picture. A match cut brings its own picture along. */
function useEntrance(name: string, urls: string[]) {
  const [phase, setPhase] = useState<"wait" | "play" | "still">(() => (seen.has(name) || calm() || document.documentElement.dataset.move === "match" ? "still" : "wait"));
  useEffect(() => {
    if (phase !== "wait") return void seen.add(name);
    let here = true;
    soon(Promise.all(urls.map(load))).then(() => "play" as const, () => "still" as const).then((next) => here && setPhase(next));
    return () => { here = false; };
  }, [phase, name, urls]);
  return [phase, setPhase] as const;
}

/** A film is a sheet of frames, read like a page. One animation steps through them all, so no frame can come out of order. */
function run(sheet: Element, side: number, timing: KeyframeAnimationOptions) {
  const count = side * side;
  const frame = (i: number, offset = i / count) => ({ offset, easing: "step-end", transform: `translate(${(i % side) * (-100 / side)}%, ${Math.floor(i / side) * (-100 / side)}%)` });
  return sheet.animate([...Array.from({ length: count }, (_, i) => frame(i)), frame(count - 1, 1)], { fill: "both", ...timing });
}

/** Opens the envelope or the cash box in step with the figures, and shuts it when they lock. Changing direction half way carries on from there. */
function useLid(box: RefObject<HTMLElement | null>, open: boolean) {
  const before = useRef(open);
  const film = useRef<Animation>(undefined);
  useLayoutEffect(() => {
    if (before.current === open) return;
    before.current = open;
    const el = box.current, sheet = el?.querySelector<HTMLImageElement>(".lid img");
    if (!el || !sheet?.complete || !sheet.naturalWidth || calm()) return; // no film yet: the picture just changes
    film.current ??= run(sheet, 4, { duration: LENGTH });
    el.dataset.lid = "";
    film.current.updatePlaybackRate(open ? 1 : -BACK);
    film.current.play();
    film.current.finished.then(() => { delete el.dataset.lid; }, () => {});
  }, [box, open]);
}

/** Runs once. The move that goes with the frames, "fall" or "fly", is in index.css. */
function Film({ file, move, time = 900, wait = 0, onEnd }: { file: string; move: "fall" | "fly"; time?: number; wait?: number; onEnd?: () => void }) {
  const sheet = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const film = run(sheet.current!, 5, { duration: time, delay: wait });
    film.onfinish = () => onEnd?.();
    return () => film.cancel();
  }, []);
  return <span className={`${move} film`} style={{ "--time": `${time}ms`, "--wait": `${wait}ms` } as CSSProperties}><img ref={sheet} src={src(file)} alt="" decoding="sync" /></span>;
}

const Still = ({ file, now }: { file: string; now: boolean }) => <img src={src(file)} alt="" width="560" height="448" className="hero-still" data-now={now ? "" : undefined} decoding="sync" />;

/** A payment went through: the payslip slides in, the flap shuts, and the envelope flies out past the lens. The next one lands as the figures return.
    useJustPaid in Run.tsx lasts as long as this does. */
function Payment({ open }: { open: boolean }) {
  const [wasOpen] = useState(open);
  return (
    <>
      {wasOpen ? <Film file="envelope-sent" move="fly" time={620} /> : <span className="fly"><Still file="envelope" now /></span>}
      <Film file={wasOpen ? "envelope-back" : "envelope-in"} move="fall" wait={1500} />
    </>
  );
}

/** The picture in the corner of a card. It crash zooms into place the first time, opens and shuts with the amounts, and carries the news of a payment. */
export function Art({ name, open, news }: { name: ArtName; open: boolean; news: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const [entrance] = useState(() => [src(`${name}-in`)]);
  const [phase, setPhase] = useEntrance(name, entrance);
  const hasLid = lids.includes(name), isOpen = hasLid && open;
  useLid(box, isOpen);
  useEffect(() => { if (hasLid && phase === "still" && !calm()) void load(src(`${name}-opens`)).catch(() => {}); }, [hasLid, phase, name]); // ready before the amounts unlock
  const sending = news && !calm();
  useEffect(() => { if (sending) setPhase("still"); }, [sending, setPhase]); // the news replaces an arrival that still runs
  return (
    <span ref={box} className="hero-art" data-part="mark" data-phase={sending ? "news" : phase} aria-hidden="true">
      <Still file={name} now={!isOpen} />
      {hasLid && <><Still file={`${name}-open`} now={isOpen} /><span className="film lid"><img src={src(`${name}-opens`)} alt="" decoding="sync" fetchPriority="low" /></span></>}
      {sending ? <Payment open={isOpen} /> : phase === "play" && <Film file={`${name}-in`} move="fall" onEnd={() => setPhase("still")} />}
    </span>
  );
}

/** The payslip on empty screens. Its five strokes land on the paper one by one. */
export function PayslipArt() {
  const [phase] = useEntrance("slip", SLIP);
  return (
    <span className="slip-art" data-phase={phase} aria-hidden="true">
      {phase === "play" ? <><img src={SLIP[0]} alt="" width="640" height="711" />{[0, 1, 2, 3, 4].map((i) => <i key={i} />)}</> : <img src="/payslip.webp" alt="" width="640" height="711" />}
    </span>
  );
}
