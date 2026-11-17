// trace: REQ-0023 ARC-0012 IMP-0012
// Goal 28a: a version 2 chart's series (renderer-contracts.json chart). One record per x value from its rows port; each
// field y names is a series, drawn as a line, bars side by side, or a filled area (kind), the first content.chart.max_lines
// of them. content.chart.range windows a timestamp x axis to its last 1, 6 or 24 hours (all and fit show every point;
// fit also fits the y axis to the values instead of starting at zero). content.chart.height is its plot's height,
// content.chart.legend draws the legend, and content.chart.crosshair follows the pointer with each series' value there.
// Series take the theme's colours in order, so a theme switch recolours them.
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { RendererView } from './renderers'
import { clockTime, dateOf, fill, numeric, recordFields, records, sayFrom, shownParts, words, type Part, type Say, type ValueType } from './content'
import { drawn } from './text-body'
import { said } from './words'

const COLOURS = ['accent', 'gain', 'warning', 'loss', 'text_2']
const colour = (n: number) => `var(--theme-${COLOURS[n % COLOURS.length]}, var(--theme-accent))`
const HOURS: Record<string, number> = { h1: 1, h6: 6, h24: 24 }
const PAD = { top: 12, right: 12, bottom: 28, left: 56 }
// Issue 596: month names are the text table's cas.content.month.<1-12> (short, as a date's) and
// cas.chart.month_year.<1-12> (long, with its {year}), else the shipped catalogue's.
const hours = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })

// Round steps for an axis from lo to hi, about count of them.
function ticks(lo: number, hi: number, count = 4): number[] {
  const span = hi - lo || Math.abs(hi) || 1, raw = span / count, power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw) ?? raw
  const out: number[] = []
  for (let at = Math.ceil(lo / step) * step; at <= hi + step * 1e-9; at += step) out.push(Number(at.toPrecision(12)))
  return out
}
// FAIL-0124: a label's width in the axis's font, measured on a canvas; where there is none (a test's document), about
// 0.6 of the font size per character.
let measurer: OffscreenCanvasRenderingContext2D | null | undefined
function textWidth(text: string, font: string): number {
  if (measurer === undefined) measurer = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d')
  if (measurer) { measurer.font = font; return measurer.measureText(text).width }
  return text.length * Number(/([\d.]+)px/.exec(font)?.[1] ?? 11) * 0.6
}
// FAIL-0124: a category label (a name rather than a date or time) fitted to the room its point has, so names side by side
// never run into each other: whole when it fits, else broken at spaces onto two lines, the second (or a first word
// too long on its own) cut short with … when it still runs over.
export function fitLabel(text: string, room: number, width: (s: string) => number): { lines: string[]; cut: boolean } {
  if (width(text) <= room) return { lines: [text], cut: false }
  const clip = (s: string) => {
    if (width(s) <= room) return s
    while (s.length > 1 && width(`${s}…`) > room) s = s.slice(0, -1).trimEnd()
    return `${s}…`
  }
  const words = text.split(/\s+/)
  if (width(words[0]) > room) return { lines: [clip(text)], cut: true }
  let first = words[0], at = 1
  while (at < words.length && width(`${first} ${words[at]}`) <= room) first = `${first} ${words[at++]}`
  const second = clip(words.slice(at).join(' '))
  return { lines: [first, second], cut: second.endsWith('…') }
}
// Round steps for a duration axis from lo to hi ms, about count of them: whole minutes, then hours.
const MINUTES = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440]
function timeTicks(lo: number, hi: number, count = 4): number[] {
  const raw = (hi - lo || Math.abs(hi) || 60_000) / count
  const step = (MINUTES.find(m => m * 60_000 >= raw) ?? Math.ceil(raw / 86_400_000) * 1440) * 60_000
  const out: number[] = []
  for (let at = Math.ceil(lo / step) * step; at <= hi; at += step) out.push(at)
  // A fitted range inside one step (25:10 to 25:40, or 25:00 every day) holds no whole step: the steps either side bound it.
  return out.length ? out : [Math.floor(lo / step) * step, Math.ceil(hi / step) * step]
}
// An axis number, thousands and millions shortened with the text table's cas.chart.thousands and cas.chart.millions.
const compact = (n: number, say: Say): Part[] => Math.abs(n) >= 1e6 ? [{ text: `${+(n / 1e6).toFixed(1)}` }, { text: say('cas.chart.millions'), word: true }]
  : Math.abs(n) >= 1e4 ? [{ text: `${+(n / 1e3).toFixed(1)}` }, { text: say('cas.chart.thousands'), word: true }]
  : [{ text: n.toLocaleString('en-GB') }]

export function Chart({ view, height: set }: { view: RendererView; height: number | undefined }) {
  const height = set ?? 300
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | undefined>(undefined)
  // FAIL-0124: the font the axis draws its labels in, read once they are drawn, to fit category labels to their room.
  const axis = useRef<SVGGElement>(null)
  const [font, setFont] = useState('11px sans-serif')
  useLayoutEffect(() => {
    const label = axis.current?.querySelector('text')
    if (!label) return
    const style = getComputedStyle(label)
    const drawnIn = style.fontSize ? `${style.fontWeight} ${style.fontSize} ${style.fontFamily}` : ''
    if (drawnIn && drawnIn !== font) setFont(drawnIn)
  })
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const rowsPort = view.ports.find(p => p.direction === 'in' && p.name === 'rows')
  const fields = new Map(recordFields(rowsPort?.value_type))
  const x = typeof view.inputs.x === 'string' ? view.inputs.x : undefined
  const max = view.readSetting('content.chart.max_lines')
  const series = (Array.isArray(view.inputs.y) ? view.inputs.y as string[] : []).slice(0, typeof max === 'number' ? max : 10)
  const labels = (view.inputs.label_keys ?? {}) as Record<string, string>
  const kind = view.inputs.kind === 'bar' || view.inputs.kind === 'area' ? view.inputs.kind : 'line'
  const range = view.readSetting('content.chart.range')
  const xType = x ? fields.get(x) : undefined
  let points = records(view.values?.rows) ?? []
  if (xType?.kind === 'timestamp' && typeof range === 'string' && HOURS[range]) {
    const latest = Math.max(...points.map(p => p[x!] as number))
    points = points.filter(p => (p[x!] as number) >= latest - HOURS[range] * 3_600_000)
  }
  const say = sayFrom(view.word)
  // A date's month in words, the year (long only) a filled value.
  const month = (date: Date, short: boolean) => {
    const m = date.getUTCMonth()
    if (short) return say(`cas.content.month.${m + 1}`)
    return fill(say(`cas.chart.month_year.${m + 1}`), { year: date.getUTCFullYear() }, {})
      .map((part, i) => part.filled ? <span key={i} data-filled="">{part.text}</span> : part.text)
  }
  const name = (field: string) => { try { return labels[field] ? view.word(labels[field]) : words(field) } catch { return words(field) } }
  const legend = view.readSetting('content.chart.legend') !== false && series.length > 0
    ? <ul className="chart-legend" {...view.part('legend')}>{series.map((field, n) =>
      <li key={field}><span className="chart-swatch" style={{ background: colour(n) }} aria-hidden="true" />{name(field)}</li>)}</ul> : undefined
  // No records: an empty plot at its set height, and the frame draws the capsule's empty state (src/capsule-state.ts); a
  // window with no points, or no series, says so in the plot.
  if (!records(view.values?.rows)?.length) return <div className="chart-space" {...view.part('chart')} style={{ minHeight: set }} />
  if (!x || !series.length || !points.length) {
    let empty: string
    try { empty = view.word('cas.state.empty') } catch { empty = said('cas.state.empty') }
    return <div className="chart-space" ref={box} {...view.part('chart')} style={{ minHeight: height }}>
      <p className="chart-empty" {...view.part('empty_state')}>{empty}</p></div>
  }
  const values = points.map(p => series.map(field => numeric(p[field], fields.get(field))))
  const all = values.flat().filter((n): n is number => n !== undefined)
  let lo = Math.min(...all), hi = Math.max(...all)
  if (range !== 'fit' || kind === 'bar') { lo = Math.min(0, lo); hi = Math.max(0, hi) }
  // The first series' value type: a percent unit is written after each y axis number, as the values themselves show it,
  // and a duration's axis steps in whole minutes or hours, labelled as the values are written (clockTime): 30:00,
  // 1:00:00, so an hour on the axis never reads like a minute beside a value.
  const unitOf = fields.get(series[0]) as ValueType | undefined
  const timed = unitOf?.kind === 'duration'
  const steps = timed ? timeTicks(lo, hi) : ticks(lo, hi)
  const yText = (step: number): Part[] => timed ? [{ text: clockTime(step) }]
    : [...compact(step, say), ...unitOf?.unit === 'percent' ? [{ text: '%' }] : []]
  lo = Math.min(lo, steps[0]); hi = Math.max(hi, steps[steps.length - 1])
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const n = points.length, slot = n ? plotW / n : 0
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 64))))
  // FAIL-0124: a category label gets the room from its point to the next one labelled, less a gap; a name too wide for
  // it is fitted (fitLabel), and the plot leaves room below for a second line when any label needs one.
  const room = (kind === 'bar' ? slot : n > 1 ? plotW / (n - 1) : plotW) * every - 8
  const fitted = points.map((p, i) => {
    if (i % every !== 0 || xType?.kind === 'date' || xType?.kind === 'timestamp') return undefined
    const parts = shownParts(p[x], xType, say)
    return parts.some(part => part.word) ? undefined : fitLabel(parts.map(part => part.text).join(''), room, s => textWidth(s, font))
  })
  const below = fitted.some(f => f && f.lines.length > 1) ? 14 : 0
  const plotH = Math.max(0, height - PAD.top - PAD.bottom - below)
  // Bars sit in equal slots; lines and areas run edge to edge.
  const xAt = (i: number) => PAD.left + (kind === 'bar' ? slot * (i + 0.5) : n > 1 ? plotW * i / (n - 1) : plotW / 2)
  const yAt = (v: number) => PAD.top + plotH - (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * plotH
  const xLabel = (i: number, short = true) => {
    const v = points[i][x]
    if (xType?.kind === 'date' && typeof v === 'string') {
      const spanDays = (dateOf(points[n - 1][x] as string).getTime() - dateOf(points[0][x] as string).getTime()) / 86_400_000
      const monthly = spanDays > 60 && points.every(p => String(p[x]).endsWith('-01'))
      if (monthly || (short && spanDays > 60)) return { word: month(dateOf(v), short) }
      // A short label drops the year, the date's last part and the space before it.
      const parts = shownParts(v, xType, say)
      return { data: short && /^\d{4}$/.test(parts.at(-1)?.text ?? '') ? parts.slice(0, -2) : parts }
    }
    if (xType?.kind === 'timestamp' && typeof v === 'number') return { data: short ? [{ text: hours.format(new Date(v)) }] : shownParts(v, xType, say) }
    return { data: shownParts(v, xType, say) }
  }
  // An x label: a month in the table's words, or the point's own value marked as a filled value. Centred on its point,
  // except a line's or area's last, which sits on the plot's right edge and so ends there instead of running past it.
  const xText = (i: number, at: { x: number; y: number }) => {
    const label = xLabel(i), anchor = kind !== 'bar' && n > 1 && i === n - 1 ? 'end' : 'middle'
    const fit = fitted[i]
    if (fit && (fit.lines.length > 1 || fit.cut)) return <text key={i} x={at.x} y={at.y} textAnchor={anchor} data-filled="">
      {fit.cut && <title>{drawn(shownParts(points[i][x], xType, say))}</title>}
      {fit.lines.map((line, k) => <tspan key={k} x={at.x} dy={k ? '1.25em' : 0}>{line}</tspan>)}</text>
    return 'word' in label ? <text key={i} x={at.x} y={at.y} textAnchor={anchor}>{label.word}</text>
      : <text key={i} x={at.x} y={at.y} textAnchor={anchor} data-filled="">{drawn(label.data, true)}</text>
  }
  const tipLabel = (i: number) => { const label = xLabel(i, false); return 'word' in label ? label.word : <span data-filled="">{drawn(label.data)}</span> }
  const line = (s: number) => values.map((row, i) => row[s] === undefined ? undefined : `${xAt(i)},${yAt(row[s]!)}`)
    .filter(Boolean).join(' ')
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left
    const at = kind === 'bar' ? Math.floor((event.clientX - left - PAD.left) / slot)
      : Math.round((event.clientX - left - PAD.left) / (n > 1 ? plotW / (n - 1) : 1))
    setHover(at >= 0 && at < n ? at : undefined)
  }
  const crosshair = view.readSetting('content.chart.crosshair') !== false && hover !== undefined
  const barW = kind === 'bar' ? Math.max(2, Math.min(28, (slot * 0.72) / series.length)) : 0
  return <div className="chart-view">
    {legend}
    <div className="chart-space" ref={box} {...view.part('chart')} style={{ height }}>
      {width > 0 && <svg width={width} height={height} role="img" aria-label={fill(say('cas.chart.label'), { title: view.title, series: series.map(name).join(', '), x: name(x) }, {}).map(part => part.text).join('')}
        onPointerMove={view.readSetting('content.chart.crosshair') !== false ? move : undefined} onPointerLeave={() => setHover(undefined)}>
        <g className="chart-grid" {...view.part('grid')}>
          {steps.map(step => <line key={step} x1={PAD.left} x2={PAD.left + plotW} y1={yAt(step)} y2={yAt(step)} />)}
        </g>
        <g className="chart-axis" ref={axis} {...view.part('axis')}>
          {steps.map(step => <text key={step} x={PAD.left - 8} y={yAt(step)} dy="0.32em" textAnchor="end" data-filled="">{drawn(yText(step), true)}</text>)}
          {points.map((_, i) => i % every === 0 && xText(i, { x: xAt(i), y: PAD.top + plotH + 18 }))}
        </g>
        {series.map((field, s) => kind === 'bar'
          ? <g key={field} className="chart-bars" fill={colour(s)} {...view.part('series')}>
            {values.map((row, i) => row[s] === undefined ? null : <rect key={i} rx={2}
              x={xAt(i) - (barW * series.length) / 2 + barW * s + 1} width={Math.max(1, barW - 2)}
              y={Math.min(yAt(row[s]!), yAt(0))} height={Math.abs(yAt(row[s]!) - yAt(0))} />)}
          </g>
          : <g key={field} {...view.part('series')}>
            {kind === 'area' && <polygon className="chart-area" fill={colour(s)}
              points={`${xAt(0)},${yAt(Math.max(lo, 0))} ${line(s)} ${xAt(n - 1)},${yAt(Math.max(lo, 0))}`} />}
            <polyline className="chart-line" stroke={colour(s)} points={line(s)} />
          </g>)}
        {crosshair && <g className="chart-crosshair" {...view.part('crosshair')}>
          <line x1={xAt(hover!)} x2={xAt(hover!)} y1={PAD.top} y2={PAD.top + plotH} />
          {kind !== 'bar' && series.map((field, s) => values[hover!][s] === undefined ? null
            : <circle key={field} cx={xAt(hover!)} cy={yAt(values[hover!][s]!)} r={4} fill={colour(s)} />)}
        </g>}
      </svg>}
      {crosshair && <div className="chart-tip" aria-hidden="true" style={{ left: Math.min(xAt(hover!) + 12, Math.max(0, width - 200)) }}>
        <strong>{tipLabel(hover!)}</strong>
        {series.map((field, s) => <span key={field}><i style={{ background: colour(s) }} aria-hidden="true" />{name(field)}
          <b data-filled="">{drawn(shownParts(points[hover!][field], fields.get(field) ?? unitOf, say))}</b></span>)}
      </div>}
    </div>
  </div>
}
