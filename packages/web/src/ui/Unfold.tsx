import { useState, type ReactNode } from "react";

/** A part that folds out below the button that opens it. Its content is made the first time it opens, and stays while it folds back in. */
export function Unfold({ id, open, children }: { id: string; open: boolean; children: () => ReactNode }) {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  return <div id={id} className="unfold" data-open={open ? "" : undefined}><div>{seen && children()}</div></div>;
}
