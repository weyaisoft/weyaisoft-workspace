/**
 * The layer stack (redesign, owner approved 2026-11-23): Sieve's layers drawn as a stack of sieve trays, the core at
 * the bottom and the repo on top, as a value passes through them. A tray that holds the value is filled; the one whose
 * value counts is brass. Beside it, that layer's name. The page's layers come from the overview (LayersContext); with
 * none known yet, the stack is drawn from the layers named.
 */
import { createContext, useContext } from "react";

export const LayersContext = createContext<string[]>([]);

/** "extension:guards" reads as "guards" beside the stack; the full name is in its description. */
const short = (layer: string) => layer.replace(/^extension:/, "");

export function LayerStack({ from, decided }: { from: string[]; decided?: string | null }) {
  const known = useContext(LayersContext);
  const order = known.length ? known : [...new Set([...from, ...(decided ? [decided] : [])])];
  const held = new Set(from);
  // The value that counts is the decided layer's, else the latest layer holding it.
  const wins = decided ?? [...order].reverse().find((l) => held.has(l)) ?? from.at(-1) ?? "core";
  const others = order.filter((l) => held.has(l) && l !== wins);
  const said = `Set in ${wins}${others.length ? `, over ${others.join(", ")}` : ""}`;
  return (
    <span className="stack" role="img" aria-label={said} title={said}>
      <span className="stack-trays" aria-hidden="true">
        {[...order].reverse().map((l) => (
          <span key={l} className={l === wins ? "tray decided" : held.has(l) ? "tray held" : "tray"} />
        ))}
      </span>
      <span className="stack-name" aria-hidden="true">
        {short(wins)}
      </span>
    </span>
  );
}
