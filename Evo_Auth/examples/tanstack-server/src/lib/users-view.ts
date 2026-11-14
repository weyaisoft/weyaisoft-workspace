// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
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
