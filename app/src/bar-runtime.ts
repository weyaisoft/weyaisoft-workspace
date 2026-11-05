// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 REQ-0040 ARC-0012 ARC-0013 IMP-0012 IMP-0015
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010
import { useCallback, useEffect, useMemo, useState } from 'react'
import { type AppImage } from './image'
import { loadRuntime } from './runtime'
import { isFloating, isShown, machineBindings, startCapsuleMachines, type CapsuleMachines, type CapsuleStates, type MachineKind } from './capsule-machines'

const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href

export interface BarRuntime {
  ready: boolean
  hasBindings: boolean
  has(id: string): boolean
  draw(id: string): void
  // A capsule program's interface output named status, or undefined when it has none (src/status-line.ts).
  status?(program: string): string | undefined
  // Its interface output named count, a whole number of at least 0, or undefined (src/status-line.ts).
  count?(program: string): number | undefined
  isOpen(id: string): boolean
  setOpen(id: string, open: boolean): void
  error?: string
  errorFor(id: string, kind?: MachineKind): string | undefined
  popOut(id: string): string | undefined
  floating(id: string): boolean
  hasPopOut(id: string): boolean
  // The capsule menu's Pop out (docked) or Dock (floating) entry, into the capsule's pop-out machine (ticket 2529).
  menuEntry(id: string, entry: 'pop_out' | 'dock'): void
}

// One session per loaded image. React requests redraws; state comes from the capsule's runtime instance.
// Stored settings affect bindings; the runtime still opens the unmodified compiled image (ticket 1596).
export function useBarRuntime(image: AppImage | undefined, locale: string, compiled: AppImage | undefined = image): BarRuntime {
  const bindings = useMemo(() => image ? machineBindings(image) : { show: {}, popOut: {} }, [image])
  const [loaded, setLoaded] = useState<{ image?: AppImage; compiled?: AppImage; locale?: string; machines?: CapsuleMachines; error?: string }>({})
  const [version, redraw] = useState(0)
  const current = loaded.image === image && loaded.compiled === compiled && loaded.locale === locale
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
        opened = startCapsuleMachines(runtime, image, locale, compiled)
        setLoaded({ image, compiled, locale, machines: opened })
      } catch (cause) {
        opened?.close(); opened = undefined
        if (!cancelled) setLoaded({ image, compiled, locale, error: `Cannot run capsule logic: ${(cause as Error).message}` })
      }
    })()
    return () => {
      cancelled = true; controller.abort(); opened?.close()
      if (window.capsuleMachines === read) delete window.capsuleMachines
    }
  }, [image, compiled, locale])
  const draw = useCallback((id: string) => {
    if (machines?.draw(id)) redraw(previous => previous + 1)
  }, [machines])
  const run = (act: (current: CapsuleMachines) => void) => {
    if (!machines) return
    try { act(machines) } catch { /* Refused events leave the screen unchanged. */ }
    finally { redraw(previous => previous + 1) }
  }
  return useMemo(() => ({
    ready: !!machines || error !== undefined,
    hasBindings: Object.keys(bindings.show).length + Object.keys(bindings.popOut).length > 0,
    has: id => Object.hasOwn(bindings.show, id),
    draw,
    status: program => machines?.status(program),
    count: program => machines?.count(program),
    isOpen: id => isShown(machines?.state(id, 'show')),
    setOpen(id, open) { run(current => { current.draw(id); if (isShown(current.state(id, 'show')) !== open) current.press(id, 'show') }) },
    error,
    errorFor: (id, kind) => kind ? machines?.errors[id]?.[kind] : Object.values(machines?.errors[id] ?? {}).join(' ') || undefined,
    popOut: id => machines?.state(id, 'pop_out'),
    floating: id => isFloating(machines?.state(id, 'pop_out')),
    hasPopOut: id => !!machines && Object.hasOwn(bindings.popOut, id),
    menuEntry: (id, entry) => run(current => current.menuEntry(id, entry)),
  }), [bindings, machines, error, draw, version])
}

declare global { interface Window { capsuleMachines?: () => CapsuleStates } }
