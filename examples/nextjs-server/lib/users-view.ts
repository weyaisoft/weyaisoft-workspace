// SPDX-License-Identifier: MIT
// What the users page shows, read from the users table on the server: each user with their time already written out,
// the signed-in person's id for the "You" badge, and the last delivery. Times are written on the server, in its time
// zone, so the server render and the browser show the same text.
//
// A delivery that arrived within the last minute is shown as fresh: the feed line is highlighted and so is the row it
// added or changed, noted "Just added" or "Just updated". Refresh reads the table again; nothing updates by itself.

import type { LastDelivery, UsersTable } from "./users-table.js";

/** How long a delivery counts as just arrived. */
const FRESH_MS = 60_000;

export interface UserView {
  readonly id: string;
  readonly name: string;
  readonly email: string | null;
  readonly avatarUrl: string | null;
  readonly banned: boolean;
  /** The time of the change that last wrote the row, written out: "13 Nov 2026, 14:02". */
  readonly updated: string;
  /** Set on the row the last delivery wrote, when it arrived within the last minute. */
  readonly fresh: "added" | "updated" | null;
}

export interface FeedView {
  readonly type: LastDelivery["type"];
  /** When it arrived: the time alone on the day it arrived, "14:02:11", or the date and time after that. */
  readonly at: string;
  readonly fresh: boolean;
}

export interface UsersView {
  readonly me: string;
  readonly users: readonly UserView[];
  /** The last delivery, or null when none has arrived. */
  readonly feed: FeedView | null;
}

const dayAndMinute = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const timeOfDay = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const dayOnly = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function feedTime(receivedAt: number, now: number): string {
  const day = dayOnly.format(receivedAt);
  return day === dayOnly.format(now) ? timeOfDay.format(receivedAt) : `${day}, ${timeOfDay.format(receivedAt)}`;
}

/** The page's data for the signed-in user `me`, at the time `now`. */
export function usersView(table: UsersTable, me: string, now: number): UsersView {
  const last = table.lastDelivery();
  const fresh = last !== null && now - last.receivedAt < FRESH_MS;
  const freshRow = fresh && last.changed && last.type !== "user.deleted" ? last.userId : null;
  const users = table.list().map((user) => ({
    id: user.id,
    name: user.displayName,
    email: user.email,
    avatarUrl: user.avatarUrl,
    banned: user.bannedAt !== null,
    updated: dayAndMinute.format(user.updatedAt),
    fresh: user.id === freshRow ? (last?.type === "user.created" ? ("added" as const) : ("updated" as const)) : null,
  }));
  return { me, users, feed: last === null ? null : { type: last.type, at: feedTime(last.receivedAt, now), fresh } };
}
