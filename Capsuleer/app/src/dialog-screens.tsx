// trace: BRN-0124 REQ-0029 REQ-0031 REQ-0035 IMP-0015 IMP-0016
// The open dialog capsule with its screen (BRN-0124, issue 752). About and Help need none: they show the subject's
// text. Rename, Hide, Save layout, Settings, Roll back and the file save each have one (src/dialog.tsx, Screen): what the person typed, why it
// can't be done, and what each control does. One component per target, so each screen's hooks keep their order.
import { useCallback, useMemo, useState, type ComponentProps } from 'react'
import { CapsuleDialog, type Screen } from './dialog'
import { dialogTarget } from './image'
import { useRenameScreen } from './rename'
import { drawnHost, useHideScreen } from './hide-confirm'
import { useSaveLayoutScreen } from './layouts'
import { useSettingsScreen } from './settings-dialog'
import { useRollbackScreen } from './rollback'

type Props = Omit<ComponentProps<typeof CapsuleDialog>, 'screen' | 'close'> & {
  close: (to?: string) => void; root: string; elements: ReadonlyMap<string, HTMLElement>
  // Gives focus to a capsule once another is no longer drawn (src/menu.tsx useMenu).
  follow: (capsule: string, after?: string) => void
  // What closes a dialog the app shows by itself (useDialog's forced): the missing app's question, the redraw banner.
  dismiss?: () => void
  // The address named an app the store doesn't hold; the redraw's revision; the file save's screen (src/file-effects.tsx);
  // the outside call's (src/web-effects.tsx, REQ-0013).
  asked?: string; revision?: number; save?: Screen; call?: Screen
}

const Rename = ({ root: _, elements: __, follow: ___, dismiss: _d, asked: _a, revision: _r, save: _s, call: _c, ...props }: Props) =>
  <CapsuleDialog {...props} screen={useRenameScreen(props.image, props.locale, props.open.subject, props.close)} />

function Hide({ root: _, elements, follow, dismiss: _d, asked: _a, revision: _r, save: _s, call: _c, ...props }: Props) {
  // Where focus goes once it is hidden: the drawn capsule it sits in, found while it is still drawn, once the hidden
  // capsule is gone from the store's next image.
  const [host] = useState(() => drawnHost(elements, props.open.subject))
  const { close, open: { subject } } = props
  const closed = useCallback((to?: string) => { if (to) follow(to, subject); close() }, [follow, subject, close])
  return <CapsuleDialog {...props} close={closed} screen={useHideScreen(props.image, props.locale, subject, closed, host)} />
}

const SaveLayout = ({ root: _, elements: __, follow: ___, dismiss: _d, asked: _a, revision: _r, save: _s, call: _c, ...props }: Props) =>
  <CapsuleDialog {...props} screen={useSaveLayoutScreen(props.image, props.locale, props.close)} />

const Settings = ({ root, elements: __, follow: ___, dismiss: _d, asked: _a, revision: _r, save: _s, call: _c, ...props }: Props) =>
  <CapsuleDialog {...props} screen={useSettingsScreen(props.image, props.locale, root, props.open.subject, props.close)} />

// The address names an app this store doesn't hold (issue 648): over the app holding the launcher, what it asked for and
// All apps, which (as the close button and Escape do) shows that app and puts its address in place of the one asked.
function Missing({ root: _, elements: __, follow: ___, dismiss, asked, revision: ____, save: _s, call: _c, ...props }: Props) {
  const done = useCallback(() => dismiss?.(), [dismiss])
  const screen = useMemo((): Screen => ({ facts: port => port === 'asked' ? asked : port === 'all' ? true : undefined,
    controls: { all: { press: done } }, focus: 'all' }), [asked, done])
  return <CapsuleDialog {...props} close={done} screen={screen} />
}

// History's redraw (goal 24d): the banner names the revision shown, with Back to now; Escape does the same.
function Redraw({ root: _, elements: __, follow: ___, dismiss, asked: ____, revision, save: _s, call: _c, ...props }: Props) {
  const done = useCallback(() => dismiss?.(), [dismiss])
  const screen = useMemo((): Screen => ({ facts: port => port === 'revision' ? String(revision ?? '') : port === 'back' ? true : undefined,
    controls: { back: { press: done } }, focus: 'back', describe: ['revision'] }), [revision, done])
  return <CapsuleDialog {...props} close={done} screen={screen} />
}

// Roll back (goal 24): the revision the asker gave; Cancel, Escape or a save close it.
const Rollback = ({ root: _, elements: __, follow: ___, dismiss: _d, asked: _a, revision: _r, save: _s, call: _c, ...props }: Props) =>
  <CapsuleDialog {...props} screen={useRollbackScreen(props.image, props.locale, Number(props.open.facts?.revision), props.close)} />

// A file save waiting for approval (goal 28e): its screen comes from the files handler; Deny, Escape or the close button
// deny it, and an approved one left without a file ends failed.
function FileSave({ root: _, elements: __, follow: ___, dismiss, asked: _a, revision: _r, save, call: _c, ...props }: Props) {
  const done = useCallback(() => dismiss?.(), [dismiss])
  return <CapsuleDialog {...props} close={done} screen={save} />
}

// An outside call waiting for approval (REQ-0013): its screen comes from the call handler; Deny, Escape or the close button
// refuse it.
function WebCall({ root: _, elements: __, follow: ___, dismiss, asked: _a, revision: _r, save: _s, call, ...props }: Props) {
  const done = useCallback(() => dismiss?.(), [dismiss])
  return <CapsuleDialog {...props} close={done} screen={call} />
}

const SCREENS = { web_call: WebCall, file_save: FileSave, rollback: Rollback, rename: Rename, hide: Hide, save_layout: SaveLayout, settings: Settings, missing: Missing, redraw: Redraw }

export function OpenDialog(props: Props) {
  const target = dialogTarget(props.image.capsules[props.open.id])
  const Screen = target && target in SCREENS ? SCREENS[target as keyof typeof SCREENS] : undefined
  if (Screen) return <Screen {...props} />
  const { root: _, elements: __, follow: ___, dismiss: _d, asked: _a, revision: _r, save: _s, call: _c, ...rest } = props
  return <CapsuleDialog {...rest} />
}
