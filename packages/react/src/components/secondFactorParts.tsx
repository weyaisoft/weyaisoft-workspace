// SPDX-License-Identifier: MIT
// The pieces of two-step sign-in that the sign-in card and the profile share (ARC-0123; PRD/mockups/REQ-0189.html and
// REQ-0190.html as reference): the set-up view (the QR code at a fixed 200 CSS px with its quiet zone, "Can't scan?"
// showing the key in groups of four with a copy control, and the code to confirm), the backup codes shown once with copy
// and "Download as .txt", the account the step is for, and the wait in whole minutes.
//
// The secret, the QR code and the codes live only in the props of the screen that shows them: nothing here logs, stores
// or puts them in an address. The QR code is an image source (a data URI of the server's SVG), so no markup is inserted
// and the page's CSP (img-src data:) allows it. Copying writes to the clipboard only when the person presses Copy; the
// download is a file made in memory and released at once.

import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { usePartClass } from "../appearance/index.js";
import { formatMessage, useLocalization } from "../localization/index.js";
import { type AuthenticatorSecret, backupCodesFile, groupsOfFour, qrSource } from "../secondFactor/api.js";
import { Avatar } from "./avatar.js";
import { CodeField } from "./emailSignIn.js";
import { Icon } from "./icons.js";

/** Whole minutes to wait, rounded up, at least one (review 16 section 14 point 8). */
export function waitMinutes(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

/** The app's name for a sentence: appName, or the page's host name once mounted (empty on the server's render). */
export function useAppName(appName: string | null): string {
  const [host, setHost] = useState("");
  useEffect(() => {
    if (appName === null) setHost(window.location.hostname);
  }, [appName]);
  return appName ?? host;
}

/**
 * The caption under the QR code: the template with {app} in bold and {account} kept whole, with the brackets round it,
 * so an address never breaks at its hyphens; one too long for the column ends in an ellipsis and shows whole on hover.
 */
function ShowsAs({ template, app, account }: { readonly template: string; readonly app: string; readonly account: string }): ReactNode {
  const parts: ReactNode[] = [];
  let rest = template;
  for (;;) {
    const match = /\(\{account\}\)|\{account\}|\{app\}/.exec(rest);
    if (match === null) break;
    parts.push(rest.slice(0, match.index));
    if (match[0] === "{app}") parts.push(<b key={parts.length}>{app}</b>);
    else
      parts.push(
        <span key={parts.length} data-evo-caption-account="" title={account}>
          {match[0] === "{account}" ? account : `(${account})`}
        </span>,
      );
    rest = rest.slice(match.index + match[0].length);
  }
  parts.push(rest);
  return <>{parts}</>;
}

/** Copies text when pressed, and says so for a moment. Nothing is read back. */
function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = (value: string): void => {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    void clipboard?.writeText(value).catch(() => undefined);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };
  return [copied, copy];
}

/** The account a pending step is for: a masked address with the mail mark, or a display name with its avatar. */
export function AccountChip({ account }: { readonly account: string }): ReactNode {
  const text = useLocalization();
  const masked = account.includes("•••");
  return (
    <p data-evo-account-chip="" title={account}>
      <span data-evo-visually-hidden="">{text.secondStepSigningInAs} </span>
      {masked ? (
        <span data-evo-account-mark="" aria-hidden="true">
          <Icon name="mail" size={12} />
        </span>
      ) : (
        <Avatar name={account} picture={null} />
      )}
      <span data-evo-account-name="">{account}</span>
    </p>
  );
}

export interface SetupViewProps {
  readonly secret: AuthenticatorSecret;
  readonly digits: string;
  readonly onDigits: (digits: string) => void;
  readonly inputRef: { current: HTMLInputElement | null };
  /** wrong: the last code was refused; held: a request is out. */
  readonly state: "wrong" | "held" | undefined;
  /** The app's name, for the wrong-code line. */
  readonly app: string;
  /** The profile's smaller cells. */
  readonly small?: boolean;
}

/** The QR code with what it shows as, and the two numbered steps: scan (or type the key), then the code it shows. */
export function SetupView({ secret, digits, onDigits, inputRef, state, app, small = false }: SetupViewProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const labelId = useId();
  const errorId = useId();
  const [showKey, setShowKey] = useState(false);
  const [copied, copy] = useCopied();
  const groups = groupsOfFour(secret.secret);
  return (
    <div data-evo-setup="">
      <figure data-evo-qr="">
        <span data-evo-qr-plate="">
          <img src={qrSource(secret.qrSvg)} width={200} height={200} alt={text.setupQrLabel} draggable={false} />
        </span>
        <figcaption>
          <ShowsAs template={text.setupShowsAs} app={secret.issuer} account={secret.label} />
        </figcaption>
      </figure>
      <ol data-evo-steps="">
        <li>
          <span data-evo-step-n="" aria-hidden="true">
            1
          </span>
          <div>
            <b>{text.setupScan}</b>
            {showKey ? (
              <>
                <p>{text.setupTypeKey}</p>
                <div data-evo-secret="">
                  <code aria-label={formatMessage(text.setupKeyLabel, { key: groups.join(" ") })}>
                    {groups.map((group, index) => (
                      <span key={`${index}-${group}`}>{group}</span>
                    ))}
                  </code>
                  <button
                    type="button"
                    data-evo-icon-button=""
                    data-evo-done={copied ? "" : undefined}
                    aria-label={copied ? text.setupKeyCopied : text.setupCopyKey}
                    title={copied ? text.codesCopied : text.codesCopy}
                    onClick={() => copy(secret.secret)}
                  >
                    <Icon name={copied ? "check" : "copy"} size={15} />
                  </button>
                </div>
              </>
            ) : (
              <p>
                {text.setupAnyApp}{" "}
                <button type="button" data-evo-inline-link="" onClick={() => setShowKey(true)}>
                  {text.setupCantScan}
                </button>
              </p>
            )}
          </div>
        </li>
        <li>
          <span data-evo-step-n="" aria-hidden="true">
            2
          </span>
          <div>
            <label id={labelId} htmlFor={`${labelId}-input`} data-evo-step-label="">
              {text.setupEnterCode}
            </label>
            <CodeField labelId={labelId} inputRef={inputRef} digits={digits} onDigits={onDigits} state={state} describedBy={state === "wrong" ? errorId : undefined} small={small} />
            {state === "wrong" ? (
              <p className={part("fieldHelp")} id={errorId} data-evo-error="" role="alert">
                <Icon name="alertCircle" size={13} />
                <span>{formatMessage(text.setupWrongCode, { app })}</span>
              </p>
            ) : null}
          </div>
        </li>
      </ol>
    </div>
  );
}

export interface CodesBlockProps {
  readonly codes: readonly string[];
  /** The line beside the codes. */
  readonly side: string;
  /** The .txt file's first line. */
  readonly heading: string;
}

/** The ten codes in two columns, with what to do with them, Copy and "Download as .txt". */
export function CodesBlock({ codes, side, heading }: CodesBlockProps): ReactNode {
  const part = usePartClass();
  const text = useLocalization();
  const [copied, copy] = useCopied();

  const download = (): void => {
    const file = new Blob([backupCodesFile(heading, text.codesFileNote, codes)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "backup-codes.txt";
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div data-evo-codes-row="">
      <ol data-evo-codes="" aria-label={text.codesListLabel}>
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ol>
      <div data-evo-codes-side="">
        <p>{side}</p>
        <div data-evo-codes-actions="">
          <button type="button" className={part("revokeButton")} data-evo-done={copied ? "" : undefined} onClick={() => copy(codes.join("\n"))}>
            <Icon name={copied ? "check" : "copy"} size={14} />
            {copied ? text.codesCopied : text.codesCopy}
          </button>
          <button type="button" className={part("revokeButton")} onClick={download}>
            <Icon name="download" size={14} />
            {text.codesDownload}
          </button>
        </div>
      </div>
    </div>
  );
}
