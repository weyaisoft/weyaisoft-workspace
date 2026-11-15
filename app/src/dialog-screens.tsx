// trace: BRN-0124 REQ-0029 REQ-0031 REQ-0035 IMP-0015 IMP-0016
// The open dialog capsule with its screen (BRN-0124, issue 752). About and Help need none: they show the subject's
// text. Rename, Hide, Save layout and Settings each have one (src/dialog.tsx, Screen): what the person typed, why it
// can't be done, and what each control does. One component per target, so each screen's hooks keep their order.
import { useCallback, useState, type ComponentProps } from 'react'
import { CapsuleDialog } from './dialog'
import { dialogTarget } from './image'
import { useRenameScreen } from './rename'
import { drawnHost, useHideScreen } from './hide-confirm'
import { useSaveLayoutScreen } from './layouts'
import { useSettingsScreen } from './settings-dialog'

type Props = Omit<ComponentProps<typeof CapsuleDialog>, 'screen' | 'close'> & {
  close: (to?: string) => void; root: string; elements: ReadonlyMap<string, HTMLElement>
  // Gives focus to a capsule once another is no longer drawn (src/menu.tsx useMenu).
  follow: (capsule: string, after?: string) => void
}

const Rename = ({ root: _, elements: __, follow: ___, ...props }: Props) =>
  <CapsuleDialog {...props} screen={useRenameScreen(props.image, props.locale, props.open.subject, props.close)} />

function Hide({ root: _, elements, follow, ...props }: Props) {
  // Where focus goes once it is hidden: the drawn capsule it sits in, found while it is still drawn, once the hidden
  // capsule is gone from the store's next image.
  const [host] = useState(() => drawnHost(elements, props.open.subject))
  const { close, open: { subject } } = props
  const closed = useCallback((to?: string) => { if (to) follow(to, subject); close() }, [follow, subject, close])
  return <CapsuleDialog {...props} close={closed} screen={useHideScreen(props.image, props.locale, subject, closed, host)} />
}

const SaveLayout = ({ root: _, elements: __, follow: ___, ...props }: Props) =>
  <CapsuleDialog {...props} screen={useSaveLayoutScreen(props.image, props.locale, props.close)} />

const Settings = ({ root, elements: __, follow: ___, ...props }: Props) =>
  <CapsuleDialog {...props} screen={useSettingsScreen(props.image, props.locale, root, props.open.subject, props.close)} />

const SCREENS = { rename: Rename, hide: Hide, save_layout: SaveLayout, settings: Settings }

export function OpenDialog(props: Props) {
  const target = dialogTarget(props.image.capsules[props.open.id])
  const Screen = target && target in SCREENS ? SCREENS[target as keyof typeof SCREENS] : undefined
  if (Screen) return <Screen {...props} />
  const { root: _, elements: __, follow: ___, ...rest } = props
  return <CapsuleDialog {...rest} />
}
