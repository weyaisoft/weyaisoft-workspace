// trace: REQ-0023 IMP-0012
// Goal 28b (issue 577): the control and input renderers, and what they act on. renderer-contracts.json control v2 and
// input v1 decide it: a control's kind is button, switch, value or chip; a switch, value or chip shows the variable its
// value port is bound to (capc checks the binding, T_CONTROL); a button's press runs the scripts whose button triggers
// name it; a chip shows the label its choices give the value. An input's kind is text, number, date or choice; Enter, a
// new choice, or a date picked from the calendar raises input.<kind> with its capsule and value for the scripts that start
// on it, once the engine finds its props take the value (src/entries.ts). An input whose value port is bound shows that
// value. What a script or a set changes is read back from the session, so it shows straight away.
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { BarRuntime } from './bar-runtime'
import type { Capsule, Fields } from './image'
import { bindingOf, clockMs, clockTime } from './content'
import type { RendererView } from './renderers'
import { Icon, glyphFor } from './forms'
import { bounds, type Refusal } from './entries'
import { said as catalogue } from './words'

// What a control or input acts on, worked out by the engine for the capsule it draws.
export interface Act {
  // A button's press: gesture.press into the scripts whose button triggers name it.
  press(): void
  // The value bound to its value port (a shared variable's, or a program's output for a chip), and the port's value type.
  value?: unknown
  // Whether its value port is bound at all.
  bound?: boolean
  valueType?: { kind: string; unit?: string }
  // Sets the bound variable: the reason it was refused, or undefined once it is set.
  set(value: unknown): string | undefined
  // An input's value into its event: why the capsule doesn't take it, or undefined once it is raised.
  enter(value: unknown): Refusal | 'not_started' | undefined
  // BRN-0124: inside a dialog capsule (src/dialog.tsx), what a text input holds as it is typed, and whether the control
  // or input can be used now (a Save that is saving, say). Elsewhere neither is given.
  draft?(value: string): void
  disabled?: boolean
  // A dialog's field whose value the dialog refused (src/dialog.tsx); its refusal is the dialog's alert.
  invalid?: boolean
}

export function acting(id: string, capsule: Capsule, machines?: BarRuntime): Act {
  const binding = bindingOf(capsule, 'value'), variable = binding?.source.kind === 'variable' ? binding.source.ref : undefined
  return {
    press: () => { machines?.press?.(id) },
    value: binding === undefined ? undefined : machines?.input?.(id, 'value'),
    bound: binding !== undefined,
    valueType: capsule.ports.find(port => port.name === 'value')?.value_type,
    // setVariable gives undefined once the value is set, so only a missing session says it hasn't started.
    set: value => variable === undefined ? catalogue('cas.control.unbound')
      : machines?.setVariable ? machines.setVariable(variable, value) : NOT_STARTED[1],
    enter: value => machines?.enter ? machines.enter(id, value) : 'not_started',
  }
}

type Word = (key: string) => string
const said = (word: Word, key: string) => { try { return word(key) } catch { return catalogue(key) } }
const NOT_STARTED = 'cas.input.not_started' as const
const WORDS = {
  less: 'cas.control.less', more: 'cas.control.more', yes: 'cas.control.yes', no: 'cas.control.no',
  not_number: 'cas.input.not_number', not_whole: 'cas.input.not_whole',
  not_date: 'cas.input.not_date', not_taken: 'cas.input.not_taken',
  not_started: NOT_STARTED,
} as const
// What a number input takes, said when it refuses a number: whole or not, from its min, up to its max, or both.
function rule(word: Word, inputs: Fields): string {
  const { whole, min, max } = bounds(inputs)
  if (min === undefined && max === undefined) return said(word, whole ? WORDS.not_whole : WORDS.not_number)
  const key = `${whole ? 'whole' : 'number'}_${min === undefined ? 'to' : max === undefined ? 'from' : 'between'}`
  return said(word, `cas.input.${key}`).replace('{min}', min ?? '').replace('{max}', max ?? '')
}
function why(word: Word, inputs: Fields, refused: Refusal | 'not_started'): string {
  if (refused === 'not_number' || refused === 'not_whole' || refused === 'below' || refused === 'above') return rule(word, inputs)
  return said(word, refused === 'not_date' ? WORDS.not_date : refused === 'not_started' ? WORDS.not_started : WORDS.not_taken)
}
// What a control or input acts on before the engine gives it anything (a drawing with no logic session): nothing runs.
const INERT: Act = { press() {}, set: () => NOT_STARTED[1], enter: () => 'not_started' }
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
function shown(word: Word, v: unknown, kind: string | undefined): string {
  if (v === undefined || v === null || v === '') return '–'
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
  // Issue #659: a titled button whose appearance.icon names a glyph draws it before the title (Choose a CSV file).
  const glyph = v.readSetting('appearance.icon')
  if (kind === 'button')
    return face(<button type="button" className="control-button" data-focus-stop="" aria-label={named} {...v.part('label')} onClick={act.press}
      disabled={act.disabled} aria-disabled={act.disabled || undefined}>
      {titled ? <>{typeof glyph === 'string' && glyph !== 'capsule' &&
        <svg className="capsule-glyph" viewBox="0 0 16 16" aria-hidden="true">{glyphFor(glyph)}</svg>}{v.title}</>
        : <Icon name={glyph} title={v.title} part={v.part('icon')} />}</button>)
  if (kind === 'switch') {
    const on = act.value === true
    return face(<span className="control-switch-row">
      <button type="button" role="switch" aria-checked={on} aria-label={named} className="control-switch" data-focus-stop=""
        disabled={act.disabled} aria-disabled={act.disabled || undefined} onClick={() => setRefusal(act.set(!on))}>
        <span className="control-switch-track" {...v.part('value')}><span className="control-switch-thumb" /></span>
        <span className="control-switch-label" hidden={!titled} {...v.part('label')}>{v.title}</span>
      </button>
      {refusal && <span className="control-refusal" role="alert">{refusal}</span>}
    </span>)
  }
  if (kind === 'chip') {
    const label = (Array.isArray(v.inputs.choices) ? v.inputs.choices as Fields[] : []).find(choice => choice.value === act.value)
    return face(<span className="control-chip" role="group" aria-label={named} {...v.part('value')}>
      <span className="control-chip-label" hidden={!titled} {...v.part('label')}>{v.title}</span>
      <span className="control-chip-value" aria-live="polite" data-value="">
        {label ? v.word(String(label.label_key)) : shown(v.word, act.value, act.valueType?.kind)}</span>
    </span>)
  }
  // value: a number field with Less and More beside it; Enter or leaving the field sets the variable. A duration shows as
  // a timer face does (25:00), takes minutes or a time typed that way, and Less and More step it a minute at a time.
  const whole = act.valueType?.kind === 'int'
  const timed = act.valueType?.kind === 'duration'
  const current = act.value === undefined || act.value === null ? undefined
    : timed && typeof act.value === 'number' ? clockTime(act.value) : String(act.value)
  const save = (value: unknown) => {
    const reason = act.set(value)
    setRefusal(reason)
    if (reason === undefined) setDraft(undefined)
  }
  const put = (text: string) => {
    if (timed) {
      const ms = clockMs(text)
      if (ms === undefined) { setRefusal(said(v.word, WORDS.not_whole)); return }
      save(ms)
      return
    }
    const number = decimal(text)
    if (number === undefined || (whole && number.includes('.'))) { setRefusal(said(v.word, WORDS.not_number)); return }
    save(whole ? Number(number) : number)
  }
  const nudge = (by: 1 | -1) => {
    if (timed) { if (typeof act.value === 'number') save(Math.max(0, act.value + by * 60_000)); return }
    if (current !== undefined) put(step(current, by))
  }
  return face(<span className="control-value">
    <label htmlFor={id} hidden={!titled} {...v.part('label')}>{v.title}</label>
    <span className="control-value-box" {...v.part('value')}>
      <button type="button" className="control-step" aria-label={said(v.word, WORDS.less)} data-focus-stop="" onClick={() => nudge(-1)}>−</button>
      <input id={id} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} data-focus-stop="" data-timed={timed || undefined}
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
  // What is being typed; none shows the bound value, or an empty field.
  const [draft, setDraft] = useState<string>()
  const [picked, setPicked] = useState<string>()
  const [refusal, setRefusal] = useState<string>()
  // Whether the date field's last change was typed: a date picked from the calendar is sent at once, a typed one on Enter.
  const typed = useRef(false)
  const id = useId()
  const act = v.act ?? INERT
  const current = act.value === undefined || act.value === null ? '' : String(act.value)
  const enter = (value: unknown) => {
    const refused = act.enter(value)
    setRefusal(refused === undefined ? undefined : why(v.word, v.inputs, refused))
    return refused === undefined
  }
  const titled = v.readSetting('appearance.show_title') !== false
  const refused = refusal && <span id={`${id}-refusal`} className="input-refusal" role="alert" {...v.part('refusal')}>{refusal}</span>
  if (kind === 'choice') {
    // A bound choice input marks the value it reads; one with no binding marks the last choice it sent.
    const on = act.bound ? current : picked
    // FAIL-0126: menu draws the choices as a drop-down list, for more than fit across the capsule as a row of buttons.
    if (v.inputs.menu === true)
      return <label className="input-field input-menu" {...v.part('field')}>
        <span hidden={!titled} {...v.part('label')}>{v.title}</span>
        <select value={on ?? ''} data-focus-stop="" aria-label={titled ? undefined : v.title} {...v.part('value')}
          aria-invalid={refusal ? true : undefined} aria-describedby={refusal ? `${id}-refusal` : undefined}
          onChange={event => { const value = event.currentTarget.value; if (enter(value)) setPicked(value) }}>
          {on === undefined || on === '' ? <option value="" disabled hidden /> : null}
          {choices.map(choice => <option key={String(choice.value)} value={String(choice.value)}>{v.word(String(choice.label_key))}</option>)}
        </select>
        {refused}
      </label>
    return <fieldset className="input-field input-choice" aria-label={titled ? undefined : v.title} {...v.part('field')} aria-describedby={refusal ? `${id}-refusal` : undefined}>
      <legend hidden={!titled} {...v.part('label')}>{v.title}</legend>
      <span className="input-choices" {...v.part('value')}>
        {choices.map(choice => {
          const value = String(choice.value)
          return <label key={value} className="input-choice-option">
            <input type="radio" name={id} value={value} checked={on === value} data-focus-stop=""
              onChange={() => { if (enter(value)) setPicked(value) }} />
            <span>{v.word(String(choice.label_key))}</span>
          </label>
        })}
      </span>
      {refused}
    </fieldset>
  }
  const commit = (raw: string) => {
    let value: unknown = raw
    if (kind === 'number') {
      value = decimal(raw)
      if (value === undefined) { setRefusal(rule(v.word, v.inputs)); return }
    } else if (kind === 'text') {
      value = raw.trim()
      // A dialog's field (act.draft) sends what it holds, empty too: its dialog decides (src/dialog.tsx).
      if (!value && !act.draft) return
    }
    if (enter(value)) { setDraft(undefined); typed.current = false }
  }
  const key = (event: KeyboardEvent<HTMLInputElement>) => {
    // In a dialog Escape closes the dialog, draft and all (src/dialog.tsx).
    if (event.key === 'Escape' && draft !== undefined && !act.draft) {
      event.preventDefault(); setDraft(undefined); setRefusal(undefined); typed.current = false; return
    }
    if (event.key === 'Enter') { event.preventDefault(); commit(event.currentTarget.value); return }
    if (event.key !== 'Tab' && event.key !== 'Shift') typed.current = true
  }
  // A text or number field's own send button (submit_key), which sends what is typed as Enter does.
  const submit = (kind === 'text' || kind === 'number') && typeof v.inputs.submit_key === 'string' ? v.inputs.submit_key : undefined
  // REQ-0013: a masked text input (in a dialog, for a secret's value) shows dots and is never spell-checked or remembered.
  const masked = kind === 'text' && v.inputs.masked === true
  const field = <input id={id} type={kind === 'date' ? 'date' : masked ? 'password' : 'text'}
      inputMode={kind === 'number' ? bounds(v.inputs).whole ? 'numeric' : 'decimal' : undefined}
      maxLength={kind === 'text' ? 1024 : undefined} autoComplete={masked ? 'new-password' : 'off'} spellCheck={kind === 'text' && !masked} data-focus-stop=""
      value={draft ?? current} aria-label={titled ? undefined : v.title} aria-invalid={refusal || act.invalid ? true : undefined} disabled={act.disabled}
      aria-describedby={refusal ? `${id}-refusal` : undefined}
      // A pointer opens the calendar, so what changes next is a pick, not typing.
      onPointerDown={() => { typed.current = false }}
      onChange={event => {
        setDraft(event.target.value); setRefusal(undefined); act.draft?.(event.target.value)
        if (kind === 'date' && !typed.current && event.target.value) commit(event.target.value)
      }} onKeyDown={key} {...v.part('value')} />
  return <span className="input-field" {...v.part('field')}>
    <label htmlFor={id} hidden={!titled} {...v.part('label')}>{v.title}</label>
    {submit === undefined ? field : <span className="input-row">{field}
      <button type="button" className="input-submit" data-focus-stop="" onClick={() => commit(draft ?? current)}>{v.word(submit)}</button>
    </span>}
    {refused}
  </span>
}
