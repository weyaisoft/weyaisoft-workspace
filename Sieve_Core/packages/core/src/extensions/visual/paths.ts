/**
 * Paths in one spelling (found on real use, 2026-11-26: a capture's checkout recorded as "D:/..." in one capture and
 * "D:\..." in another showed as a context difference), and a region's source location put in the project's terms.
 */
import { isAbsolute, posix, win32 } from "node:path";

/** Forward slashes, no trailing slash: how the visual store writes a path. */
export const normPath = (p: string): string => p.replace(/\\/g, "/").replace(/(?<=.)\/+$/, "");

const isWinAbs = (p: string) => /^[A-Za-z]:[\\/]/.test(p);
/** Windows paths compare without case (a drive letter is written either way). */
const key = (p: string) => (isWinAbs(p) || process.platform === "win32" ? normPath(p).toLowerCase() : normPath(p));

/** Whether two paths name the same place, however they are written. */
export const samePath = (a: string, b: string): boolean => key(a) === key(b);

/** `inner` relative to `outer` (forward slashes), or null when it isn't inside it. */
function inside(outer: string, inner: string): string | null {
  const o = key(outer);
  const i = key(inner);
  if (i === o) return "";
  if (!i.startsWith(`${o}/`)) return null;
  return normPath(inner).slice(normPath(outer).length + 1);
}

export interface Source {
  /** Relative to the project, forward slashes. */
  file: string;
  line: number;
  col?: number;
}

/** "path:line" or "path:line:col" (a Windows drive's colon kept in the path). */
export function parseSource(raw: string): { path: string; line: number; col?: number } | null {
  const m = /^(.+?):(\d+)(?::(\d+))?$/.exec(raw.trim());
  if (!m || !m[1] || /^[A-Za-z]$/.test(m[1])) return null;
  return { path: m[1], line: Number(m[2]), ...(m[3] ? { col: Number(m[3]) } : {}) };
}

/**
 * A source location as a page carries it, in the project's terms: an absolute path (React's development build records
 * the file on disk) or one relative to the repository's top (`top`, where Sieve's build step writes from), made relative
 * to the project. Null when it isn't a source location or names a file outside the project.
 */
export function sourcePath(project: string, top: string | null, raw: string): Source | null {
  const s = parseSource(raw);
  if (!s) return null;
  const abs = isWinAbs(s.path) || isAbsolute(s.path) || s.path.startsWith("/") ? s.path : top ? (isWinAbs(top) ? win32.join(top, s.path) : posix.join(normPath(top), s.path)) : null;
  const file = abs ? inside(project, abs) : normPath(s.path).replace(/^\.\//, "");
  if (!file) return null;
  return { file, line: s.line, ...(s.col !== undefined ? { col: s.col } : {}) };
}
