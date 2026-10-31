// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 REQ-0036 ARC-0012 IMP-0012 IMP-0014
// trace: REQ-0033 IMP-0019
// trace: REQ-0029 IMP-0015
// trace: REQ-0034 IMP-0020
// trace: REQ-0040
import { Component, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { hostsFor, object, opName, placement, readImage, rendererContracts, resolveProps, setting, text, type AppImage, type Contract } from './image'
import { outerPart, renderers, type Renderer } from './renderers'
import { designSheet, themeStyle } from './theme'
import { drawnForm, flowed } from './forms'
import { attachKeys } from './keys'
import { arrange, BarGrip, BarSlot, barSettings, FrameContext, FrameHost, frameProps, useFrame, useFrameState, type Form } from './frame'
import { HelpPanel, useHelp } from './help'
import { FoldContext, foldable, useFolds } from './fold'
import { MenuLayer, useMenu } from './menu'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { floatingLabel } from './capsule-machines'
import './style.css'

type Point = { x: number; y: number }
export interface CapsuleBox {
  id: string
  box: { x: number; y: number; width: number; height: number }
  centre: Point
  corners: { topLeft: Point; topRight: Point; bottomRight: Point; bottomLeft: Point }
}
declare global { interface Window { capsuleBoxes?: () => CapsuleBox[] } }

export function measureCapsules(elements: ReadonlyMap<string, HTMLElement>): CapsuleBox[] {
  return [...elements].filter(([, element]) => element.isConnected).map(([id, element]) => {
    const rect = element.getBoundingClientRect()
    const x = rect.left + window.scrollX, y = rect.top + window.scrollY
    const right = x + rect.width, bottom = y + rect.height
    return { id, box: { x, y, width: rect.width, height: rect.height },
      centre: { x: x + rect.width / 2, y: y + rect.height / 2 },
      corners: { topLeft: { x, y }, topRight: { x: right, y }, bottomRight: { x: right, y: bottom }, bottomLeft: { x, y: bottom } } }
  })
}

// failed tells the capsule's outer element whether the boundary is showing an error, so it can draw in a form the
// alert fits.
class CapsuleBoundary extends Component<{ children: ReactNode; reset: unknown; failed: (failed: boolean) => void }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error : new Error(String(error)) } }
  componentDidCatch() { this.props.failed(true) }
  componentDidUpdate(previous: Readonly<{ children: ReactNode; reset: unknown }>) {
    if (previous.reset !== this.props.reset && this.state.error) { this.setState({ error: undefined }); this.props.failed(false) }
  }
  render() { return this.state.error ? <p role="alert" className="capsule-error">{this.state.error.message}</p> : this.props.children }
}

interface Scene { children: Map<string, Map<string, string[]>>; errors: Map<string, string> }
function scene(image: AppImage): Scene {
  const children: Scene['children'] = new Map(), errors = new Map<string, string>()
  const order = new Map<string, number>()
  for (const [id, capsule] of Object.entries(image.capsules)) {
    if (setting(capsule, 'placement.shown') === false) continue
    let where
    try {
      where = placement(capsule)
      if (where) {
        const parent = image.capsules[where.parent]
        if (!parent || !hostsFor(parent).includes(where.host)) throw Error('Placement names an unknown capsule or host.')
        if (setting(capsule, 'placement.target') === 'home' && capsule.home?.revision !== parent.declaration.revision)
          throw Error('The compiled home revision does not match its capsule.')
      }
    } catch (error) {
      errors.set(id, (error as Error).message)
      // Keep a broken placement's error at its compiled home when that home still exists.
      if (capsule.home && image.capsules[capsule.home.capsule])
        where = { parent: capsule.home.capsule, host: capsule.home.host, order: 0 }
      else where = undefined
    }
    if (!where) continue
    order.set(id, where.order)
    const hosts = children.get(where.parent) ?? new Map<string, string[]>()
    hosts.set(where.host, [...(hosts.get(where.host) ?? []), id])
    children.set(where.parent, hosts)
  }
  for (const hosts of children.values()) for (const ids of hosts.values())
    ids.sort((a, b) => (order.get(a)! - order.get(b)!) || a.localeCompare(b, 'en'))
  return { children, errors }
}

interface ImageViewProps {
  image: AppImage; locale?: string; appId?: string; pageId?: string
  barRuntime?: BarRuntime
  registry?: Record<string, Renderer>; contracts?: Record<string, Contract>
}
export function ImageView({ image, locale = 'en-GB', appId, pageId, barRuntime, registry = renderers, contracts = rendererContracts }: ImageViewProps) {
  const layout = useMemo(() => scene(image), [image])
  const elements = useRef(new Map<string, HTMLElement>())
  const roots = Object.entries(image.capsules).filter(([, c]) => c.renderer === 'app' && !c.home).map(([id]) => id).sort()
  const root = appId ?? roots[0]
  const pages = useMemo(() => [...layout.children.get(root)?.values() ?? []].flat()
    .filter(id => image.capsules[id].renderer === 'page'), [image, layout, root])
  const frame = useFrameState(root, pages, pageId, barRuntime)
  // The drawing components keep their identity while the frame state changes, so choosing a page, tab or bar
  // redraws in place instead of remounting the tree and losing focus.
  const Draw = useMemo(() => drawing(image, layout, locale, registry, contracts, elements.current),
    [image, layout, locale, registry, contracts])
  useEffect(() => {
    const measure = () => measureCapsules(elements.current)
    window.capsuleBoxes = measure
    const detach = attachKeys(image, elements.current, root)
    return () => { detach(); if (window.capsuleBoxes === measure) delete window.capsuleBoxes }
  }, [image, root, locale, pageId, registry, contracts])
  // The theme's tokens are custom properties on the app root, which every capsule's style reads.
  const theme = useMemo(() => { try { return { style: themeStyle(image.theme) } } catch (error) { return { error: (error as Error).message } } },
    [image.theme])
  const help = useHelp(image, root, elements.current)
  const folds = useFolds(image, root, elements.current)
  const menu = useMenu(image, root, elements.current)
  if (!root || !roots.includes(root)) return <p role="alert">The image has no matching app capsule.</p>
  if (theme.error) return <p role="alert">{theme.error}</p>
  if (setting(image.capsules[root], 'placement.shown') === false) return null
  // The Help panel and the right-click menu are the app root's siblings, outside every capsule, so the keymap leaves
  // their keys to them.
  return <FrameContext.Provider value={frame}><FoldContext.Provider value={folds}><Draw id={root} ancestors={[]} style={theme.style} />
    {menu.open && <MenuLayer key={menu.open.serial} image={image} locale={locale} open={menu.open} style={theme.style}
      elements={elements.current} close={menu.close} />}
    {help.shown && <HelpPanel image={image} locale={locale} capsule={help.shown} style={theme.style} close={help.close} />}
  </FoldContext.Provider></FrameContext.Provider>
}

function drawing(image: AppImage, layout: Scene, locale: string, registry: Record<string, Renderer>,
  contracts: Record<string, Contract>, elements: Map<string, HTMLElement>) {
  function Content({ id, ancestors, form, problem }: { id: string; ancestors: string[]; form: Form; problem?: string }) {
    const frame = useFrame(), folds = useContext(FoldContext)
    const capsule = image.capsules[id]
    if (ancestors.includes(id)) throw Error('Placement contains a cycle.')
    if (layout.errors.has(id)) throw Error(layout.errors.get(id))
    if (problem) throw Error(problem)
    const RendererComponent = registry[capsule.renderer], contract = contracts[capsule.renderer]
    if (!Object.hasOwn(registry, capsule.renderer) || !RendererComponent || !contract)
      throw Error(`Unknown renderer: ${capsule.renderer}.`)
    if (!object(capsule.settings) || !object(capsule.declaration.type)) throw Error('The compiled capsule fields have not arrived.')
    const title = text(image, locale, capsule.text?.title_key)
    const content = capsule.declaration.content
    if (content !== undefined && !object(content)) throw Error('Renderer content must be an object.')
    const inputs = resolveProps(capsule.renderer, contract, content && Object.hasOwn(content, 'props') ? content.props : {})
    if (!Array.isArray(capsule.ports)) throw Error('The compiled ports have not arrived.')
    if (capsule.renderer === 'bar') barSettings(capsule, frame.phone)
    const hosts: Record<string, ReactNode> = {}
    for (const [host, ids] of layout.children.get(id) ?? []) {
      const entries = arrange(image, id, form, ids, frame)
      if (entries.some(child => child.id === id || ancestors.includes(child.id))) throw Error('Placement contains a cycle.')
      const draw = (child: string, childForm: Form) => image.capsules[child].renderer === 'bar'
        ? <BarSlot key={child} image={image} id={child} form={childForm}
          showError={!!frame.machines?.errorFor(child)}
          label={image.text[locale]?.[image.capsules[child].text?.title_key]?.text}>
          <Draw id={child} ancestors={[...ancestors, id]} parent={id} form={childForm} /></BarSlot>
        : <Draw key={child} id={child} ancestors={[...ancestors, id]} parent={id} form={childForm} />
      hosts[host] = capsule.renderer === 'app' && ids.some(child => image.capsules[child].renderer === 'bar')
        ? <FrameHost image={image} host={host} ids={ids} entries={entries} draw={draw} />
        : <div className={`capsule-host host-${host}`} data-host={host}>{flowed(image.capsules, entries, child => draw(child.id, child.form))}</div>
    }
    const design = designSheet(id, setting(capsule, 'design.parts'), image.theme)
    return <>{design && <style>{design}</style>}
      <RendererComponent title={title} inputs={inputs} hosts={hosts} form={form}
        readSetting={name => setting(capsule, name)} word={key => text(image, locale, key)}
        op={opName(capsule)} ports={capsule.ports} binding={capsule.family?.binding}
        part={name => ({ 'data-part': name, 'data-part-of': id })}
        folded={folds.folded(id)} fold={foldable(capsule) ? () => folds.toggle(id) : undefined} /></>
  }
  function Draw({ id, ancestors, parent, form = 'full', style }: { id: string; ancestors: string[]; parent?: string; form?: Form; style?: CSSProperties }) {
    const frame = useFrame()
    const capsule = image.capsules[id]
    const [failed, setFailed] = useState(false)
    const runtimeError = frame.machines?.errorFor(id) ?? (id === frame.root && !frame.machines?.hasBindings ? frame.machines?.error : undefined)
    const popOut = usePopOutGestures(id, capsule, frame.machines)
    const floating = frame.machines?.floating(id)
    // A capsule showing its error draws in full, whatever its form, so no small form clips or hides the alert: a bar
    // closed to a rail, strip or nothing takes its full size so the alert can be read.
    const frameForm: Form = (failed || runtimeError) && (form === 'rail' || form === 'strip' || form === 'hidden') ? 'full' : form
    let extra: HTMLAttributes<HTMLElement> = {}, shape: Form = form, problem: string | undefined
    try { extra = frameProps(image, id, frameForm, parent, frame) } catch { /* Content reports the bad setting in place. */ }
    if ((failed || runtimeError) && extra.style?.height !== undefined) extra = { ...extra, style: { ...extra.style, height: undefined } }
    // A bad placement.display draws the capsule in full, with the error inside its own boundary.
    try { shape = drawnForm(capsule, form) } catch (error) { problem = (error as Error).message }
    if (failed || runtimeError) shape = 'full'
    const title = image.text[locale]?.[capsule.text?.title_key]?.text
    return <section data-capsule-id={id} data-renderer={capsule.renderer} data-form={shape}
      data-part={outerPart(capsule.renderer, shape)} data-part-of={id} style={style} tabIndex={0}
      aria-label={floating ? `${title ?? ''} (${floatingLabel})` : title} data-pop-out={frame.machines?.popOut(id)} {...extra}
      {...popOut}
      onClick={event => { popOut.onClick?.(event); if (!event.defaultPrevented) extra.onClick?.(event) }}
      onKeyDown={event => {
        if (event.defaultPrevented) return
        popOut.onKeyDown?.(event)
        extra.onKeyDown?.(event)
        if (popOut.onKeyDown && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
      }}
      ref={element => { if (element) elements.set(id, element); else elements.delete(id) }}>
      <CapsuleBoundary key={locale} reset={capsule} failed={setFailed}>
        <Content id={id} ancestors={ancestors} form={shape} problem={problem} />
        {runtimeError && <p role="alert" className="capsule-error">{runtimeError}</p>}
        {floating && <span data-pop-out-marker="" className="pop-out-marker" aria-hidden="true">↗ {floatingLabel}</span>}
        {capsule.renderer === 'bar' && <BarGrip id={id} capsule={capsule} />}
      </CapsuleBoundary>
    </section>
  }
  return Draw
}

// A held pointer is one long press, without the click on release also becoming a press. Child capsules and native
// controls own their gestures. Keymaps run first (keys.ts, capture phase); consumed events never reach a machine.
function usePopOutGestures(id: string, capsule: Parameters<typeof setting>[0], machines?: BarRuntime): HTMLAttributes<HTMLElement> {
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; detach: () => void; pointer: number; x: number; y: number }>()
  const suppressClick = useRef(false)
  const cancel = () => {
    if (hold.current) { clearTimeout(hold.current.timer); hold.current.detach() }
    hold.current = undefined
  }
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => { cancel(); window.removeEventListener('blur', cancel) }
  }, [id, capsule, machines?.ready])
  if (!machines?.hasPopOut(id) || machines.errorFor(id)) return {}
  const owns = (event: { target: EventTarget; currentTarget: HTMLElement }) => event.target instanceof Element &&
    event.target.closest('[data-capsule-id]') === event.currentTarget &&
    !event.target.closest('button, input, select, textarea, a[href], [contenteditable], [data-bar-grip]')
  return {
    onPointerDown(event) {
      cancel(); suppressClick.current = false
      if (event.defaultPrevented || event.button !== 0 || !owns(event)) return
      const ms = setting(capsule, 'interaction.long_press_ms')
      if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) return
      const element = event.currentTarget
      // A keymap's long-press dispatch takes precedence over this generic mechanic, just as its click does.
      const consumed = () => { cancel(); element.removeEventListener('capsule-dispatch', consumed) }
      element.addEventListener('capsule-dispatch', consumed, { once: true })
      hold.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY,
        detach: () => element.removeEventListener('capsule-dispatch', consumed), timer: setTimeout(() => {
        cancel()
        if (!element.isConnected) return
        suppressClick.current = true
        machines.longPress(id)
      }, ms) }
    },
    onPointerMove(event) {
      if (hold.current && (event.pointerId !== hold.current.pointer || event.clientX !== hold.current.x || event.clientY !== hold.current.y)) cancel()
    },
    onPointerUp: cancel, onPointerCancel: cancel, onPointerLeave: cancel, onLostPointerCapture: cancel,
    onClick(event) {
      if (!owns(event)) return
      if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); return }
      if (!event.defaultPrevented) machines.press(id)
    },
    onKeyDown(event) {
      if (!event.defaultPrevented && event.target === event.currentTarget && !event.repeat && (event.key === 'Enter' || event.key === ' '))
        machines.press(id)
    },
  }
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 ARC-0015 IMP-0014 TST-0012
const defaultImage = new URL('../cas-image.json', import.meta.url).href
export function App() {
  const query = useMemo(() => new URLSearchParams(window.location.search), [])
  const [loaded, setLoaded] = useState<{ image?: AppImage; error?: string }>({})
  const locale = query.get('locale') ?? 'en-GB'
  const barRuntime = useBarRuntime(loaded.image, locale)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(query.get('image') ?? defaultImage, { signal: controller.signal })
        if (!response.ok) throw Error(`Cannot load app image: HTTP ${response.status}.`)
        const image = await readImage(await response.json())
        if (!controller.signal.aborted) setLoaded({ image })
      } catch (error) { if (!controller.signal.aborted) setLoaded({ error: (error as Error).message }) }
    }
    void load()
    return () => controller.abort()
  }, [query])
  if (loaded.error) return <p role="alert">{loaded.error}</p>
  // Install the session before exposing interactive controls. A failed load still draws the frame and its error.
  if (!barRuntime.ready) return null
  return loaded.image ? <ImageView image={loaded.image} locale={locale} barRuntime={barRuntime}
    appId={query.get('app') ?? undefined} pageId={query.get('page') ?? undefined} /> : null
}
