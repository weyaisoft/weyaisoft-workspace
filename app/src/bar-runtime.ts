// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 REQ-0040 ARC-0012 ARC-0013 IMP-0012
import { useEffect, useMemo, useState } from 'react'
import { type AppImage } from './image'
import { loadRuntime } from './runtime'
import { isFloating, isShown, machineBindings, startCapsuleMachines, type CapsuleMachines, type CapsuleStates } from './capsule-machines'

const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href

export interface BarRuntime {
  ready: boolean
  hasBindings: boolean
  has(id: string): boolean
  isOpen(id: string): boolean
  setOpen(id: string, open: boolean): void
  error?: string
  errorFor(id: string): string | undefined
  popOut(id: string): string | undefined
  floating(id: string): boolean
  hasPopOut(id: string): boolean
  press(id: string): void
  longPress(id: string): void
}

// One session per loaded image. React requests redraws; state comes from the capsule's runtime instance.
export function useBarRuntime(image: AppImage | undefined, locale: string): BarRuntime {
  const bindings = useMemo(() => image ? machineBindings(image) : { show: {}, popOut: {} }, [image])
  const [loaded, setLoaded] = useState<{ image?: AppImage; locale?: string; machines?: CapsuleMachines; error?: string }>({})
  const [, redraw] = useState(0)
  const current = loaded.image === image && loaded.locale === locale
  const machines = current ? loaded.machines : undefined
  const error = current ? loaded.error : undefined
  useEffect(() => {
    if (!image) return
    const controller = new AbortController()
    let cancelled = false, opened: CapsuleMachines | undefined
    const read = () => opened?.states() ?? {}
    window.capsuleMachines = read
    void (async () => {
      try {
        const runtime = await loadRuntime(await fetch(runtimeUrl, { signal: controller.signal }))
        if (cancelled) return
        opened = startCapsuleMachines(runtime, image, locale)
        setLoaded({ image, locale, machines: opened })
      } catch (cause) {
        opened?.close(); opened = undefined
        if (!cancelled) setLoaded({ image, locale, error: `Cannot run capsule logic: ${(cause as Error).message}` })
      }
    })()
    return () => {
      cancelled = true; controller.abort(); opened?.close()
      if (window.capsuleMachines === read) delete window.capsuleMachines
    }
  }, [image, locale])
  const run = (act: (current: CapsuleMachines) => void) => {
    if (!machines) return
    try { act(machines); redraw(previous => previous + 1) } catch { /* Refused events leave the screen unchanged. */ }
  }
  return useMemo(() => ({
    ready: !!machines || error !== undefined,
    hasBindings: Object.keys(bindings.show).length + Object.keys(bindings.popOut).length > 0,
    has: id => Object.hasOwn(bindings.show, id),
    isOpen: id => isShown(machines?.state(id, 'show')),
    setOpen(id, open) { run(current => { if (isShown(current.state(id, 'show')) !== open) current.press(id, 'show') }) },
    error,
    errorFor: id => machines?.errors[id] ?? (Object.hasOwn(bindings.show, id) || Object.hasOwn(bindings.popOut, id) ? error : undefined),
    popOut: id => machines?.state(id, 'pop_out'),
    floating: id => isFloating(machines?.state(id, 'pop_out')),
    hasPopOut: id => Object.hasOwn(bindings.popOut, id),
    press: id => run(current => current.press(id, 'pop_out')),
    longPress: id => run(current => current.longPress(id)),
  }), [bindings, machines, error])
}

declare global { interface Window { capsuleMachines?: () => CapsuleStates } }
