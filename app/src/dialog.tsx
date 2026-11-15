// trace: BRN-0124 REQ-0023 REQ-0034 REQ-0036 REQ-0047 REQ-0048 REQ-0050 ARC-0012 ARC-0022 IMP-0012 IMP-0020 IMP-0026
// BRN-0124: About and Help are capsules. A capsule whose placement.target is about or help (src/image.ts) is a dialog:
// the frame draws it by its own renderer in a modal <dialog> over everything while it is open, and nowhere else. about
// opens from the app's brand (a bar whose document sets about: true, src/renderers.tsx), about the app drawn; help
// opens from the keymap's help action (keys.ts raises capsule-dispatch on its target: the binding's own capsule, or the
// focused one for a global binding), about that capsule. The capsule the dialog is about is its subject.
// The dialog's own input ports are supplied by the frame from its subject (a context the caller gives, as the capsule
// schema's context binding says), and the capsules inside it read them through context bindings to those ports. Every
// word it shows comes from those capsules' text keys, or from the subject's own text; no word is written here.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import core from '../../capsuleer-schemas/catalogue/core.json'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import { bindingOf } from './content'
import { dialogTarget, settingEntry, text, type AppImage, type DialogTarget } from './image'
import { capsuleTitle } from './rename'
import { FrameContext, type Frame } from './frame'
import type { Raised } from './keys'
import './dialog.css'

// The capsule an open dialog draws, the capsule it is about, and the capsule whose element takes focus back when it
// closes (the brand's bar, or the subject).
export interface OpenDialog { id: string; subject: string; back: string }

// The first capsule, by id, that is a dialog with the target, so the same image always opens the same one.
export function dialogFor(image: AppImage, target: DialogTarget): string | undefined {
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

// The open dialog, if any. The brand raises capsule-about on the app root; the help action raises capsule-dispatch. A
// world with no dialog for the target opens nothing. Closing gives focus back to where it was opened from; a live
// update whose image no longer has the dialog or its subject closes it quietly.
export function useDialog(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>) {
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
    element.addEventListener('capsule-about', about)
    element.addEventListener('capsule-dispatch', help)
    return () => { element.removeEventListener('capsule-about', about); element.removeEventListener('capsule-dispatch', help) }
  }, [image, root, elements])
  const close = useCallback(() => {
    if (open) {
      const back = elements.get(open.back)
      ;(back?.querySelector<HTMLElement>('[data-about-brand]') ?? back)?.focus()
    }
    setOpen(undefined)
  }, [open, elements])
  const gone = open !== undefined && (!dialogTarget(image.capsules[open.id]) || !Object.hasOwn(image.capsules, open.subject))
  useEffect(() => { if (gone) setOpen(undefined) }, [gone])
  return { open: gone ? undefined : open, close }
}

// The base table's word when the locale's table lacks it or leaves it blank; undefined when neither has it.
function word(image: AppImage, locale: string, key: string): string | undefined {
  for (const language of [locale, 'en-GB']) {
    try { const value = text(image, language, key); if (value.trim()) return value } catch { /* the next table */ }
  }
  return undefined
}

// A modal dialog in the top layer, so the frame behind it neither moves nor resizes; data-over-frame keeps the frame's
// bars open while it is (src/frame.tsx). It sits beside the app root, outside every capsule, so the keymap leaves its
// keys to the browser: Escape and its close button both close it, and the close button has the focus when it opens.
// The close button is named by keys.close (the keymap's close action), from the locale's table or else the base one; a
// table with neither draws no button rather than make a name up, and Escape still closes it. children is the dialog
// capsule, drawn by its renderer; the frame inside reads its ports from the subject.
export function CapsuleDialog({ image, locale, open, frame, style, close, children }: {
  image: AppImage; locale: string; open: OpenDialog; frame: Frame; style?: CSSProperties; close: () => void; children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal() }, [])
  const facts = useMemo(() => subjectFacts(image, locale, open.subject), [image, locale, open.subject])
  const inside = useMemo(() => ({ ...frame, input: dialogInput(image, open.id, facts, frame.input ?? frame.machines?.input) }),
    [frame, image, open.id, facts])
  const name = word(image, locale, 'keys.close')
  const label = (() => { try { return capsuleTitle(image, locale, open.id) } catch { return undefined } })()
  // Closed at once, not on the dialog's queued close event, so a key pressed straight after can open it again.
  const shut = () => { dialog.current?.close(); close() }
  return <dialog ref={dialog} className="capsule-dialog" style={style} data-over-frame="" data-dialog={open.id} aria-label={label}
    onCancel={event => { event.preventDefault(); shut() }}>
    {name !== undefined && <button type="button" className="capsule-dialog-close" autoFocus aria-label={name} title={name} onClick={shut}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
    </button>}
    <FrameContext.Provider value={inside}>{children}</FrameContext.Provider>
  </dialog>
}
