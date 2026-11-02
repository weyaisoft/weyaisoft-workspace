// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 IMP-0015 TST-0013
import { setting, type AppImage, type Capsule } from './image'

// A capsule's status line text: the value of its own interface output named status. The schema set declares that port
// as an output of value type text, at most one per capsule, on a type with a status_line part (ticket 2229). Ports that
// come from an operation's signature (a record field, a use's copied ports, a step's ports) are not the capsule's own
// interface and have no program of their own, so they draw no line. The value is the program's output, read through
// the runtime's evaluate (src/runtime.ts); no port, no program, an empty or missing value, or appearance.show_status_line
// off draws no line.
export function statusLine(image: AppImage, capsule: Capsule, status: (program: string) => string | undefined): string | undefined {
  if (!Array.isArray(capsule.ports) ||
      !capsule.ports.some(port => port.name === 'status' && port.direction === 'out' && port.value_type?.kind === 'text'))
    return undefined
  if (setting(capsule, 'appearance.show_status_line') === false) return undefined
  const programs = (image as unknown as { programs?: Record<string, unknown> }).programs
  if (!programs || !Object.hasOwn(programs, capsule.declaration.id)) return undefined
  const text = status(capsule.declaration.id)
  return typeof text === 'string' && text !== '' ? text : undefined
}
