// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 REQ-0032 ARC-0015 IMP-0016 IMP-0018 TST-0015
import { Component, useContext, useEffect, useMemo, type CSSProperties, type ReactNode } from 'react'
import { hostsFor, numberSetting, placement, rendererContracts, resolveProps, setting, text, type AppImage } from './image'
import { boundSetting, SettingAnnouncer, SettingEditContext } from './setting-field'
import { capsuleTitle } from './rename'
import { renderers } from './renderers'
import { capsuleOpacity, designSheet, framelessStyle, opacitySheet } from './theme'
import { withStoredValues, type StoredValueError } from './store'
import { displayForm } from './forms'
import type { Screen } from './dialog'
import { word } from './words'

export const noSettingsReason = (image: AppImage, locale: string) => word(image, locale, 'cas.setting.none')

// Fields on an inactive page are reachable too. Follow resolved placement to this app, excluding hidden ancestors,
// detached fields and cycles. A disappeared target falls back to home, just as the app's scene does.
export function fieldsFor(image: AppImage, locale: string, root: string, owner: string): string[] {
  const loaded = (id: string) => Object.hasOwn(image.capsules, id) ? image.capsules[id] : undefined
  const belongs = (id: string): boolean => {
    const seen = new Set<string>()
    while (!seen.has(id)) {
      seen.add(id)
      const capsule = loaded(id)
      if (!capsule || setting(capsule, 'placement.shown') === false) return false
      if (id === root) return true
      let where
      try { where = placement(capsule) } catch { /* Broken placement falls back to the compiled home. */ }
      const exists = (at: string, host: string) => { const parent = loaded(at); return !!parent && hostsFor(parent).includes(host) }
      if (!where || !exists(where.parent, where.host)) {
        const home = capsule.home
        if (!home || !exists(home.capsule, home.host)) return false
        where = { parent: home.capsule, host: home.host }
      }
      id = where.parent
    }
    return false
  }
  return Object.entries(image.capsules).filter(([id, capsule]) => {
    if (capsule.renderer !== 'setting_field' || !belongs(id)) return false
    try { return boundSetting(image, capsule, locale, []).capsule === owner }
    catch { return false } // An invalid binding is never offered as another capsule's setting.
  }).map(([id]) => id).sort((a, b) => numberSetting(image.capsules[a], 'placement.order', 0)
    - numberSetting(image.capsules[b], 'placement.order', 0) || a.localeCompare(b, 'en'))
}

// Keep the renderer and editing context used on the page. This second view has its own DOM/control ids, but the
// compiled capsule identity, drafts, pending writes and refusals belong to the same field in both places.
function DialogField({ image, locale, id, errors }: { image: AppImage; locale: string; id: string; errors: StoredValueError[] }) {
  const capsule = image.capsules[id], title = capsuleTitle(image, locale, id), opacity = capsuleOpacity(capsule)
  const form = displayForm(capsule)
  const Renderer = renderers.setting_field
  const design = designSheet(id, setting(capsule, 'design.parts'), image.theme, { part: 'field', opacity })
  const padding = numberSetting(capsule, 'layout.padding', -1)
  return <section data-capsule-id={id} data-renderer="setting_field" data-form={form} data-part="field" data-part-of={id}
    data-frameless={setting(capsule, 'appearance.frameless') === true ? 'true' : undefined} aria-label={title}
    style={{ ...framelessStyle(capsule), ...(padding >= 0 ? { padding } : {}), '--capsule-opacity': opacity } as CSSProperties}>
    <style>{[opacitySheet(id, opacity), design].filter(Boolean).join('\n')}</style>
    <Renderer title={title} form={form} inputs={resolveProps('setting_field', rendererContracts.setting_field,
      capsule.declaration.content?.props ?? {})} hosts={{}} ports={capsule.ports} binding={capsule.family?.binding}
      readSetting={key => setting(capsule, key)} word={key => text(image, locale, key)}
      part={name => ({ 'data-part': name, 'data-part-of': id })} setting={boundSetting(image, capsule, locale, errors)} />
  </section>
}

// As on the page, one bad field must not take away the other fields or the dialog's Close control.
class FieldBoundary extends Component<{ reset: unknown; children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidUpdate(previous: Readonly<{ reset: unknown }>) {
    if (previous.reset !== this.props.reset && this.state.error) this.setState({ error: undefined })
  }
  render() { return this.state.error ? <p role="alert" className="capsule-error">{this.state.error.message}</p> : this.props.children }
}

// The Settings screen (BRN-0124, issue 752): the cas.settings_dialog capsule draws the subject's title and a group
// whose members port binds to its fields port; this lists the setting fields bound to the subject there, each drawn by
// its own renderer with the page's editing context, so drafts, pending writes and refusals are the same field's in both
// places. It closes once the subject has no fields left. While the dialog is open the page's announcer (App.tsx) is
// inert, so a copy inside it speaks the fields' refusals; it mounts empty and unmounts with the dialog.
export function useSettingsScreen(image: AppImage, locale: string, root: string, capsule: string, close: () => void): Screen {
  const { store } = useContext(SettingEditContext)
  const errors = useMemo(() => store?.values ? withStoredValues(image, store.values, store.address.profile).errors : [], [image, store])
  const fields = useMemo(() => fieldsFor(image, locale, root, capsule), [image, locale, root, capsule])
  useEffect(() => { if (!fields.length) close() }, [fields.length, close])
  return useMemo((): Screen => ({
    facts: port => port === 'fields' ? fields : undefined,
    members: { fields: <>
      {fields.map(field => <FieldBoundary key={field} reset={image.capsules[field]}>
        <DialogField image={image} locale={locale} id={field} errors={errors} />
      </FieldBoundary>)}
      <SettingAnnouncer />
    </> },
  }), [image, locale, fields, errors])
}
