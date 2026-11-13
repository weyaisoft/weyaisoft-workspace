// SPDX-License-Identifier: MIT
// CreateOrganization (ARC-0090, REQ-0153): a dialog with a name, a slug and an optional image address. The slug follows
// the name until it is edited; a slug or an image address that breaks the rule is said at once, and a slug already
// taken is said after Create, since no route checks one beforehand. On success the new organisation becomes the active
// one, onCreated is told, and the dialog closes. Rendered only while it should be open.

import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";

import { ROOT_CLASS, usePartClass, useVariablesRef } from "../../appearance/index.js";
import { useOrganizationList } from "../../hooks/useOrganization.js";
import { formatMessage, useLocalization } from "../../localization/index.js";
import { useAuthContext } from "../../provider/index.js";
import { Dialog } from "../dialog.js";
import { Icon } from "../icons.js";
import { BlankMark, Field, NAME_MAX, OrgMark, SLUG_MAX, isImageUrl, isName, isSlug, refusalText, roleLabel, slugFrom } from "./shared.js";

/** The organisation CreateOrganization made, with the creator's role key and its label. */
export interface CreatedOrganizationSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: string;
  readonly roleLabel: string;
}

export interface CreateOrganizationProps {
  /** Called when the dialog closes, by Cancel, Escape or the close button, or after a creation. */
  readonly onClose: () => void;
  /** Called once the organisation exists and is active, before onClose. */
  readonly onCreated?: (organization: CreatedOrganizationSummary) => void;
}

export function CreateOrganization({ onClose, onCreated }: CreateOrganizationProps): ReactNode {
  const { publicConfig, isSignedIn } = useAuthContext();
  const list = useOrganizationList();
  const part = usePartClass();
  const text = useLocalization();
  const variablesRef = useVariablesRef();
  const formId = useId();
  const nameId = useId();
  const slugId = useId();
  const imageId = useId();
  const [returnFocus] = useState(() => ({ current: typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null) }));
  const nameRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [taken, setTaken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!publicConfig.organizations.enabled || !isSignedIn) return null;

  const slugBroken = slug !== "" && !isSlug(slug);
  const slugTaken = taken !== null && taken === slug;
  const imageBroken = image.trim() !== "" && !isImageUrl(image.trim());
  const ready = isName(name) && isSlug(slug) && !slugTaken && !imageBroken && !busy;

  const close = (): void => {
    if (!busyRef.current) onClose();
  };

  const submit = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault();
    if (!ready || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    const imageUrl = image.trim() === "" ? null : image.trim();
    const created = await list.create({ name: name.trim(), slug, imageUrl });
    if (!created.ok) {
      busyRef.current = false;
      setBusy(false);
      if (created.error === "slug_taken") setTaken(slug);
      else setProblem(refusalText(text, created.error, text.orgCreateFailed));
      return;
    }
    const { organization, role } = created.value;
    await list.setActive(organization.id);
    busyRef.current = false;
    onCreated?.({ id: organization.id, name: organization.name, slug: organization.slug, role, roleLabel: roleLabel(publicConfig, role) });
    onClose();
  };

  const footer = (
    <>
      <button type="button" className={part("button")} data-evo-kind="secondary" aria-disabled={busy ? true : undefined} onClick={close}>
        {text.cancel}
      </button>
      <button type="submit" form={formId} className={part("button")} data-evo-kind="primary" aria-disabled={ready ? undefined : true} aria-busy={busy ? true : undefined}>
        {busy ? <Icon name="spinner" size={14} /> : null}
        {busy ? text.orgCreating : text.orgCreateSubmit}
      </button>
    </>
  );

  return (
    <div ref={variablesRef} className={ROOT_CLASS} data-evo-dialog-host="">
      <Dialog title={text.orgCreateTitle} onClose={close} returnFocus={returnFocus} initialFocus={nameRef} narrow footer={footer}>
        <form id={formId} data-evo-form="" noValidate onSubmit={(event) => void submit(event)}>
          <p data-evo-lede="">{text.orgCreateLede}</p>
          {problem !== null ? (
            <p role="alert" className={part("message")}>
              {problem}
            </p>
          ) : null}
          <Field part={part} id={nameId} label={text.orgNameField} error={name !== "" && !isName(name) ? text.orgNameRule : null}>
            <input
              ref={nameRef}
              id={nameId}
              className={part("input")}
              value={name}
              maxLength={NAME_MAX * 2}
              autoComplete="organization"
              disabled={busy}
              aria-invalid={name !== "" && !isName(name) ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                if (!slugEdited) setSlug(slugFrom(event.target.value));
              }}
            />
          </Field>
          <Field
            part={part}
            id={slugId}
            label={text.orgSlugField}
            help={text.orgSlugHelp}
            count={formatMessage(text.orgSlugCount, { count: String(slug.length), max: String(SLUG_MAX) })}
            error={slugBroken ? text.orgSlugRule : slugTaken ? formatMessage(text.orgSlugTaken, { slug }) : null}
          >
            <input
              id={slugId}
              className={part("input")}
              data-evo-mono=""
              value={slug}
              maxLength={SLUG_MAX + 20}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              disabled={busy}
              aria-describedby={`${slugId}-help`}
              aria-invalid={slugBroken || slugTaken ? true : undefined}
              onChange={(event) => {
                setSlug(event.target.value);
                setSlugEdited(true);
              }}
            />
          </Field>
          <Field part={part} id={imageId} label={text.orgImageField} optional={text.orgOptional} help={text.orgImageHelp} error={imageBroken ? text.orgImageRule : null}>
            <div data-evo-image-row="">
              {name.trim() !== "" || isImageUrl(image.trim()) ? (
                <OrgMark name={name.trim() === "" ? "?" : name.trim()} imageUrl={isImageUrl(image.trim()) ? image.trim() : null} size={36} />
              ) : (
                <BlankMark icon="image" size={36} />
              )}
              <input
                id={imageId}
                className={part("input")}
                type="url"
                value={image}
                placeholder={text.orgImagePlaceholder}
                spellCheck={false}
                disabled={busy}
                aria-describedby={`${imageId}-help`}
                aria-invalid={imageBroken ? true : undefined}
                onChange={(event) => setImage(event.target.value)}
              />
            </div>
          </Field>
        </form>
      </Dialog>
    </div>
  );
}
