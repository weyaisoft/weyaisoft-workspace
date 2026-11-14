// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The users page (REQ-0122): the app's own copy of its users, filled by signed webhooks from the Evo Auth server. It
// shows only what a webhook delivers: each user's picture or initials, name, email, a Banned badge and when the change
// was made, with the signed-in person marked "You", most recently updated first, and one line saying when the last
// webhook arrived and its type. A webhook's user carries no login and no verified mark, so the page shows neither, and
// it has no control that changes a user. Signed out, RedirectToSignIn sends the browser to the sign-in page.
//
// The table is read on the server, through a server function, for signed-in requests only. Refresh runs it again.

import { RedirectToSignIn, SignedIn, SignedOut } from "@evo-auth/react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";

import { middlewareAuthState } from "../lib/auth-state.js";
import { usersTable } from "../lib/users.server.js";
import { type FeedView, type UserView, type UsersView, usersView } from "../lib/users-view.js";

const loadUsers = createServerFn().handler(({ context }): UsersView | null => {
  const auth = middlewareAuthState(context);
  return auth.state === "signed-in" ? usersView(usersTable, auth.user.id, Date.now()) : null;
});

export const Route = createFileRoute("/users")({
  loader: () => loadUsers(),
  component: UsersPage,
});

function UsersPage(): ReactNode {
  const view = Route.useLoaderData();
  return (
    <>
      <SignedOut>
        <RedirectToSignIn />
      </SignedOut>
      <SignedIn>{view === null ? null : <UsersList view={view} />}</SignedIn>
    </>
  );
}

function UsersList({ view }: { readonly view: UsersView }): ReactNode {
  const { users, feed, me } = view;
  return (
    <div className="users-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Users</h1>
          <p className="page-desc">The users this app knows about, kept in its own database and updated by signed webhooks from the sign-in server.</p>
        </div>
        <Feed feed={feed} />
      </div>
      <section className="surface" aria-label="Users in this app's database">
        {users.length === 0 ? (
          <Empty heardBefore={feed !== null} />
        ) : (
          <table className="users-table">
            <colgroup>
              <col className="col-user" />
              <col className="col-email" />
              <col className="col-when" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Email</th>
                <th scope="col">Last update</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <UserRow key={user.id} user={user} isMe={user.id === me} />
              ))}
            </tbody>
          </table>
        )}
        <Foot count={users.length} />
      </section>
    </div>
  );
}

function Feed({ feed }: { readonly feed: FeedView | null }): ReactNode {
  if (feed === null) {
    return (
      <div className="feed" role="status">
        <span className="pip pip-none" aria-hidden="true" />
        No webhook received yet
      </div>
    );
  }
  return (
    <div className={feed.fresh ? "feed is-fresh" : "feed"} role="status">
      <span className="pip" aria-hidden="true" />
      Last update<span className="type">{feed.type}</span>
      <span className="at">{feed.at}</span>
    </div>
  );
}

function UserRow({ user, isMe }: { readonly user: UserView; readonly isMe: boolean }): ReactNode {
  return (
    <tr className={user.fresh === null ? undefined : "is-fresh"}>
      <td>
        <div className="who">
          <UserAvatar name={user.name} picture={user.avatarUrl} />
          <div className="who-name">
            <span className="n" title={user.name}>
              {user.name}
            </span>
            {isMe ? <span className="badge badge-accent">You</span> : null}
            {user.banned ? (
              <span className="badge badge-danger">
                <span className="dot" aria-hidden="true" />
                Banned
              </span>
            ) : null}
          </div>
        </div>
      </td>
      {user.email === null ? (
        <td>
          <span className="none">No email</span>
        </td>
      ) : (
        <td className="trunc cell-muted" title={user.email}>
          {user.email}
        </td>
      )}
      <td>
        <div className="when">{user.updated}</div>
        {user.fresh === null ? null : (
          <div className="when-note">
            <span className="dot" aria-hidden="true" />
            {user.fresh === "added" ? "Just added" : "Just updated"}
          </div>
        )}
      </td>
    </tr>
  );
}

function Empty({ heardBefore }: { readonly heardBefore: boolean }): ReactNode {
  if (heardBefore) {
    return (
      <div className="empty">
        <div className="halo">
          <Icon name="inbox" size="lg" />
        </div>
        <h2>No users</h2>
        <p>Every user the sign-in server told this app about has since been deleted.</p>
      </div>
    );
  }
  return (
    <div className="empty">
      <div className="halo">
        <Icon name="inbox" size="lg" />
      </div>
      <h2>No users yet</h2>
      <p>No webhook has arrived. The sign-in server sends one when a user is created, changed or deleted, so the first one usually comes when someone signs in.</p>
      <div className="checks">
        <h3>Still empty after a new user signs in? Check that:</h3>
        <ul>
          <li>
            <span className="tile">
              <Icon name="link" />
            </span>
            <span>
              <b>The sign-in server sends to this app.</b> The webhook address set on the server must point at this app.
            </span>
          </li>
          <li>
            <span className="tile">
              <Icon name="key" />
            </span>
            <span>
              <b>Both sides use the same secret.</b> This app refuses any webhook it can't verify with its secret.
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
}

function Foot({ count }: { readonly count: number }): ReactNode {
  const router = useRouter();
  const label = count === 1 ? "1 user" : `${count} users`;
  return (
    <div className="foot">
      <Icon name="database" />
      <span>{count === 0 ? label : `${label}, most recently updated first`}</span>
      <div className="grow" />
      <button type="button" className="btn-quiet" onClick={() => void router.invalidate()}>
        <Icon name="refresh" />
        Refresh
      </button>
    </div>
  );
}

/** Up to two letters: the first of the first word and the first of the last, upper-cased. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/u).filter((word) => word !== "");
  const first = (word: string | undefined): string => [...(word ?? "")][0] ?? "";
  return `${first(words[0])}${words.length > 1 ? first(words[words.length - 1]) : ""}`.toLocaleUpperCase();
}

/** One of eight colour pairs, from a hash of the name, so a person keeps the same colour. */
function hue(name: string): number {
  let hash = 0;
  for (const character of name) hash = (hash * 31 + (character.codePointAt(0) as number)) >>> 0;
  return (hash % 8) + 1;
}

/** The user's picture from an https address, or their initials when there is none or it fails to load. */
function UserAvatar({ name, picture }: { readonly name: string; readonly picture: string | null }): ReactNode {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = picture !== null && picture.startsWith("https://") && picture !== failed ? picture : null;
  if (shown !== null) {
    return (
      <span className="av av-pic" aria-hidden="true">
        <img src={shown} alt="" referrerPolicy="no-referrer" onError={() => setFailed(shown)} />
      </span>
    );
  }
  return (
    <span className={`av av-c${hue(name)}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

type IconName = "inbox" | "link" | "key" | "database" | "refresh";

/** The page's icons: 16-pixel strokes, the set the admin page draws. */
function Icon({ name, size }: { readonly name: IconName; readonly size?: "lg" }): ReactNode {
  return (
    <svg className={size === "lg" ? "i i-lg" : "i i-sm"} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}

const ICONS: Record<IconName, ReactNode> = {
  inbox: (
    <>
      <path d="M2.25 9h3l1 1.75h3.5l1-1.75h3" />
      <path d="M4.1 3.25h7.8l2.35 5.75v3.25a1.5 1.5 0 0 1-1.5 1.5H3.25a1.5 1.5 0 0 1-1.5-1.5V9z" />
    </>
  ),
  link: (
    <>
      <path d="M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.7.7" />
      <path d="M9.1 6.9a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.7-.7" />
    </>
  ),
  key: (
    <>
      <circle cx="5.25" cy="10.75" r="2.75" />
      <path d="M7.2 8.8l5.55-5.55" />
      <path d="M10.75 5.25l1.75 1.75" />
      <path d="M12.75 3.25l1 1" />
    </>
  ),
  database: (
    <>
      <ellipse cx="8" cy="3.75" rx="5.25" ry="1.75" />
      <path d="M2.75 3.75v8.5c0 .97 2.35 1.75 5.25 1.75s5.25-.78 5.25-1.75v-8.5" />
      <path d="M2.75 8c0 .97 2.35 1.75 5.25 1.75s5.25-.78 5.25-1.75" />
    </>
  ),
  refresh: (
    <>
      <path d="M13.25 8a5.25 5.25 0 0 1-9.35 3.3" />
      <path d="M2.75 8a5.25 5.25 0 0 1 9.35-3.3" />
      <path d="M12.5 2v2.75H9.75" />
      <path d="M3.5 14v-2.75h2.75" />
    </>
  ),
};
