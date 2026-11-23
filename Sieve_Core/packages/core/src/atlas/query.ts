/**
 * Questions asked of the map: a file's units now with their ids, and ids by name or by id.
 */
import { blobId, idsFor, locate, type AtlasMap, type Entry, type Where } from "./map.js";
import { unitsOf } from "./units.js";

export interface Here {
  ids: string[];
  name: string;
  kind: string;
  span: [number, number];
  parent?: string;
}

/**
 * The units of a file now, with their ids: from the map when the file on disk is the version it knows, else parsed
 * from disk and matched to the map's ids at that path by name (said in `matched`).
 */
export function unitsHere(map: AtlasMap, path: string, text: string): { units: Here[]; matched: "map" | "name" } {
  if (knowsVersion(map, path, text)) {
    const units = Object.entries(map.ids)
      .filter(([, e]) => e.status === "unit" && e.path === path && e.kind !== "file")
      .map(([id, e]) => ({ ids: [id], name: e.name, kind: e.kind, span: e.span, ...(e.name.includes(".") ? { parent: e.name.slice(0, e.name.lastIndexOf(".")) } : {}) }));
    // Several ids at one unit (two ids that both continue into it) are listed together.
    const merged = new Map<string, Here>();
    for (const u of units) {
      const k = `${u.name}\0${u.span.join(",")}`;
      const seen = merged.get(k);
      if (seen) seen.ids.push(...u.ids);
      else merged.set(k, u);
    }
    return { units: [...merged.values()].sort((a, b) => a.span[0] - b.span[0]), matched: "map" };
  }
  const parsed = unitsOf(path, text).units;
  return {
    units: idsFor(map, path, parsed).map(({ unit, ids }) => ({ ids, name: unit.name, kind: unit.kind, span: unit.span, ...(unit.parent ? { parent: unit.parent } : {}) })),
    matched: "name",
  };
}

/** Whether a file's text is the version the map last saw at its path. */
export function knowsVersion(map: AtlasMap, path: string, text: string): boolean {
  const known = map.files[path];
  if (known === undefined || map.waiting?.[path]) return false;
  return known === blobId(text) || (text.includes("\r\n") && known === blobId(text.replace(/\r\n/g, "\n")));
}

export interface WhereLine {
  where: Where;
  entry: Entry;
}

/** Ids by an id (or the start of one), a unit's name (full, or its last part), or a file's path. */
export function where(map: AtlasMap, query: string): WhereLine[] {
  const q = query.trim();
  const byId = /^[0-9a-f]{4,12}$/.test(q) ? Object.keys(map.ids).filter((id) => id.startsWith(q)) : [];
  const ids = byId.length
    ? byId
    : Object.entries(map.ids)
        .filter(([, e]) => e.name === q || e.name.split(".").pop() === q || (e.kind === "file" && (e.path === q || e.path.endsWith(`/${q}`))))
        .map(([id]) => id);
  return ids.map((id) => ({ where: locate(map, id), entry: map.ids[id] as Entry }));
}
