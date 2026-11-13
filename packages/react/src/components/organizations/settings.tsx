// SPDX-License-Identifier: MIT
// OrganizationProfile's Settings tab: the name, slug and image form for a role holding org:profile:manage, and below it
// the danger zone (passed in as children) for a role holding org:profile:delete. Save sends only what changed; a slug
// already taken is said under the slug.

import { type FormEvent, type ReactNode, useContext, useId, useState } from "react";

import { formatMessage } from "../../localization/index.js";
import { updateOrganization } from "../../organizations/api.js";
import { Icon } from "../icons.js";
import { type ProfileScope, ProfileScopeContext } from "./scope.js";
import { Field, NAME_MAX, OrgMark, SLUG_MAX, isImageUrl, isName, isSlug } from "./shared.js";

export function SettingsTab({ children }: { readonly children?: ReactNode }): ReactNode {
  const scope = useContext(ProfileScopeContext) as ProfileScope;
  const { organizationId, detail, can, call, basePath, text, part, notify, refusal, changed } = scope;
  const { organization } = detail;
  const nameId = useId();
  const slugId = useId();
  const imageId = useId();
  const [name, setName] = useState(organization.name);
  const [slug, setSlug] = useState(organization.slug);
  const [image, setImage] = useState(organization.imageUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [taken, setTaken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const changes: { name?: string; slug?: string; imageUrl?: string | null } = {};
  if (name.trim() !== organization.name) changes.name = name.trim();
  if (slug !== organization.slug) changes.slug = slug;
  const imageValue = image.trim() === "" ? null : image.trim();
  if (imageValue !== organization.imageUrl) changes.imageUrl = imageValue;
  const slugBroken = !isSlug(slug);
  const slugTaken = taken !== null && taken === slug;
  const imageBroken = imageValue !== null && !isImageUrl(imageValue);
  const ready = Object.keys(changes).length > 0 && isName(name) && !slugBroken && !slugTaken && !imageBroken && !busy;

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    const result = await updateOrganization(call, basePath, organizationId, changes);
    setBusy(false);
    if (result.ok) {
      changed(result.value);
      notify(text.orgSaved);
    } else if (result.error === "slug_taken") setTaken(slug);
    else setProblem(refusal(result.error, text.orgSaveFailed));
  };

  return (
    <div data-evo-settings="">
      {can.edit ? (
        <form data-evo-form="" noValidate onSubmit={(event) => void save(event)}>
          {problem !== null ? (
            <p role="alert" className={part("message")}>
              {problem}
            </p>
          ) : null}
          <Field part={part} id={nameId} label={text.orgNameField} error={isName(name) ? null : text.orgNameRule}>
            <input id={nameId} className={part("input")} value={name} maxLength={NAME_MAX * 2} disabled={busy} aria-invalid={isName(name) ? undefined : true} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field
            part={part}
            id={slugId}
            label={text.orgSlugField}
            help={text.orgSlugChangeHelp}
            count={formatMessage(text.orgSlugCount, { count: String(slug.length), max: String(SLUG_MAX) })}
            error={slugBroken ? text.orgSlugRule : slugTaken ? formatMessage(text.orgSlugTaken, { slug }) : null}
          >
            <input
              id={slugId}
              className={part("input")}
              data-evo-mono=""
              value={slug}
              spellCheck={false}
              autoCapitalize="off"
              disabled={busy}
              aria-describedby={`${slugId}-help`}
              aria-invalid={slugBroken || slugTaken ? true : undefined}
              onChange={(event) => setSlug(event.target.value)}
            />
          </Field>
          <Field part={part} id={imageId} label={text.orgImageField} optional={text.orgOptional} error={imageBroken ? text.orgImageRule : null}>
            <div data-evo-image-row="">
              <OrgMark name={name.trim() === "" ? organization.name : name.trim()} imageUrl={imageValue !== null && isImageUrl(imageValue) ? imageValue : null} size={36} />
              <input id={imageId} className={part("input")} type="url" value={image} placeholder={text.orgImagePlaceholder} spellCheck={false} disabled={busy} aria-invalid={imageBroken ? true : undefined} onChange={(event) => setImage(event.target.value)} />
            </div>
          </Field>
          <div data-evo-actions="">
            <span>{text.orgSaveNote}</span>
            <button type="submit" className={part("button")} data-evo-kind="primary" aria-disabled={ready ? undefined : true} aria-busy={busy ? true : undefined}>
              {busy ? <Icon name="spinner" size={14} /> : null}
              {busy ? text.orgSaving : text.orgSave}
            </button>
          </div>
        </form>
      ) : null}
      {children}
    </div>
  );
}
