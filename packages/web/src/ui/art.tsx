import { useEffect, useState } from "react";
import { calm } from "./motion";

const FILM = "/mark-film.webp";
const SLIP = ["/payslip-blank.webp", "/payslip-strokes.webp"];
const WAIT = 900; // ms. If the pictures take longer than this, the still shows instead.

const load = (src: string) => { const img = new Image(); img.src = src; return img.decode(); };
const soon = <T,>(work: Promise<T>) => Promise.race([work, new Promise<never>((_, late) => setTimeout(late, WAIT))]);

/** Each piece plays once per visit. After that the still shows from the start. */
const fresh = { mark: true, slip: true };

/** "wait" holds the space while the pictures load, "play" runs them, "still" is the finished picture. */
function useEntrance(name: keyof typeof fresh, files: string[]) {
  const [phase, setPhase] = useState<"wait" | "play" | "still">(() => (fresh[name] && !calm() ? "wait" : "still"));
  useEffect(() => {
    if (phase !== "wait") return;
    let here = true;
    soon(Promise.all(files.map(load))).then(() => "play" as const, () => "still" as const).then((next) => {
      if (!here) return;
      fresh[name] = false;
      setPhase(next);
    });
    return () => { here = false; };
  }, [phase, name, files]);
  return [phase, setPhase] as const;
}

const MARK_FILES = [FILM];

/** The 3D logo in the corner of the orange block. It crash zooms into place on the first screen, and again after a payment. */
export function Mark({ again }: { again: boolean }) {
  const [phase, setPhase] = useEntrance("mark", MARK_FILES);
  const now = again && !calm() ? "again" : phase;
  return (
    <span className="hero-art" data-part="mark" data-phase={now} aria-hidden="true">
      <img src="/mark.webp" alt="" width="640" height="640" className="hero-still" />
      {(now === "play" || now === "again") && <span className="hero-film"><img src={FILM} alt="" onAnimationEnd={(e) => now === "play" && e.animationName === "film-down" && setPhase("still")} /></span>}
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
