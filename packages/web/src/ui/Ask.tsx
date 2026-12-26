import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./index";

type Question = { title: string; note: ReactNode; /** What pressing it does, in a verb or two. */ yes: string; no?: string; /** For what cannot be undone. */ danger?: boolean };
const AskContext = createContext<((question: Question) => Promise<boolean>) | null>(null);

/** One question at a time, over the page. Escape and a press beside it mean no. */
export function AskProvider({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  const answer = useRef<(yes: boolean) => void>(undefined);
  const [question, setQuestion] = useState<Question | null>(null);
  const ask = useCallback((next: Question) => new Promise<boolean>((resolve) => {
    answer.current?.(false);
    answer.current = resolve;
    setQuestion({ ...next });
  }), []);
  useEffect(() => {
    if (!question || !box.current) return;
    box.current.returnValue = "";
    if (!box.current.open) box.current.showModal();
  }, [question]);
  return (
    <AskContext.Provider value={ask}>
      {children}
      <dialog ref={box} className="ask" aria-labelledby="ask-title" aria-describedby="ask-note"
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close("")}
        onClose={(e) => { answer.current?.(e.currentTarget.returnValue === "yes"); answer.current = undefined; }}>
        {question && (
          <form method="dialog">
            <h2 id="ask-title" className="text-xl leading-snug">{question.title}</h2>
            <div id="ask-note" className="mt-2 text-muted">{question.note}</div>
            <div className="mt-6 grid grid-cols-2 gap-2">
              <Button type="submit" kind="quiet" className="h-12" value="">{question.no ?? "Back"}</Button>
              <Button type="submit" className={`h-12 ${question.danger ? "bg-red! hover:bg-[#8c1f1b]!" : ""}`} value="yes">{question.yes}</Button>
            </div>
          </form>
        )}
      </dialog>
    </AskContext.Provider>
  );
}

export function useAsk() {
  const ask = useContext(AskContext);
  if (!ask) throw new Error("useAsk needs AskProvider");
  return ask;
}
