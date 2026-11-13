// trace: REQ-0023 IMP-0012
// Goal 28b (issue 577): the control and input renderers, and what they act on. renderer-contracts.json control v2 and
// input v1 decide it: a control's kind is button, switch, value or chip; a switch, value or chip shows the variable its
// value port is bound to (capc checks the binding, T_CONTROL); a button's press runs the scripts whose button triggers
// name it. An input's kind is text, number, date or choice; Enter (a new choice for choice) raises input.<kind> with its
// capsule and value for the scripts that start on it. What a script or a set changes is read back from the session, so
// it shows straight away.
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { BarRuntime } from './bar-runtime'
import type { Capsule, Fields } from './image'
import type { RuntimeValue } from './runtime'
import type { RendererView } from './renderers'
import { Icon } from './forms'

// What a control or input acts on, worked out by the engine for the capsule it draws.
export interface Act {
  // A button's press: gesture.press into the scripts whose button triggers name it.
  press(): void
  // The bound variable's value now, and its port's value type.
  value?: RuntimeValue
  valueType?: { kind: string; unit?: string }
  // Sets the bound variable: the reason it was refused, or undefined once it is set.
  set(value: unknown): string | undefined
  // Raises an input event with the capsule and value; false when no session is open to take it.
  send(event: string, value: unknown): boolean
}

export function acting(id: string, capsule: Capsule, machines?: BarRuntime): Act {
  const bindings = (capsule.declaration as { bindings?: { port: string; source: { kind: string; ref: string } }[] }).bindings
  const variable = bindings?.find(b => b.port === 'value' && b.source.kind === 'variable')?.source.ref
  return {
    press: () => { machines?.press?.(id) },
    value: variable === undefined ? undefined : machines?.variable?.(variable),
    valueType: capsule.ports.find(port => port.name === 'value')?.value_type,
    // setVariable gives undefined once the value is set, so only a missing session says it hasn't started.
    set: value => variable === undefined ? 'It is bound to no variable.'
      : machines?.setVariable ? machines.setVariable(variable, value) : NOT_STARTED[1],
    send: (event, value) => machines?.raise?.(event, { capsule: id, value }, true) ?? false,
  }
}

type Word = (key: string) => string
const said = (word: Word, [key, english]: readonly [string, string]) => { try { return word(key) } catch { return english } }
const NOT_STARTED = ['cas.input.not_started', 'Not sent: the app\'s logic hasn\'t started yet.'] as const
const WORDS = {
  less: ['cas.control.less', 'Less'], more: ['cas.control.more', 'More'], yes: ['cas.control.yes', 'Yes'], no: ['cas.control.no', 'No'],
  not_number: ['cas.input.not_number', 'Type a number, like 12 or 3.5.'], not_date: ['cas.input.not_date', 'Pick a whole date.'],
  not_started: NOT_STARTED,
} as const
// What a control or input acts on before the engine gives it anything (a drawing with no logic session): nothing runs.
const INERT: Act = { press() {}, set: () => NOT_STARTED[1], send: () => false }
// A Decimal string, as value-types.schema.json writes one: at most nine decimal places.
const DECIMAL = /^-?(0|[1-9][0-9]{0,26})(\.[0-9]{1,9})?$/
// What a person types for a number, made a Decimal string: spaces and grouping commas go, a leading plus or zeros too.
export function decimal(text: string): string | undefined {
  let t = text.trim().replace(/[\s,]/g, '').replace(/^\+/, '')
  const negative = t.startsWith('-')
  if (negative) t = t.slice(1)
  t = t.replace(/^0+(?=\d)/, '')
  if (t.startsWith('.')) t = `0${t}`
  if (t.includes('.')) t = t.replace(/\.?0+$/, '')
  const out = negative && t !== '0' ? `-${t}` : t
  return DECIMAL.test(out) ? out : undefined
}
// A known value as the page shows it: a number as written, a date in the locale's numbers, a bool in words.
function shown(word: Word, value: RuntimeValue | undefined, kind: string | undefined): string {
  if (value?.state !== 'known' || value.value === '') return '–'
  const v = value.value
  if (typeof v === 'boolean') return said(word, v ? WORDS.yes : WORDS.no)
  if (kind === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number)
    return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d))
  }
  return String(v)
}
// A Decimal string one up or down, exactly.
const step = (value: string, by: 1 | -1) => {
  const [whole, fraction = ''] = value.split('.'), scale = 10n ** BigInt(fraction.length)
  const next = (BigInt(whole + fraction) + BigInt(by) * scale).toString()
  if (!fraction) return next
  const negative = next.startsWith('-'), digits = (negative ? next.slice(1) : next).padStart(fraction.length + 1, '0')
  return `${negative ? '-' : ''}${digits.slice(0, -fraction.length)}.${digits.slice(-fraction.length)}`
}

export function ControlRenderer(v: RendererView) {
  const kind = typeof v.inputs.kind === 'string' ? v.inputs.kind : 'button'
  const [draft, setDraft] = useState<string>()
  const [refusal, setRefusal] = useState<string>()
  const id = useId()
  const act = v.act ?? INERT
  // appearance.show_title false keeps the title as the control's name, not on screen: a button shows its icon instead.
  const titled = v.readSetting('appearance.show_title') !== false
  const named = titled ? undefined : v.title
  // The control is drawn in the capsule's heading, where the shell and its menus find every capsule's title.
  const face = (node: ReactNode) => <header className="capsule-heading control-face">{node}</header>
  if (kind === 'button')
    return face(<button type="button" className="control-button" data-focus-stop="" aria-label={named} {...v.part('label')} onClick={act.press}>
      {titled ? v.title : <Icon name={v.readSetting('appearance.icon')} title={v.title} part={v.part('icon')} />}</button>)
  if (kind === 'switch') {
    const on = act.value?.state === 'known' && act.value.value === true
    return face(<span className="control-switch-row">
      <button type="button" role="switch" aria-checked={on} aria-label={named} className="control-switch" data-focus-stop=""
        onClick={() => setRefusal(act.set(!on))}>
        <span className="control-switch-track" {...v.part('value')}><span className="control-switch-thumb" /></span>
        <span className="control-switch-label" hidden={!titled} {...v.part('label')}>{v.title}</span>
      </button>
      {refusal && <span className="control-refusal" role="alert">{refusal}</span>}
    </span>)
  }
  if (kind === 'chip')
    return face(<span className="control-chip" role="group" aria-label={named} {...v.part('value')}>
      <span className="control-chip-label" hidden={!titled} {...v.part('label')}>{v.title}</span>
      <span className="control-chip-value" aria-live="polite" data-value="">{shown(v.word, act.value, act.valueType?.kind)}</span>
    </span>)
  // value: a number field with Less and More beside it; Enter or leaving the field sets the variable.
  const whole = act.valueType?.kind === 'int'
  const current = act.value?.state === 'known' ? String(act.value.value) : undefined
  const put = (text: string) => {
    const number = decimal(text)
    if (number === undefined || (whole && number.includes('.'))) { setRefusal(said(v.word, WORDS.not_number)); return }
    const reason = act.set(whole ? Number(number) : number)
    setRefusal(reason)
    if (reason === undefined) setDraft(undefined)
  }
  const nudge = (by: 1 | -1) => { if (current !== undefined) put(step(current, by)) }
  return face(<span className="control-value">
    <label htmlFor={id} hidden={!titled} {...v.part('label')}>{v.title}</label>
    <span className="control-value-box" {...v.part('value')}>
      <button type="button" className="control-step" aria-label={said(v.word, WORDS.less)} data-focus-stop="" onClick={() => nudge(-1)}>−</button>
      <input id={id} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} data-focus-stop=""
        value={draft ?? current ?? ''} aria-label={named} aria-invalid={refusal ? true : undefined}
        onChange={event => { setDraft(event.target.value); setRefusal(undefined) }}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); put(event.currentTarget.value) }
          if (event.key === 'Escape' && draft !== undefined) { event.preventDefault(); setDraft(undefined); setRefusal(undefined) }
        }}
        onBlur={event => { if (draft !== undefined && draft !== current) put(event.currentTarget.value) }} />
      <button type="button" className="control-step" aria-label={said(v.word, WORDS.more)} data-focus-stop="" onClick={() => nudge(1)}>+</button>
    </span>
    {refusal && <span className="control-refusal" role="alert">{refusal}</span>}
  </span>)
}

export function InputRenderer(v: RendererView) {
  const kind = typeof v.inputs.kind === 'string' ? v.inputs.kind : 'text'
  const choices = (Array.isArray(v.inputs.choices) ? v.inputs.choices : []) as Fields[]
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<string>()
  const [refusal, setRefusal] = useState<string>()
  const id = useId()
  const act = v.act ?? INERT
  const send = (value: unknown) => {
    const sent = act.send(`input.${kind}`, value)
    setRefusal(sent ? undefined : said(v.word, WORDS.not_started))
    return sent
  }
  const titled = v.readSetting('appearance.show_title') !== false
  const refused = refusal && <span id={`${id}-refusal`} className="input-refusal" role="alert" {...v.part('refusal')}>{refusal}</span>
  if (kind === 'choice')
    return <fieldset className="input-field input-choice" aria-label={titled ? undefined : v.title} {...v.part('field')} aria-describedby={refusal ? `${id}-refusal` : undefined}>
      <legend hidden={!titled} {...v.part('label')}>{v.title}</legend>
      <span className="input-choices" {...v.part('value')}>
        {choices.map(choice => {
          const value = String(choice.value)
          return <label key={value} className="input-choice-option">
            <input type="radio" name={id} value={value} checked={picked === value} data-focus-stop=""
              onChange={() => { if (send(value)) setPicked(value) }} />
            <span>{v.word(String(choice.label_key))}</span>
          </label>
        })}
      </span>
      {refused}
    </fieldset>
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && text) { event.preventDefault(); setText(''); setRefusal(undefined); return }
    if (event.key !== 'Enter') return
    event.preventDefault()
    const raw = event.currentTarget.value
    if (kind === 'number') {
      const number = decimal(raw)
      if (number === undefined) { setRefusal(said(v.word, WORDS.not_number)); return }
      if (send(number)) setText('')
    } else if (kind === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) { setRefusal(said(v.word, WORDS.not_date)); return }
      if (send(raw)) setText('')
    } else if (raw.trim()) { if (send(raw.trim())) setText('') }
  }
  return <span className="input-field" {...v.part('field')}>
    <label htmlFor={id} hidden={!titled} {...v.part('label')}>{v.title}</label>
    <input id={id} type={kind === 'date' ? 'date' : 'text'} inputMode={kind === 'number' ? 'decimal' : undefined}
      maxLength={kind === 'text' ? 1024 : undefined} autoComplete="off" spellCheck={kind === 'text'} data-focus-stop=""
      value={text} aria-label={titled ? undefined : v.title} aria-invalid={refusal ? true : undefined}
      aria-describedby={refusal ? `${id}-refusal` : undefined}
      onChange={event => { setText(event.target.value); setRefusal(undefined) }} onKeyDown={enter} {...v.part('value')} />
    {refused}
  </span>
}
