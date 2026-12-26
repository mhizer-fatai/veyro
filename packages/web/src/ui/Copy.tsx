import { Check, Copy as CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { buttonLook } from "./index";

/** Copies a text, and says so only once the browser has done it. */
export function Copy({ text, children, look = buttonLook("quiet") }: { text: string; children: string; look?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2400);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("done"); } catch { setState("failed"); }
  };
  return (
    <button type="button" onClick={copy} className={look} title={text}>
      {state === "done" ? <Check aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
      <span role="status">{state === "done" ? "Copied" : state === "failed" ? "Could not copy" : children}</span>
    </button>
  );
}
export const copyLink = "inline-flex h-11 items-center gap-1.5 text-sm font-medium text-brand underline-offset-4 whitespace-nowrap hover:underline [&_svg]:size-4";
