// trace: BRN-0124 REQ-0023 REQ-0034 REQ-0036 REQ-0047 REQ-0048 REQ-0050 ARC-0012 ARC-0022 IMP-0012 IMP-0020 IMP-0026
// BRN-0124: About and Help are capsules. A capsule whose placement.target is about or help (src/image.ts) is a dialog:
// the frame draws it by its own renderer in a modal <dialog> over everything while it is open, and nowhere else. about
// opens from the app's brand (a bar whose document sets about: true, src/renderers.tsx), about the app drawn; help
// opens from the keymap's help action (keys.ts raises capsule-dispatch on its target: the binding's own capsule, or the
// focused one for a global binding), about that capsule. The capsule the dialog is about is its subject.
// The dialog's own input ports are supplied by the frame from its subject (a context the caller gives, as the capsule
// schema's context binding says), and the capsules inside it read them through context bindings to those ports. Every
// word it shows comes from those capsules' text keys, or from the subject's own text; no word is written here.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import core from '../../capsuleer-schemas/catalogue/core.json'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import { bindingOf } from './content'
import { dialogTarget, numberSetting, settingEntry, text, type AppImage, type DialogTarget } from './image'
import { capsuleTitle } from './rename'
import { FrameContext, type Frame } from './frame'
import type { Raised } from './keys'
import type { Act } from './interact'
import { fill, type Fills } from './words'
import type { DialogAsk } from './dialog-ask'
import './dialog.css'

// The capsule an open dialog draws, the capsule it is about, and the capsule whose element takes focus back when it
// closes (the brand's bar, or the subject).
// facts are what the asker gives the screen (Roll back's revision); opener is the control it was opened from, which takes
// focus back when it closes.
export interface OpenDialog { id: string; subject: string; back: string; facts?: Record<string, unknown>; opener?: HTMLElement }

// The first capsule, by id, that is a dialog with the target, so the same image always opens the same one. A file save's
// approval is only the platform's own cas.file_save: a capsule an app makes with that target never stands in for it.
const PLATFORM_ONLY: Partial<Record<DialogTarget, string>> = { file_save: 'cas.file_save' }
export function dialogFor(image: AppImage, target: DialogTarget): string | undefined {
  const only = PLATFORM_ONLY[target]
  if (only !== undefined) return Object.hasOwn(image.capsules, only) && dialogTarget(image.capsules[only]) === target ? only : undefined
  return Object.keys(image.capsules).sort().find(id => dialogTarget(image.capsules[id]) === target)
}

// The capsule whose input ports a context binding names: the capsule's home, past any groups (capc's container).
function container(image: AppImage, id: string): string | undefined {
  const seen = new Set<string>()
  let at = image.capsules[id]?.home?.capsule
  while (at !== undefined && Object.hasOwn(image.capsules, at) && image.capsules[at].declaration.type.id === 'group' && !seen.has(at)) {
    seen.add(at)
    at = image.capsules[at].home?.capsule
  }
  return at
}

const actions = new Map<string, { arguments: { values: string }[] }>(core.actions.map(a => [a.id, a]))
// What the frame knows about a dialog's subject, by the name of the dialog port that takes it. A name the subject has
// no value for (its title missing from the text table, no description) gives undefined, and each has_ or _missing
// flag says which, so a capsule's shown port can show the right words. actions lists each action in the subject's
// capabilities by its catalogue words action.<id>.label and action.<id>.help, and, where the action's argument takes
// one of the subject's settings at policy on, how many those are, as a number (blank for an action that takes none); a
// word the table lacks throws, so the capsule drawing it shows the missing text as its error.
export function subjectFacts(image: AppImage, locale: string, subject: string): (name: string) => unknown {
  const capsule = image.capsules[subject]
  const fields = capsule?.text as { help_key?: unknown; intent?: unknown; description?: unknown } | undefined
  const own = (key: unknown) => {
    const entry = typeof key === 'string' && Object.hasOwn(image.text[locale] ?? {}, key) ? image.text[locale][key] : undefined
    return typeof entry?.text === 'string' ? entry.text : undefined
  }
  const title = (() => { try { return capsule ? capsuleTitle(image, locale, subject) : undefined } catch { return undefined } })()
  const description = typeof fields?.description === 'string' && fields.description ? fields.description : undefined
  const helped = fields?.help_key !== undefined, help = helped ? own(fields.help_key) : undefined
  const intent = !helped && typeof fields?.intent === 'string' && fields.intent ? fields.intent : undefined
  const ids = (capsule as { capabilities?: unknown } | undefined)?.capabilities
  const listed = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
  const on = () => [...new Set([...catalogue.settings.map(s => s.id), ...Object.keys(image.settings ?? {})])]
    .filter(id => settingEntry(image, capsule, id)?.policy === 'on').length
  const facts: Record<string, () => unknown> = {
    title: () => title, has_title: () => title !== undefined, title_missing: () => title === undefined,
    description: () => description, has_description: () => description !== undefined,
    help: () => help, has_help: () => help !== undefined, help_missing: () => helped && help === undefined,
    intent: () => intent, has_intent: () => intent !== undefined, has_nothing: () => !helped && intent === undefined,
    has_actions: () => listed.length > 0,
    actions: () => {
      const settings = String(on())
      return listed.map(action => ({ label: text(image, locale, `action.${action}.label`), help: text(image, locale, `action.${action}.help`),
        settings: actions.get(action)?.arguments.some(a => a.values === 'settings_on') ? settings : '' }))
    },
    core: () => image.built_against.core, setting_catalogue: () => image.built_against.setting_catalogue,
    schema_index: () => image.built_against.schema_index.slice(0, 12), capsules: () => Object.keys(image.capsules).length,
  }
  return name => Object.hasOwn(facts, name) ? facts[name]() : undefined
}

// The input a capsule inside the dialog reads: the dialog's own declared input ports, and context bindings to them,
// from its subject; any other port as the frame reads it.
export function dialogInput(image: AppImage, dialog: string, facts: (name: string) => unknown,
  base?: (capsule: string, port: string) => unknown) {
  const own = (port: string) => image.capsules[dialog].ports.some(p => p.direction === 'in' && p.name === port) ? facts(port) : undefined
  return (capsule: string, port: string): unknown => {
    if (capsule === dialog) return own(port)
    const binding = bindingOf(image.capsules[capsule], port)
    if (binding?.source.kind === 'context' && container(image, capsule) === dialog) return own(binding.source.ref)
    return base?.(capsule, port)
  }
}

// The open dialog, if any. The brand raises capsule-about on the app root; the help action raises capsule-dispatch; a
// capsule's menu raises capsule-dialog with the target and subject. A world with no dialog for the target opens nothing.
// Closing gives focus back to where it was opened from, or to the capsule the screen names (a hidden capsule's host); a
// live update whose image no longer has the dialog or its subject closes it quietly.
// forced is a dialog the app shows whatever else is open, while it lasts: a file save waiting for approval, History's
// redraw banner, or the question an address naming a missing app asks (src/dialog-screens.tsx); its screen closes it.
export function useDialog(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>, forced?: DialogAsk) {
  const [open, setOpen] = useState<OpenDialog>()
  useEffect(() => {
    const element = elements.get(root)
    if (!element) return
    const about = (event: Event) => {
      const id = dialogFor(image, 'about')
      const bar = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-capsule-id]')?.dataset.capsuleId : undefined
      if (id && bar) setOpen({ id, subject: root, back: bar })
    }
    const help = (event: Event) => {
      const raised = (event as CustomEvent<Raised>).detail
      if (raised?.target?.kind !== 'action' || raised.target.action !== 'help') return
      const subject = typeof raised.target.capsule === 'string' ? raised.target.capsule : raised.capsule
      const id = dialogFor(image, 'help')
      if (id && Object.hasOwn(image.capsules, subject)) setOpen({ id, subject, back: subject })
    }
    const asked = (event: Event) => {
      const { target, subject, facts, opener } = (event as CustomEvent<DialogAsk>).detail ?? {}
      const id = target && dialogFor(image, target)
      if (id && subject && Object.hasOwn(image.capsules, subject)) setOpen({ id, subject, back: subject, facts, opener })
    }
    element.addEventListener('capsule-about', about)
    element.addEventListener('capsule-dispatch', help)
    element.addEventListener('capsule-dialog', asked)
    return () => {
      element.removeEventListener('capsule-about', about); element.removeEventListener('capsule-dispatch', help)
      element.removeEventListener('capsule-dialog', asked)
    }
  }, [image, root, elements])
  // Focus goes back once the dialog is gone: while a modal dialog is open everything outside it is inert and takes none.
  const returning = useRef<HTMLElement>()
  const close = useCallback((to?: string) => {
    if (open) {
      const back = elements.get(to ?? open.back)
      returning.current = to === undefined && open.opener?.isConnected ? open.opener
        : back?.querySelector<HTMLElement>('[data-about-brand]') ?? back
    }
    setOpen(undefined)
  }, [open, elements])
  useLayoutEffect(() => {
    if (open || !returning.current) return
    const element = returning.current
    returning.current = undefined
    giveFocusBack(element)
  }, [open])
  const gone = open !== undefined && (!dialogTarget(image.capsules[open.id]) || !Object.hasOwn(image.capsules, open.subject))
  useEffect(() => { if (gone) setOpen(undefined) }, [gone])
  const shown = forced && Object.hasOwn(image.capsules, forced.subject) ? dialogFor(image, forced.target) : undefined
  // Where focus was when a forced dialog came up; once it goes, focus left on nothing (the dialog's control removed with
  // it) goes back there, else to the subject. A screen that gave focus somewhere itself (the redraw's control) keeps it.
  const before = useRef<Element | null>()
  if (forced && shown && before.current === undefined) before.current = document.activeElement
  const forcedOn = !!(forced && shown)
  useEffect(() => {
    if (forcedOn || before.current === undefined) return
    const was = before.current
    before.current = undefined
    if (document.activeElement && document.activeElement !== document.body) return
    const to = was instanceof HTMLElement && was.isConnected && was !== document.body ? was : elements.get(forced?.subject ?? root)
    if (to) giveFocusBack(to)
  }, [forcedOn])
  if (forced && shown) return { open: { id: shown, subject: forced.subject, back: forced.subject }, close }
  return { open: gone ? undefined : open, close }
}

// A dialog handing focus back. The browser has already put focus where it was before the dialog (an open bar), and this
// moves it on to the control that opened the dialog. data-focus-returning is on the document for that move, so the frame
// does not read it as focus leaving the bar and shut a bar the dialog held open (src/frame.tsx, covered).
function giveFocusBack(element: HTMLElement) {
  const root = element.ownerDocument.documentElement
  root.setAttribute('data-focus-returning', '')
  try { element.focus() } finally { root.removeAttribute('data-focus-returning') }
}

export { askDialog, type DialogAsk } from './dialog-ask'
// Whether the image has a dialog capsule for the target, so a menu item that opens it can say it is unavailable.
export const hasDialog = (image: AppImage, target: DialogTarget) => dialogFor(image, target) !== undefined

// What a control bound to one of the dialog's ports does: a button's press, a switch's set, a field's draft and Enter;
// and whether it can be used now.
export interface Control {
  press?(): void; set?(value: unknown): string | undefined; draft?(value: string): void; enter?(value: unknown): void; disabled?: boolean
  invalid?: boolean
}
// A dialog's screen: values for the dialog's own ports (before the subject's), its controls by port, what a member list
// bound to a port draws, the port whose control takes focus when it opens, the ports whose capsules describe the dialog
// (a screen reader says them with its name), the port whose action Enter takes from
// anywhere but a button or field, what the dialog says aloud (a refusal), and whether it may close now.
export interface Screen {
  facts?: (port: string) => unknown
  controls?: Record<string, Control>
  members?: Record<string, ReactNode>
  focus?: string
  describe?: readonly string[]
  enter?: string
  alert?: string
  busy?: boolean
}

// The base table's word when the locale's table lacks it or leaves it blank; undefined when neither has it.
function word(image: AppImage, locale: string, key: string): string | undefined {
  for (const language of [locale, 'en-GB']) {
    try { const value = text(image, language, key); if (value.trim()) return value } catch { /* the next table */ }
  }
  return undefined
}

// The dialog a capsule is inside: the nearest dialog capsule up its homes.
export function dialogOf(image: AppImage, id: string): string | undefined {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at !== undefined && Object.hasOwn(image.capsules, at) && !seen.has(at); at = image.capsules[at].home?.capsule) {
    if (dialogTarget(image.capsules[at])) return at
    seen.add(at)
  }
  return undefined
}
// A capsule drawn inside an element, found by its id without building a selector from it.
const drawnIn = (root: HTMLElement, id: string) =>
  [...root.querySelectorAll<HTMLElement>('[data-capsule-id]')].find(element => element.dataset.capsuleId === id)
// The dialog port a capsule's port binds to by context, when its container is the dialog.
function contextPort(image: AppImage, dialog: string, capsule: string, port: string): string | undefined {
  const binding = bindingOf(image.capsules[capsule], port)
  return binding?.source.kind === 'context' && container(image, capsule) === dialog ? binding.source.ref : undefined
}

// A modal dialog in the top layer, so the frame behind it neither moves nor resizes; data-over-frame keeps the frame's
// bars open while it is (src/frame.tsx). It sits beside the app root, outside every capsule, so the keymap leaves its
// keys to the browser: Escape and its close button both close it, and the close button has the focus when it opens
// unless the screen names a control to focus. Tab and Shift+Tab stay inside it.
// The close button is named by keys.close (the keymap's close action), from the locale's table or else the base one; a
// table with neither draws no button rather than make a name up, and Escape still closes it. children is the dialog
// capsule, drawn by its renderer; the frame inside reads its ports from the screen, then the subject.
export function CapsuleDialog({ image, locale, open, frame, style, close, screen, children }: {
  image: AppImage; locale: string; open: OpenDialog; frame: Frame; style?: CSSProperties; close: () => void; screen?: Screen
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  // A banner (History's redraw) is not modal: it sits over the app's bottom edge while everything else the app draws
  // beside it is inert, however many elements the app adds meanwhile, and Escape anywhere closes it. Any other dialog is
  // modal, in the top layer.
  const banner = dialogTarget(image.capsules[open.id]) === 'redraw'
  useEffect(() => { if (!banner && dialog.current && !dialog.current.open) dialog.current.showModal() }, [])
  // In the layout phase, so the app is inert before anything is drawn behind the banner and stops being inert before the
  // control that opened the redraw takes focus back (src/redraw.tsx).
  useLayoutEffect(() => {
    const at = dialog.current
    if (!at || !banner) return
    const host = at.parentElement
    if (!host) return
    const made = new Set<Element>()
    const mark = () => { for (const child of host.children) if (child !== at && !child.hasAttribute('inert')) { child.setAttribute('inert', ''); made.add(child) } }
    mark()
    const watch = new MutationObserver(mark)
    watch.observe(host, { childList: true })
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); now.current() } }
    window.addEventListener('keydown', key)
    return () => { watch.disconnect(); window.removeEventListener('keydown', key); for (const child of made) child.removeAttribute('inert') }
  }, [])
  const facts = useMemo(() => subjectFacts(image, locale, open.subject), [image, locale, open.subject])
  const values = useCallback((port: string) => { const own = screen?.facts?.(port); return own !== undefined ? own : facts(port) }, [screen, facts])
  const inside = useMemo((): Frame => {
    const input = dialogInput(image, open.id, values, frame.input ?? frame.machines?.input)
    return { ...frame, input, inDialog: true,
      act: capsule => {
        const port = dialogOf(image, capsule) === open.id ? contextPort(image, open.id, capsule, 'value') : undefined
        const control = port !== undefined ? screen?.controls?.[port] : undefined
        if (!control) return frame.act?.(capsule)
        const act: Act = { press: () => { if (!control.disabled) control.press?.() }, value: input(capsule, 'value'), bound: true,
          valueType: image.capsules[capsule].ports.find(p => p.name === 'value')?.value_type,
          set: value => control.set?.(value), enter: value => { control.enter?.(value); return undefined },
          draft: control.draft, disabled: control.disabled, invalid: control.invalid }
        return act
      },
      title: (capsule, title) => dialogOf(image, capsule) === open.id && /\{\w+\}/.test(title) ? fill(title, Object.fromEntries(
        image.capsules[capsule].ports.filter(p => p.direction === 'in').map(p => [p.name, input(capsule, p.name) as Fills[string]]))) : title,
      members: capsule => {
        const port = dialogOf(image, capsule) === open.id ? contextPort(image, open.id, capsule, 'members') : undefined
        return port !== undefined ? screen?.members?.[port] : undefined
      },
      // A table whose rows port binds to a dialog port sends a row's key to that port's control (Roll back's check boxes).
      select: capsule => {
        const port = dialogOf(image, capsule) === open.id ? contextPort(image, open.id, capsule, 'rows') : undefined
        const control = port !== undefined ? screen?.controls?.[port] : undefined
        return control?.set ? (_row: number, key: string) => { if (!control.disabled) control.set!(key) } : frame.select?.(capsule)
      } }
  }, [frame, image, open.id, values, screen])
  // The control the screen names takes focus once it is drawn, and again once a refusal is shown (the control was
  // disabled while the save ran).
  const focus = screen?.focus, alert = screen?.alert, busy = screen?.busy
  useEffect(() => {
    if (focus === undefined || !dialog.current || busy) return
    const bound = Object.keys(image.capsules).find(id => dialogOf(image, id) === open.id && contextPort(image, open.id, id, 'value') === focus)
    const element = bound === undefined ? undefined : drawnIn(dialog.current, bound)?.querySelector<HTMLElement>(':is(input, button):not(:disabled)')
    element?.focus()
  }, [alert, busy, focus])
  // The dialog capsule's own title is the dialog's heading, and the drawn capsules bound to the screen's describe ports
  // are its description, as a screen reader says them on opening. Checked after every draw: a line shows and hides.
  const describe = screen?.describe
  useEffect(() => {
    const at = dialog.current
    if (!at) return
    const head = drawnIn(at, open.id)?.querySelector(':scope > .capsule-heading')
    if (head && !head.hasAttribute('hidden')) { head.setAttribute('role', 'heading'); head.setAttribute('aria-level', '2') }
    if (!describe?.length) return
    const ids = Object.keys(image.capsules).filter(id => dialogOf(image, id) === open.id && image.capsules[id].ports
      .some(port => describe.includes(contextPort(image, open.id, id, port.name) ?? '')))
      // A text capsule's body, not its hidden title.
      .map(id => { const drawn = drawnIn(at, id); return drawn?.querySelector<HTMLElement>('.text-body') ?? drawn })
      .filter((element): element is HTMLElement => !!element)
      .map((element, n) => element.id || (element.id = `${open.id}-said-${n}`))
    if (ids.length) at.setAttribute('aria-describedby', ids.join(' ')); else at.removeAttribute('aria-describedby')
  })
  const name = word(image, locale, 'keys.close')
  const label = (() => { try { return inside.title!(open.id, capsuleTitle(image, locale, open.id)) } catch { return undefined } })()
  // Closed at once, not on the dialog's queued close event, so a key pressed straight after can open it again. A screen
  // that is saving can't be left: a refusal must still be shown in it.
  const shut = () => { if (screen?.busy) return; if (!banner) dialog.current?.close(); close() }
  const now = useRef(shut); now.current = shut
  const keys = (event: KeyboardEvent<HTMLDialogElement>) => {
    const target = event.target as HTMLElement
    // Enter takes the screen's action from anywhere but a button, field or link; a switch or checkbox is set with Space.
    if (event.key === 'Enter' && screen?.enter !== undefined &&
      !target.closest('button:not([role="switch"]), input:not([type="checkbox"]), select, textarea, a[href]')) {
      event.preventDefault()
      const control = screen.controls?.[screen.enter]
      if (!control?.disabled) control?.press?.()
      return
    }
    if (event.key !== 'Tab') return
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]')]
      .filter(control => control.getClientRects().length > 0)
    const edge = event.shiftKey ? controls[0] : controls.at(-1)
    if (controls.length && document.activeElement === edge) {
      event.preventDefault()
      ;(event.shiftKey ? controls.at(-1) : controls[0])?.focus()
    }
  }
  // The card is at least as wide as the dialog capsule's layout.min_width (Roll back's table), within the viewport.
  const wide = numberSetting(image.capsules[open.id], 'layout.min_width', 40)
  return <dialog ref={dialog} className="capsule-dialog" style={{ ...style, '--dialog-min': `${wide}px` } as CSSProperties} data-over-frame=""
    data-dialog={open.id} aria-label={label}
    data-banner={banner || undefined} open={banner || undefined}
    aria-busy={screen?.busy || undefined} onCancel={event => { event.preventDefault(); shut() }} onKeyDown={keys}>
    {name !== undefined && !banner && <button type="button" className="capsule-dialog-close" autoFocus aria-label={name} title={name} onClick={shut}
      disabled={screen?.busy}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
    </button>}
    <FrameContext.Provider value={inside}>{children}</FrameContext.Provider>
    {screen?.alert && <p className="capsule-dialog-said" role="alert">{screen.alert}</p>}
  </dialog>
}
