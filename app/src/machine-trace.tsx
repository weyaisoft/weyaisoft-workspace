// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
import { useId, useState } from 'react'
import type { Hidden, Trace, TraceStep, TraceValue } from './runtime'
import { said, type Fills } from './words'

const hidden = (value: unknown): value is Hidden => typeof value === 'object' && value !== null && (value as Hidden).secret === true
// How a step ended, in words: failed with its error code, the exit it took, or hidden where a secret decided it.
function ended(step: TraceStep) {
  if (hidden(step.exit) || hidden(step.error_code)) return said('cas.trace.hidden_step')
  if (typeof step.error_code === 'string') return said('cas.trace.failed', { code: step.error_code })
  return typeof step.exit === 'string' ? step.exit : said('cas.trace.done')
}
const shown = (record: TraceValue) => record.secret ? said('cas.trace.hidden') : JSON.stringify(record.value)
// The run's recorded time the step was taken at, as UK time of day (BRN-0130 D5).
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const ports = (records: Record<string, TraceValue>) => Object.entries(records).map(([port, record]) => `${port} = ${shown(record)}`).join(', ')

// A failed machine run's trace under its capsule's alert (goal 13): a small toggle lists the steps in the order they ran,
// each with its capsule, operation, how it ended and the values it read and gave. The step that failed says so in words,
// not colour. What a secret decided stays hidden, as the trace leaves it. The toggle's words come from the image's text.
export function MachineTrace({ trace, word = said }: { trace: Trace; word?: (key: string, values?: Fills) => string }) {
  const [open, setOpen] = useState(false)
  const list = useId()
  // The click is the toggle's own: the capsule it sits in (a bar opens on a click) leaves it alone. A Tab stop of its own
  // (data-focus-stop, which keys.ts honours), so Enter and Space work the toggle, not the capsule.
  return <div className="machine-trace">
    <button type="button" className="reset-link machine-trace-toggle" data-focus-stop="" aria-expanded={open} aria-controls={list}
      onClick={event => { event.preventDefault(); setOpen(!open) }}>{word(open ? 'cas.trace.hide' : 'cas.trace.show')}</button>
    {open && <ol id={list} className="machine-trace-steps" aria-label={word('cas.trace.of', { capsule: trace.target.capsule })}>
      {trace.steps.map((step, index) => {
        const inputs = ports(step.inputs), outputs = ports(step.outputs)
        return <li key={index} data-failed={typeof step.error_code === 'string' ? 'true' : undefined}>
          <span>{typeof step.at === 'number' && `${clock.format(step.at)} · `}{step.capsule} · {step.op} · {ended(step)}</span>
          {step.log && <span className="machine-trace-ports">
            {word('cas.trace.logged', { level: step.log.level, message: word(step.log.message_key) })}</span>}
          {inputs && <span className="machine-trace-ports">{word('cas.trace.read', { ports: inputs })}</span>}
          {outputs && <span className="machine-trace-ports">{word('cas.trace.gave', { ports: outputs })}</span>}
        </li>
      })}
      {trace.steps.length === 0 && <li>{word('cas.trace.secret_run')}</li>}
    </ol>}
  </div>
}
