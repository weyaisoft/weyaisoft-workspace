// SPDX-License-Identifier: MIT
// State U1 (review 18 section 7 and section 12 point 7; ARC-0141, REQ-0205): a password sign-up whose chosen username was
// taken by the time its code or link was verified. The account is ready and the person is signed in; the card says the
// name was taken and offers another, with Save and Skip, before the page follows the redirect. Built once, and shown by
// the sign-up card's code step, SignIn's code step and the link's page, and by the second step when one came first.
//
// Save posts POST {basePath}/account/username, which sets a first name with no confirmation of identity (section 12 point
// 3). The page is not signed in yet in memory (the provider reads the new session on the next page load), so the token
// for that one request comes from POST {basePath}/token with the session's cookies, as the provider gets one. A name the
// rule refuses is answered on the card and nothing is sent; the server's refusals use the profile's strings. Skip, and a
// saved name, go where the sign-up was heading, on a full page load. That token is never handed to the provider while U1
// is open (an app's SignedOut around the card would unmount U1 at once); when U1 unmounts any other way, such as a press
// on the app's own header link, it asks the provider for one forced refresh, which adopts the session from its cookie, so
// the page the person moved to shows them signed in (review 18 section 15 A2 and P5).

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import { changeUsername } from "../email/account.js";
import { isUsername, normalizeUsername } from "../email/username.js";
import { isRecord } from "../hooks/request.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { useAuthContext } from "../provider/index.js";
import { usernameRefusal } from "./accountSections.js";
import { CardFrame } from "./emailSignIn.js";
import { Icon } from "./icons.js";

export interface UsernameTakenProps {
  readonly basePath: string;
  /** The name chosen at sign-up, which was taken; null when this browser cannot recall it (review 18 section 15 A3). */
  readonly username: string | null;
  readonly mounted: { readonly current: boolean };
  /** Follows the redirect: after Skip, and after a name is saved. */
  readonly onDone: () => void;
}

/** A token for the new session from POST {basePath}/token, which the sign-in's cookies allow; null for any other answer. */
async function sessionToken(basePath: string): Promise<string | null> {
  try {
    const response = await fetch(`${basePath}/token`, { method: "POST", credentials: "same-origin", cache: "no-store" });
    if (response.status !== 200) return null;
    const body: unknown = await response.json();
    return isRecord(body) && typeof body.accessToken === "string" ? body.accessToken : null;
  } catch {
    return null;
  }
}

/** U1: the taken name, a field for another, Save, and Skip. */
export function UsernameTakenStep({ basePath, username, mounted, onDone }: UsernameTakenProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // One token per Save, fetched when the request is first sent; a forced retry fetches a fresh one.
  const token = useRef<Promise<string | null> | null>(null);
  // Save or Skip has sent the browser on a full page load, which reads the session itself.
  const left = useRef(false);
  const { getToken: providerToken } = useAuthContext();
  const adopt = useRef(providerToken);
  adopt.current = providerToken;
  const live = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      // Checked after the cleanup, so React's development double mount, which runs the effect again at once, asks nothing.
      queueMicrotask(() => {
        if (live.current || left.current) return;
        void adopt.current({ force: true }).catch(() => null);
      });
    };
  }, []);

  const getToken = (options?: { readonly force?: boolean }): Promise<string | null> => {
    if (token.current === null || options?.force === true) token.current = sessionToken(basePath);
    return token.current;
  };

  const leave = (): void => {
    if (leaving) return;
    setLeaving(true);
    left.current = true;
    onDone();
  };

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (saving || leaving) return;
    const name = normalizeUsername(draft.trim());
    if (!isUsername(name)) {
      setError(text.usernameInvalid);
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setSaving(true);
    token.current = null;
    const result = await changeUsername(getToken, basePath, name);
    if (!mounted.current) return;
    if (result.ok) {
      // The button keeps waiting until the browser leaves.
      setLeaving(true);
      left.current = true;
      onDone();
      return;
    }
    setSaving(false);
    setError(usernameRefusal(result.error, text));
    inputRef.current?.focus();
  };

  const busy = saving || leaving;
  return (
    <CardFrame titleId={titleId}>
      <div className={part("header")} data-evo-tight="">
        <h2 id={titleId} className={part("title")}>
          {text.usernameTakenTitle}
        </h2>
      </div>
      <p data-evo-lede="">{username === null ? text.usernameTakenBodyUnnamed : withName(text.usernameTakenBody, username)}</p>
      <form data-evo-username-form="" noValidate onSubmit={(event) => void save(event)}>
        <div className={part("field")}>
          <label className={part("fieldLabel")} htmlFor={fieldId}>
            {text.usernameField}
          </label>
          <span data-evo-input-icon="">
            <Icon name="user" />
            <input
              ref={inputRef}
              id={fieldId}
              className={part("input")}
              type="text"
              name="new-username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={draft}
              readOnly={busy}
              aria-invalid={error !== null ? true : undefined}
              aria-describedby={error !== null ? errorId : hintId}
              onChange={(event) => {
                setDraft(event.target.value);
                if (error !== null) setError(null);
              }}
            />
          </span>
          {error !== null ? (
            <p className={part("fieldHelp")} id={errorId} data-evo-error="" role="alert">
              <Icon name="alertCircle" size={13} />
              <span>{error}</span>
            </p>
          ) : (
            <p className={part("fieldHelp")} id={hintId}>
              <span>{text.usernameHint}</span>
            </p>
          )}
        </div>
        <button type="submit" className={part("button")} data-evo-kind="primary" data-evo-size="lg" aria-disabled={busy ? true : undefined} aria-busy={saving ? true : undefined}>
          {saving ? <Icon name="spinner" size={14} /> : null}
          {saving ? text.nameSaving : text.nameSave}
        </button>
      </form>
      <p data-evo-alt-line="">
        <button type="button" data-evo-text-button="" aria-disabled={busy ? true : undefined} onClick={leave}>
          {text.usernameSkip}
        </button>
      </p>
    </CardFrame>
  );
}

/** The body with the chosen name in bold, as the code step sets an address, kept on one line (review 18 section 15 P4). */
function withName(template: string, username: string): ReactNode {
  const at = template.indexOf("{username}");
  if (at < 0) return formatMessage(template, { username });
  return (
    <>
      {template.slice(0, at)}
      <b data-evo-username="">{username}</b>
      {template.slice(at + "{username}".length)}
    </>
  );
}
