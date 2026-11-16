// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0047 IMP-0062
// The user list (ARC-0047): a page of users newest first with next and previous (previous pages kept as a list of
// cursors here), the search with the field it matches chosen beside it (searchBy, always sent with a search), and the
// banned filter, which combines with either by AND. The search runs as the admin types (review 14 section 15.2): login
// and email match from the start, a user id in full, and a search pages with next and previous as the list does. Each row opens the user. The list shows what each entry
// carries and nothing else; the email column shows an entry's email when the response has one. While publicConfig's
// usernames is on (ARC-0141), the search offers Username, a prefix of the name in any letter case; the panel's
// subtitle and the search's footer name usernames, and the list has a Username column between User and Providers: the
// name, or "—" when there is none (review 18 section 16, S1 and S2).

import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import { Avatar } from "../components/avatar.js";
import { formatMessage } from "../localization/index.js";
import type { ListUser, Outcome, SearchBy, UsersPage } from "./api.js";
import { Badge, Button, EmptyState, ProviderChip, Skeleton, StatusBadge } from "./bits.js";
import { type PanelSection, usePanel } from "./context.js";
import { day, isoOf, loginText } from "./format.js";
import { AdminIcon, type AdminIconName } from "./icons.js";
import { useLatestAnswer, useTypingPause } from "./search.js";
import type { AdminLocalizationKey } from "./strings.js";

/** The list's query, kept by the panel so it survives opening a user and coming back. */
export interface UsersQuery {
  /** The search term being shown, trimmed, or null for the plain list. */
  readonly search: string | null;
  readonly searchBy: SearchBy;
  readonly banned: boolean;
  /** The cursor of each page shown so far: [null] on the first page; the last entry is the current page's. */
  readonly cursors: readonly (string | null)[];
}

export const FIRST_QUERY: UsersQuery = Object.freeze({ search: null, searchBy: "login", banned: false, cursors: Object.freeze([null]) });

const SCOPES: readonly { readonly by: SearchBy; readonly label: AdminLocalizationKey; readonly placeholder: AdminLocalizationKey; readonly input: AdminLocalizationKey; readonly icon: AdminIconName; readonly with: AdminLocalizationKey; readonly empty: AdminLocalizationKey }[] = [
  { by: "id", label: "searchById", placeholder: "searchPlaceholderId", input: "searchLabelId", icon: "key", with: "searchResultWithId", empty: "searchEmptyBodyId" },
  { by: "login", label: "searchByLogin", placeholder: "searchPlaceholderLogin", input: "searchLabelLogin", icon: "user", with: "searchResultWithLogin", empty: "searchEmptyBodyLogin" },
  { by: "email", label: "searchByEmail", placeholder: "searchPlaceholderEmail", input: "searchLabelEmail", icon: "mail", with: "searchResultWithEmail", empty: "searchEmptyBodyEmail" },
  { by: "username", label: "searchByUsername", placeholder: "searchPlaceholderUsername", input: "searchLabelUsername", icon: "hash", with: "searchResultWithUsername", empty: "searchEmptyBodyUsername" },
];

const scopeOf = (by: SearchBy): (typeof SCOPES)[number] => SCOPES.find((scope) => scope.by === by) as (typeof SCOPES)[number];

/** The fields the search offers: Username only while publicConfig's usernames is on. */
const scopesFor = (usernames: boolean): readonly (typeof SCOPES)[number][] => (usernames ? SCOPES : SCOPES.filter((scope) => scope.by !== "username"));

/** The section heading and the Users, Organisations and Events switch, shared by every view of the panel. */
export function PanelHeader({ section, onSection }: { readonly section: PanelSection; readonly onSection: (section: PanelSection) => void }): ReactNode {
  const { part, text, config } = usePanel();
  const description = section === "events" ? text.adminEventsDescription : section === "organizations" ? text.adminOrganizationsDescription : config.usernames ? text.adminUsersDescriptionWithUsername : text.adminUsersDescription;
  return (
    <div className={part("adminHeader")}>
      <div>
        <h1 className={part("adminTitle")}>{text.adminTitle}</h1>
        <p className={part("adminDescription")}>{description}</p>
      </div>
      <div className={part("segmented")} role="group" aria-label={text.adminSectionLabel}>
        <button type="button" className={part("segment")} aria-pressed={section === "users"} onClick={() => onSection("users")}>
          <AdminIcon name="users" />
          {text.adminUsersSection}
        </button>
        {config.organizations.enabled ? (
          <button type="button" className={part("segment")} aria-pressed={section === "organizations"} onClick={() => onSection("organizations")}>
            <AdminIcon name="building" />
            {text.adminOrganizationsSection}
          </button>
        ) : null}
        <button type="button" className={part("segment")} aria-pressed={section === "events"} onClick={() => onSection("events")}>
          <AdminIcon name="activity" />
          {text.adminEventsSection}
        </button>
      </div>
    </div>
  );
}

// ---- the toolbar: search with its field, and the filter --------------------------------------------------------------

function ScopeMenu({ current, disabled, onPick }: { readonly current: SearchBy; readonly disabled: boolean; readonly onPick: (by: SearchBy) => void }): ReactNode {
  const { part, text, config } = usePanel();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const menuId = useId();
  const scope = scopeOf(current);

  const items = (): HTMLButtonElement[] => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button[role=menuitemradio]") ?? [])];

  useEffect(() => {
    if (!open) return;
    items().find((item) => item.getAttribute("aria-checked") === "true")?.focus();
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target !== null && (menuRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const close = (): void => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onMenuKey = (event: KeyboardEvent<HTMLUListElement>): void => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
      list[next]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      list[event.key === "Home" ? 0 : list.length - 1]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={part("searchScope")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onButtonKey}
      >
        <span data-evo-prefix="">{text.searchScopePrefix}</span> {text[scope.label]}
        <AdminIcon name="chevronDown" size={14} />
      </button>
      {open ? (
        <ul ref={menuRef} id={menuId} className={part("scopeMenu")} role="menu" aria-label={text.searchScopeMenu} onKeyDown={onMenuKey}>
          <li role="none" className={part("scopeMenuLabel")}>
            {text.searchScopeHeading}
          </li>
          {scopesFor(config.usernames).map((item) => (
            <li key={item.by} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={item.by === current}
                tabIndex={-1}
                className={part("scopeMenuItem")}
                onClick={() => {
                  onPick(item.by);
                  close();
                }}
              >
                <AdminIcon name={item.icon} />
                {text[item.label]}
                {item.by === current ? <AdminIcon name="check" /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function Toolbar({ query, onQuery, disabled }: { readonly query: UsersQuery; readonly onQuery: (next: UsersQuery) => void; readonly disabled: boolean }): ReactNode {
  const { part, text } = usePanel();
  const [draft, setDraft] = useState(query.search ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  const scope = scopeOf(query.searchBy);

  // The box follows a search set from elsewhere (the result bar's clear), but never rewrites what is being typed.
  useEffect(() => setDraft((current) => (current.trim() === (query.search ?? "") ? current : (query.search ?? ""))), [query.search]);

  const search = (term: string): void => onQuery({ ...query, search: term === "" ? null : term, cursors: [null] });
  // As the admin types: once typing pauses. Enter searches at once.
  useTypingPause(draft.trim(), query.search ?? "", search);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (draft.trim() !== (query.search ?? "")) search(draft.trim());
  };

  const clear = (): void => {
    setDraft("");
    onQuery({ ...query, search: null, cursors: [null] });
    inputRef.current?.focus();
  };

  return (
    <div className={part("toolbar")}>
      <form className={part("search")} role="search" onSubmit={submit}>
        <AdminIcon name="search" />
        <input
          ref={inputRef}
          type="text"
          className={part("searchInput")}
          aria-label={text[scope.input]}
          placeholder={text[scope.placeholder]}
          value={draft}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          maxLength={254}
          onChange={(event) => setDraft(event.target.value)}
        />
        {draft !== "" ? (
          <button type="button" className={part("searchClear")} aria-label={text.clearSearch} onClick={clear}>
            <AdminIcon name="x" size={14} />
          </button>
        ) : null}
        <ScopeMenu current={query.searchBy} disabled={disabled} onPick={(by) => onQuery({ ...query, searchBy: by, cursors: query.search === null ? query.cursors : [null] })} />
      </form>
      <div className={part("segmented")} data-evo-size="sm" role="group" aria-label={text.filterLabel}>
        <button type="button" className={part("segment")} aria-pressed={!query.banned} disabled={disabled} onClick={() => onQuery({ ...query, banned: false, cursors: [null] })}>
          {text.filterAll}
        </button>
        <button type="button" className={part("segment")} aria-pressed={query.banned} disabled={disabled} onClick={() => onQuery({ ...query, banned: true, cursors: [null] })}>
          <AdminIcon name="ban" size={14} />
          {text.filterBanned}
        </button>
      </div>
    </div>
  );
}

// ---- the table -------------------------------------------------------------------------------------------------------

function TableHead(): ReactNode {
  const { text, config } = usePanel();
  return (
    <>
      <colgroup>
        <col data-evo-col="user" />
        {config.usernames ? <col data-evo-col="username" /> : null}
        <col data-evo-col="providers" />
        <col data-evo-col="email" />
        <col data-evo-col="created" />
        <col data-evo-col="status" />
        <col data-evo-col="open" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">{text.columnUser}</th>
          {config.usernames ? <th scope="col">{text.username}</th> : null}
          <th scope="col">{text.columnProviders}</th>
          <th scope="col">{text.columnEmail}</th>
          <th scope="col">{text.columnCreated}</th>
          <th scope="col">{text.columnStatus}</th>
          <th scope="col">
            <span data-evo-visually-hidden="">{text.columnOpen}</span>
          </th>
        </tr>
      </thead>
    </>
  );
}

function UserRow({ user }: { readonly user: ListUser }): ReactNode {
  const { part, text, config, me, openUser } = usePanel();
  const onKey = (event: KeyboardEvent<HTMLTableRowElement>): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openUser(user.id);
    }
  };
  return (
    <tr className={part("userRow")} tabIndex={0} aria-label={formatMessage(text.openUser, { name: user.displayName })} onClick={() => openUser(user.id)} onKeyDown={onKey}>
      <td>
        <div className={part("person")}>
          <Avatar name={user.displayName} picture={user.avatarUrl} />
          <div>
            <div className={part("personName")}>
              <span data-evo-name="">{user.displayName}</span>
              {user.isAdmin ? (
                <Badge tone="violet" small icon="shield">
                  {text.badgeAdmin}
                </Badge>
              ) : null}
              {user.id === me ? (
                <Badge tone="accent" small>
                  {text.badgeYou}
                </Badge>
              ) : null}
            </div>
            <div className={part("personLogin")}>{user.login !== null ? loginText(user.login) : <span data-evo-none="">{text.noLogin}</span>}</div>
          </div>
        </div>
      </td>
      {config.usernames ? (
        <td data-evo-cell={typeof user.username === "string" ? "muted" : undefined} data-evo-truncate="" title={typeof user.username === "string" ? user.username : undefined}>
          {typeof user.username === "string" ? (
            <span data-evo-username="">{user.username}</span>
          ) : (
            <span data-evo-none="" aria-label={text.usernameNone}>
              —
            </span>
          )}
        </td>
      ) : null}
      <td>
        <div data-evo-chips="">
          {user.providers.map((provider) => (
            <ProviderChip key={provider} provider={provider} />
          ))}
        </div>
      </td>
      <td data-evo-cell={typeof user.email === "string" ? "muted" : undefined} data-evo-truncate="">
        {typeof user.email === "string" ? (
          user.email
        ) : (
          <span data-evo-none="" aria-label={text.noEmail}>
            —
          </span>
        )}
      </td>
      <td data-evo-cell="muted" data-evo-numeric="">
        <time dateTime={isoOf(user.createdAt)}>{day(user.createdAt)}</time>
      </td>
      <td>
        <StatusBadge banned={user.bannedAt !== null} />
      </td>
      <td>
        <span data-evo-chevron="">
          <AdminIcon name="chevronRight" />
        </span>
      </td>
    </tr>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

function LoadingRows(): ReactNode {
  const { part, config } = usePanel();
  return (
    <tbody>
      {SKELETON_ROWS.map((row) => (
        <tr key={row} data-evo-loading="">
          <td>
            <div className={part("person")}>
              <Skeleton shape="avatar" />
              <div data-evo-skeleton-lines="">
                <Skeleton shape={`name-${row % 3}`} />
                <Skeleton shape={`login-${row % 3}`} />
              </div>
            </div>
          </td>
          {config.usernames ? (
            <td>
              <Skeleton shape="date" />
            </td>
          ) : null}
          <td>
            <Skeleton shape={row % 3 === 0 ? "chips-wide" : "chips"} />
          </td>
          <td>
            <Skeleton shape={row % 2 === 1 ? "email-wide" : "email"} />
          </td>
          <td>
            <Skeleton shape="date" />
          </td>
          <td>
            <Skeleton shape="status" />
          </td>
          <td />
        </tr>
      ))}
    </tbody>
  );
}

// ---- the view ----------------------------------------------------------------------------------------------------------

type Load = { readonly state: "loading" } | { readonly state: "done"; readonly page: UsersPage } | { readonly state: "failed"; readonly reason: "rate-limited" | "unavailable" | "failed" };

export function UsersView({ query, onQuery, onSection }: { readonly query: UsersQuery; readonly onQuery: (next: UsersQuery) => void; readonly onSection: (section: PanelSection) => void }): ReactNode {
  const { api, part, text, base, config, lost } = usePanel();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const cursor = query.cursors[query.cursors.length - 1] ?? null;

  // The first load shows placeholders; a later one keeps the rows on screen, marked busy, until the answer comes. Only
  // the newest request's answer is shown: a newer one cancels it (useLatestAnswer).
  const [busy, setBusy] = useState(false);
  const request = useCallback(
    (signal: AbortSignal): Promise<Outcome<UsersPage>> => {
      setBusy(true);
      setLoad((current) => (current.state === "done" ? current : { state: "loading" }));
      return api.users({ search: query.search, searchBy: query.searchBy, banned: query.banned, cursor }, signal);
    },
    // attempt is the retry button's count: a new value asks again.
    [api, query.search, query.searchBy, query.banned, cursor, attempt],
  );
  useLatestAnswer(request, (outcome) => {
    setBusy(false);
    if (outcome.kind === "ok") setLoad({ state: "done", page: outcome.value });
    else if (outcome.kind === "not-found" || outcome.kind === "signed-out") lost();
    else setLoad({ state: "failed", reason: outcome.kind === "reverify" ? "failed" : outcome.kind });
  });

  const scope = scopeOf(query.searchBy);
  const searching = query.search !== null;

  let body: ReactNode;
  if (load.state === "loading") {
    body = (
      <>
        <table className={part("table")}>
          <TableHead />
          <LoadingRows />
        </table>
        <div className={part("footer")}>
          <span role="status" data-evo-visually-hidden="">
            {text.loadingUsers}
          </span>
          <Skeleton shape="footer" />
          <span data-evo-grow="" />
          <Button variant="secondary" small icon="chevronLeft" disabled>
            {text.previousPage}
          </Button>
          <Button variant="secondary" small trailing="chevronRight" disabled>
            {text.nextPage}
          </Button>
        </div>
      </>
    );
  } else if (load.state === "failed") {
    body = (
      <EmptyState icon="alertCircle" danger title={text.failedUsersTitle} role="alert">
        <p>{load.reason === "rate-limited" ? text.rateLimited : load.reason === "unavailable" ? text.serverUnavailable : text.failedBody}</p>
        <Button variant="secondary" icon="retry" onClick={() => setAttempt((n) => n + 1)}>
          {base.retry}
        </Button>
      </EmptyState>
    );
  } else {
    const { users, nextCursor } = load.page;
    const count = users.length;
    const pager = (
      <>
        <span data-evo-grow="" />
        <Button variant="secondary" small icon="chevronLeft" disabled={query.cursors.length <= 1} onClick={() => onQuery({ ...query, cursors: query.cursors.slice(0, -1) })}>
          {text.previousPage}
        </Button>
        <Button variant="secondary" small trailing="chevronRight" disabled={nextCursor === null} onClick={() => nextCursor !== null && onQuery({ ...query, cursors: [...query.cursors, nextCursor] })}>
          {text.nextPage}
        </Button>
      </>
    );
    const table =
      count > 0 ? (
        <table className={part("table")}>
          <TableHead />
          <tbody>
            {users.map((user) => (
              <UserRow key={user.id} user={user} />
            ))}
          </tbody>
        </table>
      ) : null;
    body = searching ? (
      <>
        <div className={part("resultBar")} role="status">
          <AdminIcon name="search" size={14} />
          <span>
            <b>{count === 1 ? text.searchResultOne : formatMessage(text.searchResultMany, { count: String(count) })}</b> {text[scope.with]} <span data-evo-query="">{query.search}</span>
            {query.banned ? (
              <>
                {" "}
                {count === 1 ? text.searchResultBannedOne : text.searchResultBannedMany} <b>{text.searchResultBanned}</b>
              </>
            ) : null}
          </span>
          <Button variant="quiet" small icon="x" onClick={() => onQuery({ ...query, search: null, cursors: [null] })}>
            {text.clearSearch}
          </Button>
        </div>
        {table ?? (
          <EmptyState icon="search" title={text.searchEmptyTitle}>
            <p>{text[scope.empty]}</p>
          </EmptyState>
        )}
        <div className={part("footer")}>
          <AdminIcon name="info" size={14} />
          <span>{config.usernames ? text.searchFooterWithUsername : text.searchFooter}</span>
          {pager}
        </div>
      </>
    ) : (
      <>
        {table ?? (
          <EmptyState icon="users" title={query.banned ? text.listEmptyBannedTitle : text.listEmptyTitle}>
            <p>{query.banned ? text.listEmptyBannedBody : text.listEmptyBody}</p>
          </EmptyState>
        )}
        <div className={part("footer")}>
          <AdminIcon name="clock" size={14} />
          <span>{query.banned ? text.listFooterBanned : text.listFooter}</span>
          {pager}
        </div>
      </>
    );
  }

  return (
    <>
      <PanelHeader section="users" onSection={onSection} />
      <section className={part("surface")} aria-label={text.adminUsersSection} aria-busy={busy ? true : undefined}>
        <Toolbar query={query} onQuery={onQuery} disabled={load.state === "loading"} />
        {body}
      </section>
    </>
  );
}
