// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0032 REQ-0036 ARC-0012 IMP-0012 IMP-0017
// trace: REQ-0029 ARC-0015
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { capsuleOpacity } from './theme'
import { setting, type AppImage, type Capsule } from './image'

export const stackingPriority = (capsule: Capsule) => Number(setting(capsule, 'layout.layer') ?? 1) +
  (setting(capsule, 'layout.on_top') === true ? 100 : 0)

// Rank floats separately from docked content. Equal settings retain the DOM's existing order.
export function floatingPriorities(image: AppImage): Map<string, number> {
  const tuple = (c: Capsule) => [Number(setting(c, 'layout.on_top') === true),
    Number(setting(c, 'placement.float_layer') ?? 5), Number(setting(c, 'layout.layer') ?? 1),
    Number(setting(c, 'placement.order') ?? 0)]
  const compare = (a: Capsule, b: Capsule) => {
    const x = tuple(a), y = tuple(b)
    return x.map((n,i) => n-y[i]).find(n => n !== 0) ?? 0
  }
  const entries = Object.entries(image.capsules).sort(([,a],[,b]) => compare(a,b))
  let rank = 1000
  return new Map(entries.map(([id,c],i) => {
    if (i && compare(entries[i-1][1],c)) rank++
    return [id,rank]
  }))
}

// Viewport geometry is derived at draw time; resizing never writes clamped values back to the settings.
export function useFloatingGeometry(enabled: boolean, capsule: Capsule, root: string,
  elements: ReadonlyMap<string, HTMLElement>): CSSProperties | undefined {
  const id = capsule.declaration.id
  const host = () => elements.get(root)?.querySelector(':scope > .host-contents')
  // The undocked frame keeps its main subtree with display: contents; its host supplies the actual content box.
  const content = () => host()?.querySelector(':scope:not(.frame-undocked) > .frame-main') ?? host()
  const measure = () => {
    const element = elements.get(id), origin = content()?.getBoundingClientRect()
    const width = Math.min(Number(setting(capsule, 'placement.float_width') ?? 380), window.innerWidth)
    const height = Math.min(element?.getBoundingClientRect().height || 1, window.innerHeight)
    return { width, left: Math.max(0,Math.min((origin?.left ?? 0) + Number(setting(capsule, 'placement.float_x') ?? 0), window.innerWidth-width)),
      top: Math.max(0,Math.min((origin?.top ?? 0) + Number(setting(capsule, 'placement.float_y') ?? 0), window.innerHeight-height)),
      maxHeight: window.innerHeight }
  }
  const [box, setBox] = useState(measure)
  useLayoutEffect(() => {
    if (!enabled) return
    const watched = new Set<Element>()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    function update() {
      // Ancestor refs arrive after this child's layout effect. Watch both content boxes once they arrive,
      // including the boxless main, so the last bar floating/docking updates an already floating capsule.
      const area = host()
      for (const element of [elements.get(id), area, area?.querySelector(':scope > .frame-main')])
        if (element && !watched.has(element)) { observer?.observe(element); watched.add(element) }
      const next = measure(); setBox(old => Object.keys(next).every(key =>
        next[key as keyof typeof next] === old[key as keyof typeof old]) ? old : next)
    }
    update()
    window.addEventListener('resize',update); window.addEventListener('scroll',update,true)
    return () => { observer?.disconnect(); window.removeEventListener('resize',update); window.removeEventListener('scroll',update,true) }
  }, [enabled, capsule, root, elements, id])
  return enabled ? { position: 'fixed', ...box, height: 'auto', maxWidth: 'none', margin: 0, overflow: 'auto' } : undefined
}
// Normally these wrappers generate no boxes. A surface that must escape an ancestor's painting group uses the
// browser's top layer, while its anchor keeps its place. The section and all native event ancestry stay intact.
export function StackSurface({ id, children }: { id: string; children: ReactNode }) {
  return <span data-stack-anchor={id}><span data-stack-surface="">{children}</span></span>
}
interface Elevated { anchor: HTMLElement; surface: HTMLElement; floating: boolean }
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const unrelated = (a: HTMLElement, b: HTMLElement) => !a.contains(b) && !b.contains(a)
const clips = (overflow: string) => /^(hidden|clip|scroll|auto)$/.test(overflow)
const context = (style: CSSStyleDeclaration) => Number(style.opacity) < 1 || style.transform !== 'none' ||
  style.filter !== 'none' || style.backdropFilter !== 'none' || style.perspective !== 'none' || style.isolation === 'isolate' ||
  (style.zIndex !== 'auto' && style.zIndex !== '' && style.position !== 'static')

export function keepStacking(image: AppImage, root: HTMLElement, elements: ReadonlyMap<string, HTMLElement>): () => void {
  if (typeof HTMLElement.prototype.showPopover !== 'function') return () => {}
  const elevated = new Map<HTMLElement, Elevated>(), priorities = new Map(Object.entries(image.capsules).map(([id,c]) => [id,stackingPriority(c)]))
  const anchored = CSS.supports('left', 'anchor(left)') && CSS.supports('width', 'anchor-size(width)')
  const zeros = new Set(Object.entries(image.capsules).filter(([,c]) => capsuleOpacity(c) === 0).map(([id]) => id))
  let ordered: HTMLElement[] = [], frame = 0
  const restore = (element: HTMLElement) => {
    const entry = elevated.get(element)!
    const focus = document.activeElement, held = focus instanceof HTMLElement && entry.surface.contains(focus)
    if (entry.surface.matches(':popover-open')) entry.surface.hidePopover()
    entry.surface.removeAttribute('popover'); entry.surface.removeAttribute('style'); delete entry.surface.dataset.stackZeroFor
    entry.anchor.removeAttribute('style'); elevated.delete(element)
    if (held && focus.isConnected && document.activeElement !== focus) focus.focus({preventScroll:true})
  }
  const update = () => {
    cancelAnimationFrame(frame)
    const drawn = [...elements.values()].filter(e => e.isConnected && root.contains(e))
    const rank = (e: HTMLElement) => Number(e.style.zIndex) || priorities.get(e.dataset.capsuleId!) || 1
    const floating = (e: HTMLElement) => e.dataset.floating === 'true'
    // Use the same total order to find conflicts, lift peers and paint surfaces. Equal priorities keep DOM order.
    const compare = (a: HTMLElement, b: HTMLElement) => rank(a)-rank(b) || (a === b ? 0 :
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    const styles = new Map<HTMLElement, CSSStyleDeclaration>()
    const css = (e: HTMLElement) => { let s = styles.get(e); if (!s) { s = getComputedStyle(e); styles.set(e,s) }; return s }
    const wanted = new Set<HTMLElement>()
    for (const element of drawn) if (floating(element) && element.parentElement?.hasAttribute('data-stack-surface')) wanted.add(element)
    // Only conflicting branches need elevation. Shared ancestors keep their normal compositing, and lower-priority
    // siblings are never lifted merely because another child has on_top enabled.
    for (const element of drawn) {
      if (rank(element) <= 1 || !element.parentElement?.hasAttribute('data-stack-surface')) continue
      for (const peer of drawn) {
        if (compare(element,peer) <= 0 || !unrelated(element,peer) || !overlaps(element.getBoundingClientRect(),peer.getBoundingClientRect())) continue
        for (let parent: HTMLElement | null = element.parentElement; parent && parent !== root; parent = parent.parentElement) {
          if (!parent.hasAttribute('data-stack-surface') && !parent.hasAttribute('data-stack-anchor') && !parent.contains(peer) && context(css(parent))) { wanted.add(element); break }
        }
      }
    }
    // Once one surface escapes, every higher-priority overlapping branch must remain above it too.
    for (const element of wanted) for (const peer of drawn)
      if (compare(peer,element) > 0 &&
          unrelated(element,peer) && peer.parentElement?.hasAttribute('data-stack-surface') &&
          overlaps(element.getBoundingClientRect(),peer.getBoundingClientRect())) wanted.add(peer)
    // Opening a menu or dialog must keep it above the frame, even while an ancestor animation continues.
    if (!document.querySelector('[data-over-frame]')) {
      for (const [element,entry] of elevated) if (!wanted.has(element) || entry.floating !== floating(element)) restore(element)
      for (const element of wanted) if (!elevated.has(element)) {
        const surface = element.parentElement!, anchor = surface.parentElement!, rect = element.getBoundingClientRect()
        const width = element.style.width || (element.dataset.form === 'icon' || css(element).display === 'inline' || css(element).display === 'inline-flex' ? `${rect.width}px` : '100%')
        const isFloat = floating(element)
        elevated.set(element,{anchor,surface,floating:isFloat})
        anchor.style.cssText = isFloat ? 'display:contents' : `display:block;box-sizing:border-box;flex:none;width:${width};height:${rect.height}px;max-width:100%`
        surface.setAttribute('popover','manual')
        surface.style.cssText = 'display:block;position:fixed;inset:auto;margin:0;padding:0;border:0;background:none;overflow:visible;box-sizing:border-box'
        if (isFloat) {
          surface.style.left = '0'; surface.style.top = '0'; surface.style.width = '100vw'; surface.style.height = '0'
        } else if (anchored) {
          const name = `--capsule-stack-${Array.from(element.dataset.capsuleId!).map(c => c.codePointAt(0)!.toString(16)).join('_')}`
          anchor.style.setProperty('anchor-name',name); surface.style.setProperty('position-anchor',name)
          surface.style.left = 'anchor(left)'; surface.style.top = 'anchor(top)'; surface.style.width = 'anchor-size(width)'
        }
      }
      const next = [...elevated.keys()].sort(compare)
      if (next.length !== ordered.length || next.some((e,i) => ordered[i] !== e || !elevated.get(e)!.surface.matches(':popover-open'))) {
        const focus = document.activeElement
        for (const element of ordered) { const surface = elevated.get(element)?.surface; if (surface?.matches(':popover-open')) surface.hidePopover() }
        for (const element of next) elevated.get(element)!.surface.showPopover()
        if (focus instanceof HTMLElement && focus.isConnected && document.activeElement !== focus) focus.focus({preventScroll:true})
        ordered = next
      }
    }
    for (const [element,{anchor,surface,floating:isFloat}] of elevated) {
      if (!element.isConnected) { restore(element); continue }
      const box = anchor.getBoundingClientRect()
      if (!isFloat && !anchored) { surface.style.left = `${box.left}px`; surface.style.top = `${box.top}px`; surface.style.width = `${box.width}px` }
      // A top-layer surface is outside every ancestor's painting group. Carry their opacity once, separately from
      // the capsule's own Design/setting opacity, and their filters (a Design shimmer is a brightness filter) in the
      // order the browser applies nested ones, nearest first; sampling CSS also follows hover states and animations.
      // An ancestor's translation (slide_in) needs nothing: the surface follows its anchor's box.
      let opacity = 1, zero: string | undefined
      const filters: string[] = []
      let left = 0, top = 0, right = box.width, bottom = element.getBoundingClientRect().height
      for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
        if (parent.hasAttribute('data-stack-surface') || parent.hasAttribute('data-stack-anchor')) continue
        const style = css(parent); opacity *= Number(style.opacity)
        if (style.filter && style.filter !== 'none') filters.push(style.filter)
        if (zeros.has(parent.dataset.capsuleId!)) zero = parent.dataset.capsuleId
        const rect = parent.getBoundingClientRect()
        if (clips(style.overflowX)) { left = Math.max(left,rect.left-box.left); right = Math.min(right,rect.right-box.left) }
        if (clips(style.overflowY)) { top = Math.max(top,rect.top-box.top); bottom = Math.min(bottom,rect.bottom-box.top) }
      }
      surface.style.opacity = String(opacity)
      surface.style.filter = filters.join(' ')
      if (zero) surface.dataset.stackZeroFor = zero; else delete surface.dataset.stackZeroFor
      const height = element.getBoundingClientRect().height
      if (!isFloat) {
        anchor.style.height = `${height}px`
        surface.style.clipPath = `inset(${Math.max(0,top)}px ${Math.max(0,box.width-right)}px ${Math.max(0,height-bottom)}px ${Math.max(0,left)}px)`
      }
    }
    frame = requestAnimationFrame(update)
  }
  // A top-layer surface still belongs to its original keyboard scope. Scroll its layout position into view when
  // focus reaches a control there; the browser cannot scroll a fixed top-layer box by itself.
  const focus = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.closest('[data-stack-surface]')?.matches(':popover-open')) return
    const rect = target.getBoundingClientRect()
    const top = rect.top < 0 || rect.height > innerHeight ? rect.top : rect.bottom > innerHeight ? rect.bottom - innerHeight : 0
    if (top) window.scrollBy(0, top)
  }
  root.addEventListener('focusin',focus)
  root.addEventListener('capsule-stack-change',update)
  update()
  return () => { root.removeEventListener('focusin',focus); root.removeEventListener('capsule-stack-change',update)
    cancelAnimationFrame(frame); for (const element of elevated.keys()) restore(element) }
}
