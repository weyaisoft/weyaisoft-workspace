// SPDX-License-Identifier: MIT
// OrganizationSwitcher (ARC-0090, REQ-0152): the active organisation as a menu button, following the WAI-ARIA
// menu-button pattern as UserButton does. The menu lists Personal first, then each of the user's organisations with
// their role, the active one checked; choosing one makes it active through useOrganizationList's setActive, and
// Personal makes none active. Below them, Manage opens the active organisation's page, whatever the user's role in it,
// and Create organisation is offered only when the server says the user may create one. With no
// organisationProfileUrl, Manage opens OrganizationProfile in a dialog; with one, the browser goes there. Renders
// nothing while organisations are off, while loading and when signed out. Personal shows the person mark, never the
// user's picture: UserButton beside it shows that, and two pictures side by side read as two accounts.

import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../../appearance/index.js";
import { navigation } from "../../controls/navigate.js";
import { useOrganizationList } from "../../hooks/useOrganization.js";
import { formatMessage, useLocalization } from "../../localization/index.js";
import { useAuthContext } from "../../provider/index.js";
import { Dialog } from "../dialog.js";
import { Icon } from "../icons.js";
import { useIdentity } from "../identity.js";
import { readMarkers } from "../reverify.js";
import { CreateOrganization } from "./createOrganization.js";
import { OrganizationProfileHostContext } from "./host.js";
import { OrganizationProfile } from "./organizationProfile.js";
import { ORGANIZATION_HOST, isOrganizationMarker } from "./pending.js";
import { BlankMark, OrgMark, roleLabel, useToast } from "./shared.js";

export interface OrganizationSwitcherProps {
  /**
   * The app's page that renders <OrganizationProfile />. When given, Manage sends the browser there; when left out,
   * Manage opens the organisation's page in a dialog.
   */
  readonly organizationProfileUrl?: string;
}

// A long name is not repeated in Manage's text.
const MANAGE_NAME_MAX = 24;

export function OrganizationSwitcher(props: OrganizationSwitcherProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const { userId, mayReturn } = useIdentity();
  if (userId === null || !publicConfig.organizations.enabled) return null;
  return <SwitcherBody key={userId} mayReturn={mayReturn} {...props} />;
}

type Opening = "first" | "last" | "checked";

function SwitcherBody({ organizationProfileUrl, mayReturn }: OrganizationSwitcherProps & { readonly mayReturn: boolean }): ReactNode {
  const { user, organization: active, publicConfig } = useAuthContext();
  const list = useOrganizationList();
  const part = usePartClass();
  const text = useLocalization();
  const variablesRef = useVariablesRef();
  const triggerId = useId();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [profile, setProfile] = useState<{ readonly returned: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const opening = useRef<Opening>("checked");
  const checkedReturn = useRef(false);
  const { toast, notify } = useToast();
  const { reload } = list;

  const setRoot = useCallback(
    (element: HTMLDivElement | null) => {
      rootRef.current = element;
      variablesRef(element);
    },
    [variablesRef],
  );

  // Back from confirming identity for a delete started in this switcher's dialog: reopen the dialog; the page inside
  // reads and removes the markers.
  useEffect(() => {
    if (!mayReturn || checkedReturn.current) return;
    checkedReturn.current = true;
    const markers = readMarkers(window.location.search);
    if (markers.profile === ORGANIZATION_HOST && isOrganizationMarker(markers.reverified)) setProfile({ returned: true });
  }, [mayReturn]);

  // An organisation made active elsewhere (created, or joined by invitation) that the list does not hold yet.
  const activeId = active?.id ?? null;
  const known = activeId === null || list.organizations.some((entry) => entry.id === activeId);
  useEffect(() => {
    if (list.isLoaded && !known) reload();
  }, [list.isLoaded, known, reload]);

  // Leaving or deleting from inside the dialog makes no organisation active, which unmounts the dialog: it is closed
  // then, so it does not open by itself when another organisation is made active later.
  useEffect(() => {
    if (activeId === null) setProfile(null);
  }, [activeId]);

  useLayoutEffect(() => {
    if (!open) return;
    const items = itemsRef.current.filter((item): item is HTMLButtonElement => item !== null);
    const checked = items.find((item) => item.getAttribute("aria-checked") === "true");
    (opening.current === "last" ? items[items.length - 1] : opening.current === "checked" ? (checked ?? items[0]) : items[0])?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: Event): void => {
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  if (user === null) return null;

  const activeEntry = list.organizations.find((entry) => entry.id === activeId) ?? null;
  const activeName = activeEntry?.name ?? null;

  const show = (at: Opening): void => {
    opening.current = at;
    setProblem(null);
    setOpen(true);
  };

  const closeToTrigger = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const pick = async (organizationId: string | null): Promise<void> => {
    closeToTrigger();
    if (organizationId === activeId || busy) return;
    setBusy(true);
    const result = await list.setActive(organizationId);
    setBusy(false);
    if (!result.ok) {
      setProblem(text.orgSwitchFailed);
      if (result.error === "not_found") reload();
    }
  };

  const manage = (): void => {
    setOpen(false);
    if (organizationProfileUrl !== undefined) navigation.assign(organizationProfileUrl);
    else setProfile({ returned: false });
  };

  const create = (): void => {
    setOpen(false);
    setCreating(true);
  };

  const rows: { readonly key: string; readonly id: string | null; readonly node: ReactNode }[] = [
    {
      key: "personal",
      id: null,
      node: (
        <>
          <BlankMark icon="user" size={32} />
          <span data-evo-text="">
            <b>{text.orgPersonal}</b>
            <span>{user.name}</span>
          </span>
        </>
      ),
    },
    ...list.organizations.map((entry) => ({
      key: entry.id,
      id: entry.id,
      node: (
        <>
          <OrgMark name={entry.name} imageUrl={entry.imageUrl} size={32} />
          <span data-evo-text="">
            <b>{entry.name}</b>
            <span>{roleLabel(publicConfig, entry.role)}</span>
          </span>
        </>
      ),
    })),
  ];
  const actions: { readonly key: string; readonly run: () => void; readonly node: ReactNode }[] = [];
  if (activeId !== null) {
    actions.push({
      key: "manage",
      run: manage,
      node: (
        <>
          <span data-evo-slot="">
            <Icon name="sliders" />
          </span>
          {activeName !== null && [...activeName].length <= MANAGE_NAME_MAX ? formatMessage(text.orgManage, { name: activeName }) : text.orgManageGeneric}
        </>
      ),
    });
  }
  if (list.canCreate) {
    actions.push({
      key: "create",
      run: create,
      node: (
        <>
          <span data-evo-slot="" data-evo-dashed="">
            <Icon name="plus" size={14} />
          </span>
          {text.orgCreate}
        </>
      ),
    });
  }
  const runs: (() => void)[] = [...rows.map((row) => () => void pick(row.id)), ...actions.map((action) => action.run)];

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
      event.preventDefault();
      show(event.key === "ArrowDown" ? "first" : "checked");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      show("last");
    }
  };

  const swallowSpaceUp = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === " ") event.preventDefault();
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = itemsRef.current.filter((item): item is HTMLButtonElement => item !== null);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (at: number): void => items[(at + items.length) % items.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusAt(index < 0 ? items.length - 1 : index - 1);
        break;
      case "Home":
        event.preventDefault();
        focusAt(0);
        break;
      case "End":
        event.preventDefault();
        focusAt(items.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        closeToTrigger();
        break;
      case "Tab":
        setOpen(false);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (index >= 0) runs[index]?.();
        break;
      default:
        break;
    }
  };

  const triggerName = activeId === null ? text.orgPersonal : (activeName ?? active?.slug ?? "");
  itemsRef.current = [];

  return (
    <div ref={setRoot} className={`${ROOT_CLASS} ${part("orgSwitcher")}`}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className={part("orgTrigger")}
        aria-label={formatMessage(text.orgSwitcherLabel, { name: triggerName })}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={busy ? true : undefined}
        onClick={() => (open ? setOpen(false) : show("checked"))}
        onKeyDown={handleTriggerKeyDown}
        onKeyUp={swallowSpaceUp}
      >
        {activeId === null ? <BlankMark icon="user" size={24} /> : <OrgMark name={triggerName} imageUrl={activeEntry?.imageUrl ?? null} size={24} />}
        <span data-evo-name="">{triggerName}</span>
        <Icon name={busy ? "spinner" : "updown"} size={14} />
      </button>
      {open ? (
        <div id={menuId} role="menu" aria-labelledby={triggerId} className={part("orgMenu")} onKeyDown={handleMenuKeyDown} onKeyUp={swallowSpaceUp}>
          <div data-evo-list="" role="none">
            {rows.map((row, index) => {
              const checked = row.id === activeId;
              return (
                <button
                  key={row.key}
                  ref={(element) => {
                    itemsRef.current[index] = element;
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  tabIndex={-1}
                  className={part("orgItem")}
                  onClick={runs[index]}
                >
                  {row.node}
                  {checked ? <Icon name="check" /> : <span aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          {list.isLoaded && list.organizations.length === 0 ? (
            <div data-evo-empty="" role="none">
              <BlankMark icon="building" size={32} />
              <div>
                <b>{list.failed ? text.orgListFailed : text.orgNoneTitle}</b>
                {list.failed ? null : <p>{text.orgNoneBody}</p>}
              </div>
            </div>
          ) : null}
          {actions.length > 0 ? <div data-evo-separator="" role="separator" /> : null}
          {actions.map((action, offset) => (
            <button
              key={action.key}
              ref={(element) => {
                itemsRef.current[rows.length + offset] = element;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={part("orgAction")}
              onClick={action.run}
            >
              {action.node}
            </button>
          ))}
        </div>
      ) : null}
      {problem !== null ? (
        <p role="alert" className={part("message")}>
          {problem}
        </p>
      ) : null}
      {profile !== null && activeId !== null ? (
        <Dialog title={text.orgProfileTitle} onClose={() => setProfile(null)} returnFocus={triggerRef}>
          <OrganizationProfileHostContext.Provider value={profile}>
            <OrganizationProfile organizationId={activeId} />
          </OrganizationProfileHostContext.Provider>
        </Dialog>
      ) : null}
      {creating ? (
        <CreateOrganization
          onClose={() => setCreating(false)}
          onCreated={(created) => notify(formatMessage(text.orgCreated, { name: created.name, role: created.roleLabel }))}
        />
      ) : null}
      {toast}
    </div>
  );
}
