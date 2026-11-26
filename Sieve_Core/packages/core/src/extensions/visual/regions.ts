/**
 * Regions from the page's structure, not from cutting up pixels (docs/design/visual-atlas.md §2): every element with a
 * box on screen, from one DOMSnapshot.captureSnapshot, joined with the accessibility tree's role and name. Pure, so it
 * is tested on snapshots without a browser.
 */

/** The computed styles a capture keeps for each region, in this order (DOMSnapshot's computedStyles). */
export const STYLES = ["display", "visibility", "opacity", "color", "background-color", "font-family", "font-size", "font-weight", "border-top-color", "border-top-width"] as const;

export interface Region {
  /** The element's place in the tree: tag names with their place among same-tag siblings, from the root. */
  path: string;
  tag: string;
  /** [x, y, width, height] in CSS pixels. */
  box: [number, number, number, number];
  role?: string;
  name?: string;
  testid?: string;
  elid?: string;
  /** The element's own text (its direct text children), whitespace collapsed. */
  text?: string;
  styles: Record<string, string>;
  /** Inside a region the repository declared to mask: its text and name are never kept. */
  masked?: true;
  /** Its class names, whitespace collapsed. */
  cls?: string;
  /**
   * Where the code that draws it is (V2, docs/design/visual-atlas.md §§1, 9): "file:line:col" as the page carried it,
   * put in the project's terms by the capture. `source_by`: "build" when Sieve's build step wrote it onto the element
   * (data-sieve-source), "react" when React's development build recorded it (_debugSource, copied by the capture).
   */
  source?: string;
  source_by?: "build" | "react";
  /**
   * The data entry the running app says the element shows (`data-sieve-entry`: an entry's id field's value, or
   * `file#key`): a traced tie to that entry (docs/design/visual-atlas.md §12, V8). Regions inside it share it.
   */
  entry?: string;
}

/** The attribute an app writes to say which data entry an element shows (§12, V8). */
export const ENTRY_ATTR = "data-sieve-entry";

/** The attribute Sieve's build step writes (extensions/visual/source-plugin.cjs), and the one a capture copies React's record into. */
export const SOURCE_ATTR = "data-sieve-source";
export const REACT_SOURCE_ATTR = "data-sieve-src-react";

export interface Snapshot {
  strings: string[];
  documents: {
    nodes: { parentIndex?: number[]; nodeType?: number[]; nodeName?: number[]; nodeValue?: number[]; backendNodeId?: number[]; attributes?: number[][] };
    layout: { nodeIndex: number[]; bounds: number[][]; styles: number[][] };
  }[];
}

export interface AxNode {
  backendDOMNodeId?: number;
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
}

const MASK_ATTR = "data-sieve-masked";

/**
 * The regions of the first document that the screenshot shows (their box meets the viewport, when one is given; found
 * on Sieve's own app, 2026-11-26: the Rules screen had 17,111 boxes, nearly all below the shot, where no pixel of the
 * picture can speak for them), with masked text left out and the rest passed through `clean` (secret redaction).
 * `outside` counts the boxes the shot doesn't show.
 */
export function regionsOf(snap: Snapshot, ax: AxNode[], clean: (text: string) => string, viewport?: { width: number; height: number }): { regions: Region[]; outside: number } {
  const doc = snap.documents[0];
  if (!doc) return { regions: [], outside: 0 };
  const s = (i: number | undefined) => (i === undefined || i < 0 ? "" : (snap.strings[i] ?? ""));
  const n = doc.nodes;
  const count = n.nodeType?.length ?? 0;
  const parent = n.parentIndex ?? [];
  const attrs = (i: number): Record<string, string> => {
    const out: Record<string, string> = {};
    const a = n.attributes?.[i] ?? [];
    for (let k = 0; k + 1 < a.length; k += 2) out[s(a[k])] = s(a[k + 1]);
    return out;
  };
  const tag = (i: number) => s(n.nodeName?.[i]).toLowerCase();
  // Children in document order, for paths and own text.
  const kids: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < count; i++) if ((parent[i] ?? -1) >= 0) kids[parent[i]!]!.push(i);
  const pathOf = new Map<number, string>();
  const path = (i: number): string => {
    const known = pathOf.get(i);
    if (known !== undefined) return known;
    const p = parent[i] ?? -1;
    let here = tag(i);
    if (p >= 0) {
      const same = kids[p]!.filter((k) => n.nodeType?.[k] === 1 && tag(k) === tag(i));
      if (same.length > 1) here += `[${same.indexOf(i) + 1}]`;
    }
    const full = p >= 0 && n.nodeType?.[p] === 1 ? `${path(p)}/${here}` : here;
    pathOf.set(i, full);
    return full;
  };
  const maskedNode = new Map<number, boolean>();
  const masked = (i: number): boolean => {
    const known = maskedNode.get(i);
    if (known !== undefined) return known;
    const p = parent[i] ?? -1;
    const v = (n.nodeType?.[i] === 1 && MASK_ATTR in attrs(i)) || (p >= 0 && masked(p));
    maskedNode.set(i, v);
    return v;
  };
  const axBy = new Map<number, AxNode>();
  for (const a of ax) if (a.backendDOMNodeId !== undefined && !a.ignored) axBy.set(a.backendDOMNodeId, a);
  const out: Region[] = [];
  let outside = 0;
  const L = doc.layout;
  for (let li = 0; li < L.nodeIndex.length; li++) {
    const i = L.nodeIndex[li]!;
    if (n.nodeType?.[i] !== 1) continue;
    const b = L.bounds[li] ?? [];
    const [x = 0, y = 0, w = 0, h = 0] = b;
    if (w <= 0 || h <= 0) continue;
    const styles: Record<string, string> = {};
    (L.styles[li] ?? []).forEach((v, k) => {
      const name = STYLES[k];
      if (name) styles[name] = s(v);
    });
    if (styles.display === "none" || styles.visibility === "hidden") continue;
    if (viewport && (x >= viewport.width || y >= viewport.height || x + w <= 0 || y + h <= 0)) {
      outside++;
      continue;
    }
    const a = attrs(i);
    const hidden = masked(i);
    const own = kids[i]!.filter((k) => n.nodeType?.[k] === 3).map((k) => s(n.nodeValue?.[k])).join(" ").replace(/\s+/g, " ").trim();
    const node = axBy.get(n.backendNodeId?.[i] ?? -1);
    const role = typeof node?.role?.value === "string" ? node.role.value : a.role;
    const name = typeof node?.name?.value === "string" && node.name.value ? node.name.value : a["aria-label"];
    const r: Region = { path: path(i), tag: tag(i), box: [round(x), round(y), round(w), round(h)], styles };
    if (role && role !== "generic" && role !== "none") r.role = role;
    if (name) r.name = hidden ? "<masked>" : clean(name);
    if (a["data-testid"]) r.testid = a["data-testid"];
    if (a.id) r.elid = a.id;
    if (own) r.text = hidden ? "<masked>" : clean(own);
    if (hidden) r.masked = true;
    const cls = (a.class ?? "").replace(/\s+/g, " ").trim();
    if (cls) r.cls = cls;
    if (a[SOURCE_ATTR]) {
      r.source = a[SOURCE_ATTR];
      r.source_by = "build";
    } else if (a[REACT_SOURCE_ATTR]) {
      r.source = a[REACT_SOURCE_ATTR];
      r.source_by = "react";
    }
    if (a[ENTRY_ATTR] && !hidden) r.entry = a[ENTRY_ATTR];
    out.push(r);
  }
  return { regions: out, outside };
}

const round = (v: number) => Math.round(v * 100) / 100;
