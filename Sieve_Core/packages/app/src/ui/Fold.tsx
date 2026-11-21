/**
 * Folds keep long pages short without hiding anything: every section is a native <details> whose summary says what
 * is inside and how many, and a long text is clamped to a few lines with a toggle. Everything stays in the page (so
 * the browser's find still reaches it, and Chrome opens a fold to show a match); folding only changes what is shown.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

/**
 * How many entries a list may have and still start open. It only chooses a fold's starting state: every entry is
 * always rendered, and Expand all opens every fold.
 */
export const SHORT = 8;

/** Lines a long text shows while clamped (the CSS .clamped max-height is the same number of lines). */
export const CLAMP_LINES = 4;

/** "1 call", "3 calls". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The page's last Expand all or Collapse all: `n` counts presses, so every fold follows each press once. */
type Signal = { n: number; open: boolean } | null;
const FoldSignal = createContext<Signal>(null);

/** Expand all / Collapse all for one page, over every fold and long text inside it, including ones that load later. */
export function FoldPage({ children }: { children: ReactNode }) {
  const [signal, setSignal] = useState<Signal>(null);
  const press = (open: boolean) => setSignal((s) => ({ n: (s?.n ?? 0) + 1, open }));
  return (
    <FoldSignal.Provider value={signal}>
      <div className="fold-tools">
        <button className="small" onClick={() => press(true)}>
          Expand all
        </button>
        <button className="small" onClick={() => press(false)}>
          Collapse all
        </button>
      </div>
      {children}
    </FoldSignal.Provider>
  );
}

/** Open or closed, following the page's Expand all / Collapse all; starts from the last press when there was one. */
function useFollow(start: boolean): [boolean, (open: boolean) => void] {
  const signal = useContext(FoldSignal);
  const [open, setOpen] = useState(signal ? signal.open : start);
  const seen = useRef(signal?.n ?? 0);
  useEffect(() => {
    if (signal && signal.n !== seen.current) {
      seen.current = signal.n;
      setOpen(signal.open);
    }
  }, [signal]);
  return [open, setOpen];
}

const INTERACTIVE = "input, button, a, label, select, textarea";

/**
 * A section that folds. The summary is the title and, after a dash, what is inside and how many. `heading` makes the
 * title a page heading (h2) or a sub-heading (h3). `onOpenChange` hears each change, not the closed start.
 */
export function Fold({
  title,
  info,
  open: start = false,
  heading,
  className,
  onOpenChange,
  children,
}: {
  title: ReactNode;
  info?: ReactNode;
  open?: boolean;
  heading?: "h2" | "h3";
  className?: string;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useFollow(start);
  const told = useRef(false);
  const listener = useRef(onOpenChange);
  listener.current = onOpenChange;
  useEffect(() => {
    if (open === told.current) return;
    told.current = open;
    listener.current?.(open);
  }, [open]);
  // The summary's click is handled here so React's state stays the one truth; a click on a control inside the
  // summary (a rule's switch) does what the control does and leaves the fold as it is.
  const click = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    e.preventDefault();
    setOpen(!open);
  };
  const Heading = heading;
  const label = Heading ? <Heading className="fold-title">{title}</Heading> : <span className="fold-title">{title}</span>;
  return (
    <details className={["fold", heading ? `fold-${heading}` : "", className ?? ""].filter(Boolean).join(" ")} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary onClick={click}>
        {label}
        {info !== undefined && info !== null && info !== "" && <span className="fold-info muted"> — {info}</span>}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

/**
 * A text that may be long: clamped to a few lines with Show all / Show less. The whole text is always in the page.
 * The toggle shows when the text has more lines than the clamp, or when the browser measures it overflowing (a long
 * line wraps), measured again whenever its size changes (a fold opening).
 */
export function LongText({ text, pre = false, className }: { text: string; pre?: boolean; className?: string }) {
  const [all, setAll] = useFollow(false);
  const box = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || all) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, all]);
  const long = overflows || text.split("\n").length > CLAMP_LINES;
  const body = pre ? <pre className={className}>{text}</pre> : <span className={className}>{text}</span>;
  return (
    <div className="long-text">
      {/* Held to the clamp's height until shown in full, so the browser can measure whether it overflows; a short
          text fits inside. "clamped" marks one that is really cut short on screen. */}
      <div ref={box} className={all ? undefined : long ? "clamp clamped" : "clamp"}>
        {body}
      </div>
      {long && (
        <button className="small show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}
