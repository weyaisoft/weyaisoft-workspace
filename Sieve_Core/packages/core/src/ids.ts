/**
 * Lasting ids that more than one part of the core names things by. Kept apart from the parts that make the things, so
 * SemAtlas (atlas/) can read records made before an id was kept on them without importing the read-back.
 */
import { createHash } from "node:crypto";

/**
 * A confirmed read-back item's lasting id (2026-11-23): the session, when the read-back was confirmed and the item's
 * number identify it, so changes, links and bucket items can name it, also for records kept before ids existed.
 */
export function itemId(session: string, readbackAt: string, number: number): string {
  return `r-${createHash("sha1").update(`${session}\0${readbackAt}\0${number}`).digest("hex").slice(0, 8)}`;
}
