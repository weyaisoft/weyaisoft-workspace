// SPDX-License-Identifier: MIT
// AcceptInvitation (ARC-0090, REQ-0155), for the page at organizations.invitationUrl. On its first render in the
// browser it reads evo_invitation from the address and removes it at once with history.replaceState, so the token is not
// left in the address bar, the history entry or a later Referer. The token then goes only in request bodies: POST
// /invitations/preview shows the organisation's name and the role; POST /invitations/accept joins.
//
// A signed-out visitor sees the invitation and the sign-in card, whose redirect is this page's address without the
// token. To find the token again after signing in, it is kept in this tab's sessionStorage, as the product's pending
// actions are (reverify.ts): under one key, with an expiry, read once and deleted when the invitation is accepted, is
// found not to work, or is replaced by another link. It is never put in an address this component builds.
//
// After accepting, the new organisation is made active and the browser goes to afterAcceptUrl.

import { type ReactNode, useEffect, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../../appearance/index.js";
import { navigation } from "../../controls/navigate.js";
import { formatMessage, useLocalization } from "../../localization/index.js";
import { type InvitationPreview, acceptInvitation, previewInvitation } from "../../organizations/api.js";
import { useAuthContext } from "../../provider/index.js";
import { searchWithoutMarker } from "../../provider/browser.js";
import { Avatar } from "../avatar.js";
import { Icon } from "../icons.js";
import { forgetPending, readStoredPending, storePending } from "../reverify.js";
import { SignIn } from "../signIn.js";
import { OrgMark, RoleBadge, refusalText, roleLabel } from "./shared.js";

/** The query parameter an invitation link carries its token in. */
export const INVITATION_PARAM = "evo_invitation";
const INVITATION_KEY = "evo-auth:invitation";
// The token's shape as core writes it: 32 random bytes in base64url.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface AcceptInvitationProps {
  /** Where the browser goes once the invitation is accepted, and from a link that does not work. Defaults to "/". */
  readonly afterAcceptUrl?: string;
}

/** The token from the address, removed from it at once; or the one this tab kept across a sign-in; or null. */
function takeToken(): string | null {
  const { pathname, search, hash } = window.location;
  const fromAddress = new URLSearchParams(search).get(INVITATION_PARAM);
  if (fromAddress !== null) {
    const kept = searchWithoutMarker(search, INVITATION_PARAM);
    window.history.replaceState(window.history.state, "", `${pathname}${kept ?? ""}${hash}`);
    forgetPending(INVITATION_KEY);
    if (!TOKEN.test(fromAddress)) return "";
    // The nonce storePending returns is not needed: the entry is found by its key and its token.
    storePending(INVITATION_KEY, { token: fromAddress });
    return fromAddress;
  }
  return storedToken();
}

function storedToken(): string | null {
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(INVITATION_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const entry = JSON.parse(raw) as { nonce?: unknown; token?: unknown };
    if (typeof entry.nonce !== "string" || typeof entry.token !== "string" || !TOKEN.test(entry.token)) return null;
    return readStoredPending(INVITATION_KEY, entry.nonce) === null ? null : entry.token;
  } catch {
    return null;
  }
}

type View =
  | { readonly kind: "loading" }
  | { readonly kind: "invalid" }
  | { readonly kind: "ready"; readonly preview: InvitationPreview }
  | { readonly kind: "already"; readonly preview: InvitationPreview };

export function AcceptInvitation({ afterAcceptUrl = "/" }: AcceptInvitationProps): ReactNode {
  const { isLoaded, isSignedIn, user, publicConfig, getToken, signOut, setActiveOrganization } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const variablesRef = useVariablesRef();
  // Read in the browser only, after the first render, so a server render and the hydrating render agree.
  const token = useRef<string | null | undefined>(undefined);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { basePath } = publicConfig;

  useEffect(() => {
    if (token.current !== undefined) return;
    token.current = takeToken();
    const value = token.current;
    if (value === null || value === "") {
      setView({ kind: "invalid" });
      return;
    }
    void previewInvitation(basePath, value).then((result) => {
      if (result.ok) setView({ kind: "ready", preview: result.value });
      else {
        if (result.error === "not_found") forgetPending(INVITATION_KEY);
        setView({ kind: "invalid" });
      }
    });
  }, [basePath]);

  if (!publicConfig.organizations.enabled) return null;

  const accept = async (): Promise<void> => {
    const value = token.current;
    if (busy || view.kind !== "ready" || typeof value !== "string" || value === "") return;
    setBusy(true);
    setProblem(null);
    const result = await acceptInvitation(getToken, basePath, value);
    if (result.ok) {
      forgetPending(INVITATION_KEY);
      await setActiveOrganization(result.value.organization.id);
      navigation.assign(afterAcceptUrl);
      return;
    }
    setBusy(false);
    if (result.error === "already_member") {
      forgetPending(INVITATION_KEY);
      setView({ kind: "already", preview: view.preview });
    } else if (result.error === "not_found") {
      forgetPending(INVITATION_KEY);
      setView({ kind: "invalid" });
    } else setProblem(refusalText(text, result.error, text.inviteFailed));
  };

  const card = (children: ReactNode, state?: string): ReactNode => (
    <div ref={variablesRef} className={`${ROOT_CLASS} ${part("invitation")}`} data-evo-state={state}>
      {children}
    </div>
  );

  if (view.kind === "loading" || !isLoaded) {
    return card(
      <section className={part("card")} aria-busy="true">
        <p className={part("notice")}>{text.loading}</p>
      </section>,
    );
  }

  if (view.kind === "invalid") {
    return card(
      <section className={part("card")} data-evo-ended="">
        <span data-evo-halo="" aria-hidden="true">
          <Icon name="link" size={20} />
        </span>
        <h1 className={part("title")}>{text.inviteInvalidTitle}</h1>
        <p>{text.inviteInvalidBody}</p>
        <a className={part("button")} data-evo-kind="secondary" href={afterAcceptUrl}>
          {text.inviteContinue}
        </a>
      </section>,
      "invalid",
    );
  }

  const { organizationName, role } = view.preview;
  const label = roleLabel(publicConfig, role);

  if (view.kind === "already") {
    return card(
      <section className={part("card")} data-evo-ended="">
        <OrgMark name={organizationName} imageUrl={null} size={48} />
        <h1 className={part("title")}>{text.inviteAlreadyTitle}</h1>
        <p>{formatMessage(text.inviteAlreadyBody, { name: organizationName })}</p>
        <a className={part("button")} data-evo-kind="primary" href={afterAcceptUrl}>
          {text.inviteContinue}
        </a>
      </section>,
      "already",
    );
  }

  if (!isSignedIn || user === null) {
    const { pathname, search } = window.location;
    return card(
      <>
        <section data-evo-summary="" aria-label={formatMessage(text.inviteJoin, { name: organizationName })}>
          <OrgMark name={organizationName} imageUrl={null} size={40} />
          <div>
            <b>{formatMessage(text.inviteJoin, { name: organizationName })}</b>
            <span>
              {text.inviteAs} <RoleBadge label={label} />
            </span>
          </div>
        </section>
        <p data-evo-hint="">{text.inviteSignInHint}</p>
        <SignIn redirect={`${pathname}${search}`} />
      </>,
      "signed-out",
    );
  }

  return card(
    <section className={part("card")}>
      <div data-evo-head="">
        <OrgMark name={organizationName} imageUrl={null} size={48} />
        <div>
          <h1 className={part("title")}>{formatMessage(text.inviteJoin, { name: organizationName })}</h1>
          <p>
            {text.inviteAs} <RoleBadge label={label} />
          </p>
        </div>
      </div>
      <div data-evo-as="">
        <p data-evo-label="">{text.inviteSignedInAs}</p>
        <div data-evo-who="">
          <Avatar name={user.name} picture={user.picture} />
          <b>{user.name}</b>
          <button type="button" data-evo-link="" onClick={() => void signOut().catch(() => undefined)}>
            {text.inviteNotYou}
          </button>
        </div>
      </div>
      {problem !== null ? (
        <p role="alert" className={part("message")}>
          {problem}
        </p>
      ) : null}
      <button type="button" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-busy={busy ? true : undefined} aria-disabled={busy ? true : undefined} onClick={() => void accept()}>
        {busy ? <Icon name="spinner" size={16} /> : null}
        {busy ? text.inviteAccepting : text.inviteAccept}
      </button>
      <p data-evo-fine="">{text.inviteFine}</p>
    </section>,
    "signed-in",
  );
}
