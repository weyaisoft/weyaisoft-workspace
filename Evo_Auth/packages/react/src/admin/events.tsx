// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0047 IMP-0062
// The events (ARC-0047), site-wide or one user's: newest first, grouped by day, 100 a page with Older for the next.
// Each event shows its user and its actor by the displayName in the response's users map; an id the map leaves out is
// shown short and marked deleted, since the map leaves out only users it cannot name, deleted users.

import { Fragment, type ReactNode, useEffect, useState } from "react";

import { Avatar } from "../components/avatar.js";
import type { EventName, EventsPage } from "./api.js";
import { Badge, Button, EmptyState } from "./bits.js";
import { usePanel } from "./context.js";
import { EVENT_KINDS, REASONS, clock, day, dayKey, isoOf, shortId } from "./format.js";
import { AdminIcon } from "./icons.js";

function Person({ id, names }: { readonly id: string; readonly names: ReadonlyMap<string, EventName> }): ReactNode {
  const { part, text, openUser } = usePanel();
  const name = names.get(id);
  if (name === undefined) {
    return (
      <span data-evo-gone="">
        <span data-evo-gone-avatar="" aria-hidden="true">
          <AdminIcon name="user" size={14} />
        </span>
        <span data-evo-mono="">{shortId(id)}</span>
        <Badge small>{text.deletedUser}</Badge>
      </span>
    );
  }
  return (
    <button type="button" className={part("person")} data-evo-link="" onClick={() => openUser(id)}>
      <Avatar name={name.displayName} picture={null} />
      <span className={part("personName")}>
        <span data-evo-name="">{name.displayName}</span>
      </span>
    </button>
  );
}

function Actor({ id, names }: { readonly id: string; readonly names: ReadonlyMap<string, EventName> }): ReactNode {
  const { text } = usePanel();
  const name = names.get(id);
  return (
    <span data-evo-actor="">
      {name === undefined ? (
        <span data-evo-mono="">{shortId(id)}</span>
      ) : (
        <>
          <Avatar name={name.displayName} picture={null} />
          <span data-evo-name="">{name.displayName}</span>
        </>
      )}
      <span data-evo-actor-tag="">{text.actorTag}</span>
    </span>
  );
}

const None = (): ReactNode => <span data-evo-none="">—</span>;

type Load = { readonly state: "loading" } | { readonly state: "done"; readonly page: EventsPage; readonly more: boolean } | { readonly state: "failed"; readonly reason: "rate-limited" | "unavailable" | "failed" };

/** The event list of one user (userId) or of the site (null). */
export function EventList({ userId }: { readonly userId: string | null }): ReactNode {
  const { api, part, text, base, lost, backToUsers } = usePanel();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [olderFailed, setOlderFailed] = useState<"rate-limited" | "unavailable" | "failed" | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const site = userId === null;

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    void api.events(userId, null).then((outcome) => {
      if (!live) return;
      if (outcome.kind === "ok") setLoad({ state: "done", page: outcome.value, more: outcome.value.nextCursor !== null });
      else if (outcome.kind === "signed-out" || (outcome.kind === "not-found" && site)) lost();
      else if (outcome.kind === "not-found") backToUsers();
      else setLoad({ state: "failed", reason: outcome.kind === "reverify" ? "failed" : outcome.kind });
    });
    return () => {
      live = false;
    };
  }, [api, userId, site, lost, backToUsers, attempt]);

  const older = (): void => {
    if (load.state !== "done" || load.page.nextCursor === null || loadingOlder) return;
    const current = load.page;
    setLoadingOlder(true);
    setOlderFailed(null);
    void api.events(userId, current.nextCursor).then((outcome) => {
      setLoadingOlder(false);
      if (outcome.kind === "ok") {
        const names = new Map([...current.names, ...outcome.value.names]);
        setLoad({ state: "done", page: { events: [...current.events, ...outcome.value.events], names, nextCursor: outcome.value.nextCursor }, more: outcome.value.nextCursor !== null });
      } else if (outcome.kind === "signed-out" || (outcome.kind === "not-found" && site)) lost();
      else if (outcome.kind === "not-found") backToUsers();
      else setOlderFailed(outcome.kind === "reverify" ? "failed" : outcome.kind);
    });
  };

  if (load.state === "loading") {
    return (
      <div className={part("emptyState")} role="status">
        <p>{base.loading}</p>
      </div>
    );
  }
  if (load.state === "failed") {
    return (
      <EmptyState icon="alertCircle" danger title={text.failedTitle} role="alert">
        <p>{load.reason === "rate-limited" ? text.rateLimited : load.reason === "unavailable" ? text.serverUnavailable : text.failedBodyPlain}</p>
        <Button variant="secondary" icon="retry" onClick={() => setAttempt((n) => n + 1)}>
          {base.retry}
        </Button>
      </EmptyState>
    );
  }

  const { events, names } = load.page;
  if (events.length === 0) {
    return (
      <EmptyState icon="activity" title={text.eventsEmptyTitle}>
        <p>{text.eventsEmptyBody}</p>
      </EmptyState>
    );
  }

  const now = Date.now();
  const today = dayKey(now);
  const yesterday = dayKey(now - 86_400_000);
  const groups: { key: string; at: number; items: (typeof events)[number][] }[] = [];
  for (const entry of events) {
    const key = dayKey(entry.at);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) last.items.push(entry);
    else groups.push({ key, at: entry.at, items: [entry] });
  }
  const columns = site ? "site" : "user";

  return (
    <>
      <div className={part("eventRow")} data-evo-head="" data-evo-columns={columns}>
        <span>{text.columnTime}</span>
        <span>{text.columnEvent}</span>
        {site ? <span>{text.columnUser}</span> : null}
        <span>{text.columnSession}</span>
        <span>{text.columnReason}</span>
        <span>{text.columnBy}</span>
      </div>
      <ul data-evo-events="">
        {groups.map((group, groupIndex) => (
          <Fragment key={`${group.key}-${groupIndex}`}>
            <li className={part("eventDay")}>
              {group.key === today ? (
                <>
                  {text.today}
                  <span>{day(group.at)}</span>
                </>
              ) : group.key === yesterday ? (
                <>
                  {text.yesterday}
                  <span>{day(group.at)}</span>
                </>
              ) : (
                day(group.at)
              )}
            </li>
            {group.items.map((entry, index) => {
              const kind = EVENT_KINDS[entry.type];
              const reason = entry.reason === undefined ? undefined : REASONS[entry.reason];
              return (
                <li key={index} className={part("eventRow")} data-evo-columns={columns}>
                  <time data-evo-time="" dateTime={isoOf(entry.at)}>
                    {clock(entry.at)}
                  </time>
                  <div data-evo-kind="">
                    <span data-evo-event-tile={kind?.tone ?? "neutral"} aria-hidden="true">
                      <AdminIcon name={kind?.icon ?? "info"} size={15} />
                    </span>
                    <div data-evo-event-label="">
                      <b>{kind === undefined ? entry.type : text[kind.label]}</b>
                      <span data-evo-mono="">{entry.type}</span>
                    </div>
                  </div>
                  {site ? <div>{entry.userId === undefined ? <None /> : <Person id={entry.userId} names={names} />}</div> : null}
                  <span>{entry.sessionId === undefined ? <None /> : <span data-evo-mono="">{shortId(entry.sessionId)}</span>}</span>
                  <span>{entry.reason === undefined ? <None /> : <span data-evo-reason="">{reason === undefined ? entry.reason : text[reason]}</span>}</span>
                  <span>{entry.actorUserId === undefined ? <None /> : <Actor id={entry.actorUserId} names={names} />}</span>
                </li>
              );
            })}
          </Fragment>
        ))}
      </ul>
      <div className={part("footer")}>
        <AdminIcon name="clock" size={14} />
        <span>{text.eventsFooter}</span>
        {olderFailed !== null ? (
          <span role="alert" className={part("adminMessage")}>
            {olderFailed === "rate-limited" ? text.rateLimited : olderFailed === "unavailable" ? text.serverUnavailable : text.actionFailed}
          </span>
        ) : null}
        <span data-evo-grow="" />
        <Button variant="secondary" small trailing="chevronDown" disabled={!load.more} aria-busy={loadingOlder ? true : undefined} onClick={older}>
          {text.olderEvents}
        </Button>
      </div>
    </>
  );
}
