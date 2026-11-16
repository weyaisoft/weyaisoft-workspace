// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// SignIn (ARC-0018): a card with a title and one SignInButton per provider in the public config. It renders once the
// provider has loaded and nobody is signed in, and nothing otherwise. Each button shows the provider's tile, its text
// and a chevron (ARC-0019); the tile and the chevron are hidden from assistive technology, so the name is the text.
//
// With passkeys on in the public config and a browser that can use one (ARC-0079, REQ-0135), the list ends with "Sign
// in with a passkey", the same button with the passkey's tile. Whether the browser can is read after mount, so the server
// render and the first browser render agree. Its click runs the passkey sign-in; while the browser shows its own prompt
// the button waits and the provider buttons are held. On success the server has set the session cookies and the browser
// goes to the same place a provider sign-in lands: the redirect prop when it is a relative path, otherwise the page the
// user is on, and the provider reads the new session on that page load. A cancelled prompt returns the card to its normal
// state with nothing more sent; any other failure shows one refusal line on the card.
//
// A sign-in that did not finish comes back to this page with error=<code> (a refusal at the provider, a cancel there, a
// failed callback). The card shows that in the same refusal line, read from the page's own address after mount, until a
// passkey sign-in is started.
//
// The shared sign-in server's link (ARC-0055): a hub's sign-in page is reached from its chooser with
// ?redirect=<the way back to authorize>, and for a re-confirmation with intent=reverify as well. The page's own address is
// read after mount. redirect counts only as a single relative path the redirect rule accepts; anything else is ignored
// and the card behaves as without it. Without a redirect prop it is where the buttons send the person after signing in,
// with a full-page navigation, since it is a hub route and not a page of the app. With intent=reverify (and that
// redirect) the card never signs anyone in: signed in, it confirms the person with their passkey (the reverify routes,
// which stamp the session) and then goes to the redirect; if the prompt is cancelled or the server refuses, it stays with
// "Try again" and "Cancel", and Cancel goes to the redirect unconfirmed, where the hub answers the client
// login_required. With nobody signed in it goes to the redirect as it is, where the hub decides again.
//
// Signing in by email (ARC-0104, REQ-0163, PRD/mockups/REQ-0163.html), shown only as publicConfig's emailAuth says; an
// older publicConfig without emailAuth reads as off and the card is as before. With emailAuth.code or emailAuth.link on,
// the card ends with "or" and an address field; Continue asks the server for a message (POST /email/sign-in/code) and
// the card becomes the code step, or, with only the link on, the step that says a link was sent (emailSignIn.tsx).
// While the request is out the provider buttons are held, as they are while a passkey prompt shows. On load SignIn
// takes evo_email_link out of the address bar; with emailAuth.link on it shows the link's page, whose button is the
// only thing that sends the token.
//
// Passkey autofill (ARC-0131, REQ-0195): the field's autocomplete is "email webauthn" ("username webauthn" while
// usernames are on), and while the card shows that field with passkeys on, nothing else under way and a browser that
// can, usePasskeyAutofill keeps a conditional passkey request open on it, so the browser offers the person's saved
// passkeys in the field's own list. Picking one
// lands where the passkey button does; a refusal shows the passkey button's refusal line. The button, a provider, the
// address's Continue and "Create an account" each stop the request before they do anything, and a step that replaces
// the field (the second step among them) unmounts it. Autofill adds nothing visible: the browser draws the list.
//
// Usernames (review 18 section 7 and section 12 point 8): while publicConfig.usernames is true (with passwords on), the
// field is "Email or username", type="text", autocomplete="username webauthn", with no placeholder (section 14 point
// C8; the mail icon stays). Continue trims what was typed; a value
// with "@" gets the address check, and one without has its ASCII capitals lower-cased and gets the username rule. A name
// that fails the rule is refused under the field with the sign-in refusal string and nothing is sent; one that passes
// goes to the password step, which signs in by name. While usernames are off the field is "Email address",
// type="email", autocomplete="email webauthn". Autofill stays on the field either way.

import { type FormEvent, type MouseEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../appearance/index.js";
import { SignInButton } from "../controls/index.js";
import { navigation } from "../controls/navigate.js";
import { currentRedirect, isRelativeRedirect } from "../controls/redirect.js";
import { formatMessage, signInWithText, useLocalization } from "../localization/index.js";
import { forgetAddress, looksLikeAddress, rememberAddress } from "../email/address.js";
import { requestEmailSignIn } from "../email/api.js";
import { isUsername, normalizeUsername } from "../email/username.js";
import { reverifyWithPasskey, signInWithPasskey } from "../passkeys/api.js";
import { usePasskeyAutofill } from "../passkeys/autofill.js";
import { passkeysSupported } from "../passkeys/webauthn.js";
import { searchWithoutMarker } from "../provider/browser.js";
import { useAuthContext } from "../provider/index.js";
import { type PendingStep, SECOND_STEP_PARAM, SECOND_STEP_VALUE, cancelSecondStep, readSecondStep } from "../secondFactor/api.js";
import { EmailIcon } from "./emailIcons.js";
import { EmailCodeStep, EmailLinkPage, EmailLinkSentStep, takeEmailLinkToken } from "./emailSignIn.js";

/** The query parameter a passkey sign-up's link carries its token in (review 17 section 12 point 8). */
export const PASSKEY_SIGN_UP_PARAM = "evo_passkey_sign_up";
import { Icon, PasskeyTile, ProviderTile } from "./icons.js";
import { PasswordReset, PasswordStep } from "./passwordSignIn.js";
import { SecondStep } from "./secondStep.js";
import { SecondStepContext, forgetTakenUsername, takeTakenUsername } from "./stepHandoff.js";
import { PasskeySignUpLanding } from "./passkeySignUp.js";
import { SignUpCard, signUpOffered } from "./signUp.js";

export interface SignInProps {
  /** Where to land after signing in, passed to each provider button. Default: the page the user is on. */
  readonly redirect?: string;
  /**
   * Where "Create an account" goes while password sign-up is on: a page that renders SignUp. Without it the card shows
   * the sign-up form in its own place.
   */
  readonly signUpUrl?: string;
}

type PasskeyState = "idle" | "waiting" | "refused";

/**
 * The step after the address: the code to type, the link-only message or the password; the reset, which starts from
 * the password step; or the sign-up form shown in the card's place. `username` marks a password step reached with a
 * username, whose `address` is then the name, and the reset started from it.
 */
type EmailStep =
  | { readonly kind: "code" | "link" | "password" | "reset"; readonly address: string; readonly username?: boolean }
  | { readonly kind: "signup" };

/** What the page's own address asks of the card: a way back, whether it is a re-confirmation, and whether a sign-in failed. */
interface PageLink {
  readonly back: string | null;
  readonly reverify: boolean;
  readonly failed: boolean;
}

/** The single value of a query parameter, or null when it is absent or repeated. */
function single(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? (values[0] as string) : null;
}

/**
 * Removes ?evo_step=second_factor from the address bar, keeping everything else, and says whether it was there. The
 * marker only makes the card ask GET /signin/second-factor; it never names a method (review 16 section 13 point 4).
 */
function takeStepMarker(): boolean {
  const { pathname, search, hash } = window.location;
  if (!new URLSearchParams(search).getAll(SECOND_STEP_PARAM).includes(SECOND_STEP_VALUE)) return false;
  const kept = searchWithoutMarker(search, SECOND_STEP_PARAM);
  window.history.replaceState(window.history.state, "", `${pathname}${kept ?? ""}${hash}`);
  return true;
}

function readPageLink(): PageLink {
  const params = new URLSearchParams(window.location.search);
  const redirect = single(params, "redirect");
  const back = redirect !== null && isRelativeRedirect(redirect) ? redirect : null;
  return { back, reverify: back !== null && single(params, "intent") === "reverify", failed: params.has("error") };
}

export function SignIn({ redirect, signUpUrl }: SignInProps): ReactNode {
  const { isLoaded, isSignedIn, publicConfig, localization } = useAuthContext();
  const { basePath } = publicConfig;
  const [supported, setSupported] = useState(false);
  const [link, setLink] = useState<PageLink | null>(null);
  // The email link's token, taken from the address once per mount and held in memory only.
  const emailToken = useRef<string | null | undefined>(undefined);
  const [landing, setLanding] = useState<string | null>(null);
  // A passkey sign-up's link (evo_passkey_sign_up), taken the same way; then S3, once its landing has proved the address.
  const [signUpLanding, setSignUpLanding] = useState<string | null>(null);
  const [signUpProved, setSignUpProved] = useState(false);
  // The pending second step being shown, and whether the marker's step is still being read.
  const [second, setSecond] = useState<{ readonly pending: PendingStep; readonly afterReset: boolean } | null>(null);
  const [readingStep, setReadingStep] = useState(false);
  const stepRead = useRef(false);
  const mounted = useRef(true);
  const handoff = useCallback((pending: PendingStep, afterReset?: boolean) => {
    setLanding(null);
    setSecond({ pending, afterReset: afterReset === true });
  }, []);

  useEffect(() => {
    mounted.current = true;
    setSupported(passkeysSupported());
    setLink(readPageLink());
    if (emailToken.current === undefined) {
      emailToken.current = takeEmailLinkToken();
      setLanding(emailToken.current);
      setSignUpLanding(takeEmailLinkToken(PASSKEY_SIGN_UP_PARAM));
    }
    // Back from a provider with a second step pending: the server says what it is, or the normal sign-in shows.
    if (!stepRead.current) {
      stepRead.current = true;
      if (takeStepMarker()) {
        setReadingStep(true);
        // A sign-up on a page of its own whose chosen name was taken carries it here, for U1 after the step (ARC-0137).
        const takenUsername = takeTakenUsername();
        void readSecondStep(basePath).then((pending) => {
          if (!mounted.current) return;
          setReadingStep(false);
          if (pending !== null) setSecond({ pending: takenUsername === undefined ? pending : { ...pending, takenUsername }, afterReset: false });
        });
      } else forgetTakenUsername();
    }
    return () => {
      mounted.current = false;
    };
    // The base path is read once, as the card reads the address once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (link?.reverify === true && link.back !== null) {
    return <ReverifyCard back={link.back} supported={supported} mounted={mounted} />;
  }
  if (!isLoaded || isSignedIn || readingStep) return null;
  const given = redirect !== undefined && isRelativeRedirect(redirect) ? redirect : undefined;
  if (second !== null) {
    return (
      <SecondStep
        pending={second.pending}
        afterReset={second.afterReset}
        back={given ?? link?.back ?? null}
        passkeySupported={publicConfig.passkeys && supported}
        mounted={mounted}
        onLeave={() => setSecond(null)}
      />
    );
  }
  if (signUpProved) {
    return (
      <SignUpCard
        back={given ?? link?.back ?? null}
        mounted={mounted}
        start="name"
        onSignIn={() => {
          setSignUpProved(false);
          setSignUpLanding(null);
        }}
      />
    );
  }
  if (signUpLanding !== null && publicConfig.passkeySignUp && publicConfig.emailAuth.signUp) {
    return (
      <PasskeySignUpLanding
        basePath={publicConfig.basePath}
        token={signUpLanding}
        codeOn={publicConfig.emailAuth.code}
        mounted={mounted}
        onProved={() => setSignUpProved(true)}
        onLeave={() => setSignUpLanding(null)}
      />
    );
  }
  if (landing !== null && publicConfig.emailAuth.link) {
    return (
      <SecondStepContext.Provider value={handoff}>
        <EmailLinkPage
          basePath={publicConfig.basePath}
          token={landing}
          back={given ?? link?.back ?? null}
          codeOn={publicConfig.emailAuth.code}
          appName={publicConfig.appName}
          mounted={mounted}
          onLeave={() => setLanding(null)}
        />
      </SecondStepContext.Provider>
    );
  }
  return (
    <SecondStepContext.Provider value={handoff}>
      <SignInCard
        redirect={redirect ?? link?.back ?? undefined}
        back={given ?? link?.back ?? null}
        offerPasskey={publicConfig.passkeys && supported}
        returnedFailed={link?.failed === true}
        signUpUrl={signUpUrl}
        localization={localization}
        mounted={mounted}
      />
    </SecondStepContext.Provider>
  );
}

interface SignInCardProps {
  /** What each provider button sends as its redirect. */
  readonly redirect: string | undefined;
  /** Where a passkey sign-in lands, or null for the page the user is on. */
  readonly back: string | null;
  readonly offerPasskey: boolean;
  /** The page's address says a sign-in did not finish (error=<code>). */
  readonly returnedFailed: boolean;
  readonly signUpUrl: string | undefined;
  readonly localization: unknown;
  readonly mounted: { readonly current: boolean };
}

function SignInCard({ redirect, back, offerPasskey, returnedFailed, signUpUrl, localization, mounted }: SignInCardProps): ReactNode {
  const { publicConfig } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const rootRef = useVariablesRef();
  const titleId = useId();
  const emailId = useId();
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const [state, setState] = useState<PasskeyState>("idle");
  const [triedPasskey, setTriedPasskey] = useState(false);
  const [address, setAddress] = useState("");
  const [addressError, setAddressError] = useState(false);
  const [sending, setSending] = useState(false);
  const [emailRefusal, setEmailRefusal] = useState<string | null>(null);
  const [step, setStep] = useState<EmailStep | null>(null);
  const [cameBack, setCameBack] = useState(false);
  const { code: codeOn, link: linkOn, password: passwordOn } = publicConfig.emailAuth;
  const emailOn = codeOn || linkOn || passwordOn;
  // A username signs in with its password, so the field takes one only while passwords are on as well.
  const usernamesOn = publicConfig.usernames && passwordOn;
  const waiting = state === "waiting";
  const held = waiting || sending;
  const refusal =
    state === "refused" ? text.passkeySignInFailed : emailRefusal !== null ? emailRefusal : returnedFailed && !triedPasskey && !cameBack ? text.signInFailed : null;

  // Passkey autofill on the email field (ARC-0131): only while the field is shown and nothing else is under way. Every
  // other way to sign in calls autofill.stop() before it sends anything, and holding the card turns it off.
  const autofill = usePasskeyAutofill({
    basePath: publicConfig.basePath,
    enabled: offerPasskey && emailOn && step === null && !held,
    field: emailInputRef,
    onSignedIn: () => {
      if (mounted.current) navigation.assign(back ?? currentRedirect() ?? "/");
    },
    onRefused: () => {
      if (!mounted.current) return;
      setTriedPasskey(true);
      setEmailRefusal(null);
      setState("refused");
    },
  });

  // Back from a step, the address field has the focus again, with the address kept for correcting.
  useEffect(() => {
    if (step === null && cameBack) emailInputRef.current?.focus();
  }, [step, cameBack]);

  const startPasskey = (): void => {
    if (held) return;
    autofill.stop();
    setTriedPasskey(true);
    setEmailRefusal(null);
    setState("waiting");
    // A pending second step this browser may still hold would turn the passkey options into the step's own, so it is
    // cancelled first (review 16 section 17 point 3); the cookie cannot be read here, so it is cancelled whenever
    // two-step sign-in is on.
    const before = publicConfig.secondFactor === undefined ? Promise.resolve() : cancelSecondStep(publicConfig.basePath);
    void before.then(() => signInWithPasskey(publicConfig.basePath)).then((result) => {
      if (!mounted.current) return;
      if (result.ok) {
        // The button keeps waiting until the browser leaves.
        navigation.assign(back ?? currentRedirect() ?? "/");
        return;
      }
      setState(result.error === "cancelled" ? "idle" : "refused");
    });
  };

  // A provider's sign-in is held while the browser shows the passkey prompt or the email request is out.
  const holdWhileWaiting = (event: MouseEvent<HTMLButtonElement>): void => {
    if (held) event.preventDefault();
    else autofill.stop();
  };

  const sendEmail = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (held) return;
    const typed = address.trim();
    // A value without "@" is a username while usernames are on: checked here, and nothing is sent until the password.
    // A name the rule refuses starts no sign-in, so autofill keeps running, as for a malformed address below.
    if (usernamesOn && !typed.includes("@")) {
      const name = normalizeUsername(typed);
      if (!isUsername(name)) {
        setAddressError(true);
        emailInputRef.current?.focus();
        return;
      }
      autofill.stop();
      setAddressError(false);
      setEmailRefusal(null);
      setState("idle");
      setStep({ kind: "password", address: name, username: true });
      return;
    }
    // A malformed address starts no sign-in, so autofill keeps running: the field usually has the focus already, and no
    // focus event would start it again.
    if (!looksLikeAddress(typed)) {
      setAddressError(true);
      emailInputRef.current?.focus();
      return;
    }
    autofill.stop();
    setAddressError(false);
    setEmailRefusal(null);
    setState("idle");
    // With passwords on, the address leads to the password step and nothing is sent yet.
    if (passwordOn) {
      setStep({ kind: "password", address: typed });
      return;
    }
    setSending(true);
    const result = await requestEmailSignIn(publicConfig.basePath, typed);
    if (!mounted.current) return;
    setSending(false);
    if (result.ok) {
      rememberAddress(typed);
      setStep({ kind: codeOn ? "code" : "link", address: typed });
      return;
    }
    if (result.error === "email_address") {
      setAddressError(true);
      emailInputRef.current?.focus();
    } else setEmailRefusal(result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed);
  };

  // "Email me a code" on the password step: the request Continue sends without passwords; a refusal stays on the step.
  const emailMe = async (typed: string): Promise<string | null> => {
    const result = await requestEmailSignIn(publicConfig.basePath, typed);
    if (!mounted.current) return null;
    if (result.ok) {
      rememberAddress(typed);
      setStep({ kind: codeOn ? "code" : "link", address: typed });
      return null;
    }
    return result.error === "rate_limited" ? text.emailRateLimited : text.emailSendFailed;
  };

  const leaveStep = (): void => {
    forgetAddress();
    setCameBack(true);
    setStep(null);
  };

  const toSignUp = (): void => {
    if (held) return;
    autofill.stop();
    if (signUpUrl !== undefined) navigation.assign(signUpUrl);
    else setStep({ kind: "signup" });
  };

  if (step !== null) {
    switch (step.kind) {
      case "code":
        return <EmailCodeStep basePath={publicConfig.basePath} address={step.address} back={back} linkOn={linkOn} mounted={mounted} onBack={leaveStep} />;
      case "link":
        return <EmailLinkSentStep basePath={publicConfig.basePath} address={step.address} mounted={mounted} onBack={leaveStep} />;
      case "password":
        return (
          <PasswordStep
            basePath={publicConfig.basePath}
            address={step.address}
            username={step.username === true}
            usernames={usernamesOn}
            back={back}
            other={step.username === true ? null : codeOn ? "code" : linkOn ? "link" : null}
            mounted={mounted}
            onBack={leaveStep}
            onForgot={() => setStep(step.username === true ? { kind: "reset", address: "", username: true } : { kind: "reset", address: step.address })}
            onEmailMe={() => emailMe(step.address)}
          />
        );
      case "reset":
        return (
          <PasswordReset
            basePath={publicConfig.basePath}
            address={step.address}
            fromUsername={step.username === true}
            back={back}
            appName={publicConfig.appName}
            mounted={mounted}
            onLeave={leaveStep}
          />
        );
      case "signup":
        return <SignUpCard back={back} mounted={mounted} onSignIn={leaveStep} />;
    }
  }

  const hasList = publicConfig.providers.length > 0 || offerPasskey;

  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId}>
      <div className={part("header")}>
        <h2 id={titleId} className={part("title")}>
          {text.signInTitle}
        </h2>
      </div>
      {refusal !== null ? (
        <p role="alert" className={part("message")} data-evo-refusal="">
          <Icon name="alertCircle" />
          <span>{refusal}</span>
        </p>
      ) : null}
      {hasList ? (
      <ul className={part("providerList")}>
        {publicConfig.providers.map((provider, index) => (
          <li key={provider.id}>
            <SignInButton provider={provider.id} redirect={redirect} className={part("providerButton")} aria-disabled={held ? true : undefined} onClick={holdWhileWaiting}>
              <ProviderTile index={index} label={provider.label} />
              <span>{signInWithText(localization, text, provider)}</span>
              <Icon name="chevronRight" size={14} />
            </SignInButton>
          </li>
        ))}
        {offerPasskey ? (
          <li>
            <button type="button" className={part("providerButton")} aria-disabled={held ? true : undefined} aria-busy={waiting ? true : undefined} onClick={startPasskey}>
              <PasskeyTile />
              <span>{waiting ? text.passkeyWaiting : text.signInWithPasskey}</span>
              <Icon name={waiting ? "spinner" : "chevronRight"} size={14} />
            </button>
          </li>
        ) : null}
      </ul>
      ) : null}
      {emailOn ? (
        <>
          {hasList ? (
            <div role="separator" data-evo-divider="">
              <span />
              {text.emailOr}
              <span />
            </div>
          ) : null}
          <form data-evo-email-form="" noValidate onSubmit={(event) => void sendEmail(event)}>
            <div className={part("field")}>
              <label className={part("fieldLabel")} htmlFor={emailId}>
                {usernamesOn ? text.emailOrUsernameLabel : text.emailLabel}
              </label>
              <span data-evo-input-icon="">
                <EmailIcon name="mail" />
                <input
                  ref={emailInputRef}
                  id={emailId}
                  className={part("input")}
                  type={usernamesOn ? "text" : "email"}
                  name={usernamesOn ? "username" : "email"}
                  autoComplete={usernamesOn ? "username webauthn" : "email webauthn"}
                  inputMode={usernamesOn ? undefined : "email"}
                  autoCapitalize={usernamesOn ? "none" : undefined}
                  spellCheck={false}
                  placeholder={usernamesOn ? undefined : text.emailPlaceholder}
                  value={address}
                  readOnly={sending}
                  aria-invalid={addressError ? true : undefined}
                  aria-describedby={addressError ? `${emailId}-help` : undefined}
                  onChange={(event) => {
                    setAddress(event.target.value);
                    if (addressError) setAddressError(false);
                  }}
                />
              </span>
              {addressError ? (
                <p className={part("fieldHelp")} id={`${emailId}-help`} data-evo-error="">
                  <Icon name="alertCircle" size={13} />
                  <span>{usernamesOn && !address.includes("@") ? text.usernameSignInRefused : text.emailInvalid}</span>
                </p>
              ) : null}
            </div>
            <button
              type="submit"
              className={part("button")}
              data-evo-kind="primary"
              data-evo-size="lg"
              aria-disabled={held ? true : undefined}
              aria-busy={sending ? true : undefined}
            >
              {sending ? <Icon name="spinner" size={14} /> : null}
              {sending ? (codeOn ? text.emailSendingCode : text.emailSendingLink) : text.emailContinue}
            </button>
          </form>
        </>
      ) : null}
      {signUpOffered(publicConfig) ? (
        <p data-evo-alt-line="">
          {publicConfig.appName === null ? text.signUpPromptNoApp : formatMessage(text.signUpPrompt, { app: publicConfig.appName })}{" "}
          <button type="button" data-evo-text-button="" aria-disabled={held ? true : undefined} onClick={toSignUp}>
            {text.createAccountLink}
          </button>
        </p>
      ) : null}
      {waiting ? (
        <p role="status" className={part("notice")} data-evo-wait-note="">
          <Icon name="info" />
          <span>{text.passkeyWaitNote}</span>
        </p>
      ) : null}
    </div>
  );
}

type ReverifyState = "waiting" | "cancelled" | "refused";

interface ReverifyCardProps {
  readonly back: string;
  readonly supported: boolean;
  readonly mounted: { readonly current: boolean };
}

/**
 * The hub's re-confirmation: once loaded, signed out goes back at once; signed in runs the passkey reverification by
 * itself, once per mount, and goes back when it succeeds. A browser that cannot use a passkey, a cancelled prompt and a
 * refusal all leave "Try again" and "Cancel"; only a refusal or a browser fault shows the refusal line.
 */
function ReverifyCard({ back, supported, mounted }: ReverifyCardProps): ReactNode {
  const { isLoaded, isSignedIn, getToken, publicConfig } = useAuthContext();
  const part = usePartClass();
  const text = useLocalization();
  const rootRef = useVariablesRef();
  const titleId = useId();
  const [state, setState] = useState<ReverifyState>("waiting");
  const started = useRef(false);
  const waiting = state === "waiting";

  const confirm = (): void => {
    setState("waiting");
    void reverifyWithPasskey(getToken, publicConfig.basePath).then((result) => {
      if (!mounted.current) return;
      if (result.ok) {
        // The button keeps waiting until the browser leaves.
        navigation.assign(back);
        return;
      }
      setState(result.error === "cancelled" ? "cancelled" : "refused");
    });
  };

  useEffect(() => {
    if (!isLoaded || started.current) return;
    started.current = true;
    if (!isSignedIn) {
      navigation.assign(back);
      return;
    }
    if (!supported || !publicConfig.passkeys) {
      setState("cancelled");
      return;
    }
    confirm();
    // The ceremony starts once, when the provider has loaded; a later change of the token getter does not restart it.
  },[isLoaded, isSignedIn, supported, publicConfig.passkeys, back]);

  if (!isLoaded || !isSignedIn) return null;

  const tryAgain = (): void => {
    if (waiting || !supported) return;
    confirm();
  };

  return (
    <div ref={rootRef} className={`${ROOT_CLASS} ${part("card")}`} role="group" aria-labelledby={titleId}>
      <div className={part("header")}>
        <h2 id={titleId} className={part("title")}>
          {text.passkeyReverifyTitle}
        </h2>
      </div>
      {state === "refused" ? (
        <p role="alert" className={part("message")} data-evo-refusal="">
          <Icon name="alertCircle" />
          <span>{text.passkeyReverifyFailed}</span>
        </p>
      ) : null}
      <ul className={part("providerList")}>
        <li>
          <button
            type="button"
            className={part("providerButton")}
            aria-disabled={waiting || !supported ? true : undefined}
            aria-busy={waiting ? true : undefined}
            onClick={tryAgain}
          >
            <PasskeyTile />
            <span>{waiting ? text.passkeyWaiting : text.passkeyTryAgain}</span>
            <Icon name={waiting ? "spinner" : "chevronRight"} size={14} />
          </button>
        </li>
      </ul>
      {waiting ? (
        <p role="status" className={part("notice")} data-evo-wait-note="">
          <Icon name="info" />
          <span>{text.passkeyWaitNote}</span>
        </p>
      ) : (
        <div data-evo-card-actions="">
          <button type="button" className={part("cancelButton")} onClick={() => navigation.assign(back)}>
            {text.cancel}
          </button>
        </div>
      )}
    </div>
  );
}
