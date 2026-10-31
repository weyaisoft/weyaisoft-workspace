// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 REQ-0040 ARC-0012 ARC-0013 IMP-0012
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010
import { useEffect, useMemo, useState } from 'react'
import { setting, type AppImage } from './image'
import { loadRuntime, type MachineRun, type RuntimeSession } from './runtime'

// Temporary pairing until the frame capsules declare their machine bindings (ticket 1548).
export const BAR_MACHINES: Record<string, { machine: string; open: string; closed: string; press: string; guard: string }> = {
  'cas.bar.bottom': { machine: 'casmachines.bar', open: 'visible', closed: 'hidden', press: 'gesture.press', guard: 'casmachines.bar.allowed' },
}
const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href

export interface BarRuntime {
  ready: boolean
  hasBindings: boolean
  has(id: string): boolean
  isOpen(id: string): boolean
  setOpen(id: string, open: boolean): void
  error?: string
}
const checked = (run: MachineRun) => {
  if (run.failure != null) throw Error(`The bar machine failed: ${JSON.stringify(run.failure)}`)
  return run
}

// One session per loaded image. React only requests a redraw; every open read comes from the session. The bindings
// follow the drawn image's resolved settings, but the session opens compiled, the image as compiled: a store-loaded
// image's drawn copy carries stored values in its layers, which the runtime's image schema refuses (ticket 1596).
export function useBarRuntime(image: AppImage | undefined, locale: string, compiled: AppImage | undefined = image): BarRuntime {
  const bindings = useMemo(() => Object.fromEntries(Object.entries(BAR_MACHINES).filter(([id]) => {
    const capsule = image?.capsules[id]
    return capsule?.renderer === 'bar' && setting(capsule, 'behaviour.show') === 'slide' && setting(capsule, 'behaviour.opens') === 'manual'
  })), [image])
  const [loaded, setLoaded] = useState<{ image?: AppImage; locale?: string; session?: RuntimeSession; error?: string }>({})
  const [, redraw] = useState(0)
  const current = loaded.image === image && loaded.locale === locale
  const session = current ? loaded.session : undefined
  const error = current ? loaded.error : undefined
  useEffect(() => {
    if (!image) return
    const controller = new AbortController()
    let cancelled = false, opened: RuntimeSession | undefined
    const read = () => opened?.states() ?? {}
    window.capsuleMachines = read
    void (async () => {
      try {
        const runtime = await loadRuntime(await fetch(runtimeUrl, { signal: controller.signal }))
        if (cancelled) return
        opened = runtime.open(compiled ?? image, locale)
        for (const binding of Object.values(bindings)) {
          const run = checked(opened.start(binding.machine))
          if (run.state !== binding.closed) throw Error('The bar machine did not start closed.')
        }
        setLoaded({ image, locale, session: opened })
      } catch (cause) {
        opened?.close(); opened = undefined
        if (!cancelled) setLoaded({ image, locale, error: `Cannot run bar logic: ${(cause as Error).message}` })
      }
    })()
    return () => {
      cancelled = true; controller.abort(); opened?.close()
      if (window.capsuleMachines === read) delete window.capsuleMachines
    }
  }, [image, compiled, locale, bindings])
  return useMemo(() => ({
    ready: !!session || error !== undefined,
    hasBindings: Object.keys(bindings).length > 0,
    has: (id: string) => Object.hasOwn(bindings, id),
    isOpen: (id: string) => session?.state(bindings[id].machine) === bindings[id].open,
    setOpen(id: string, open: boolean) {
      const binding = bindings[id]
      if (!session || error) return
      try {
        if ((session.state(binding.machine) === binding.open) === open) return
        checked(session.event(binding.machine, binding.press, { [binding.guard]: { out: true } }))
        redraw(previous => previous + 1)
      } catch (cause) { setLoaded({ image, locale, session, error: `Cannot run bar logic: ${(cause as Error).message}` }) }
    },
    error,
  }), [bindings, session, error, image, locale])
}

declare global { interface Window { capsuleMachines?: () => Record<string, string> } }
