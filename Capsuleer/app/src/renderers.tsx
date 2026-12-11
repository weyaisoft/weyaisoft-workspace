// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0033 IMP-0019
// trace: REQ-0029 ARC-0015 IMP-0015
// trace: REQ-0031 IMP-0016
// trace: REQ-0034 IMP-0020 TST-0018
// trace: REQ-0032 IMP-0018 TST-0016
// trace: REQ-0035 ARC-0016 IMP-0021
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// trace: REQ-0047 ARC-0022 IMP-0026
// trace: REQ-0048 REQ-0050
import { useState, type ComponentType, type ReactNode } from 'react'
import type { BoxOf } from './App'
import type { AppImage, Fields } from './image'
import type { Form } from './frame'
import { drawsBody, glyphFor, Icon } from './forms'
import { FoldToggle } from './fold'
import { SettingField, type BoundSetting } from './setting-field'
import { AppMap, MapDrives, MapTypes, type MapRow } from './app-map'
import { MapModes, type MapMode } from './map-canvas'
import { History } from './history'
import { ScriptTextView } from './script-text-view'
import { Launcher, Switcher, type AppTile } from './launcher'
import { Requests, type RequestsView } from './requests'
import { CommandLine } from './command'
import { ControlRenderer as ControlKinds, InputRenderer, type Act } from './interact'
import { Table } from './table'
import { TextBody } from './text-body'
import { Chart } from './chart'
import type { ValueType } from './content'
import { said } from './words'
import { failure } from './words'

// A renderer never receives the declaration's content.props. Only the contract reader can supply inputs.
export interface RendererView {
  title: string
  inputs: Readonly<Fields>
  hosts: Record<string, ReactNode>
  // The form it is drawn in (src/forms.tsx); Surface draws each form, so renderers stay the same in all of them.
  form: Form
  readSetting: (id: string) => unknown
  word: (key: string) => string
  op?: string
  ports: { name: string; direction: string; value_type?: ValueType }[]
  binding?: { kind: string; key: string }
  // Marks an element as one of the capsule's Design parts, so its design.parts styles reach it.
  part: (name: string) => { 'data-part': string; 'data-part-of': string }
  // Whether it is folded, and how to fold or unfold it: fold is there only when its behaviour.foldable resolves true.
  folded?: boolean
  fold?: () => void
  // A setting_field's bound setting, resolved by the engine (src/setting-field.tsx).
  setting?: BoundSetting
  // The capsule's status line text, when it declares a text output named status with a value and the setting is on
  // (src/status-line.ts). Surface draws it in full, compact and line; no other form shows it.
  status?: string
  // Its count badge's number, when it declares an int output named count with a value and its type has a count_badge
  // part (src/status-line.ts). Surface draws it in the heading, or beside the icon; plain draws no heading.
  count?: number
  // Its state other than ready and error (goal 21, src/capsule-state.ts): Surface draws Loading or Stale after the title
  // in a form with a heading, and an empty capsule's words in its body while state.show_empty is on.
  state?: 'loading' | 'empty' | 'stale'
  // The id the Loading or Stale word takes, which the capsule's frame names as its description.
  stateId?: string
  // Goal 28a: a version 2 table's, chart's or text's input port values, by port, as the engine read them from their
  // bindings (src/content.ts); undefined where a port has no value yet.
  values?: Readonly<Record<string, unknown>>
  // A table's row selection, raised as table.row_selected with the row's place in its rows list and its key text.
  select?: (row: number, key: string) => void
  // An app_map's rows: every capsule in the image, in tree order by its home, resolved by the engine (src/app-map.tsx).
  map?: readonly MapRow[]
  // An app_map's box map: a drawn capsule's box by the measure window.capsuleBoxes gives agents and layout.box reports
  // (goal 14), so the map and agents use the same coordinates.
  boxes?: BoxOf
  // An app_map's Locate (goal 23, src/locate.tsx): shows the capsule in the shell, or gives the reason it can't.
  locate?: (id: string) => string | undefined
  // A history's, command line's or script text's drawn image and locale, which its rollback panel reads capsule titles, setting labels and layers from
  // (src/rollback.tsx); an app_map's, which its canvas says its words in (src/map-canvas.tsx).
  world?: { image: AppImage; locale: string }
  // A control's or input's press, bound variable and input event (goal 28b, src/interact.tsx).
  act?: Act
  // A launcher's tiles: the store's apps, worked out by the engine from the image (goal 28f, src/launcher.tsx).
  apps?: readonly AppTile[]
  // A requests capsule's saves and notices, and closing the bar it opened in (issue #659, src/requests.tsx).
  requests?: RequestsView
  // REQ-0010 step 5: a panel of the Platform limits section, from the limits its setting fields are bound to
  // (src/platform-limits.ts limitHeading): its lead's text key, and the section it is or the tally it shows.
  limits?: { leadKey?: string; section?: string; tally?: { measured: number; source: number; unproven: number; world: number } }
}
export type Renderer = ComponentType<RendererView>

// The Design part each renderer's outer element is; the engine marks it.
export const outerParts: Record<string, string> = {
  app: 'page', app_map: 'frame', bar: 'bar', cell: 'cell', chart: 'frame', command: 'field', control: 'control', dock: 'frame', frame: 'frame',
  group: 'frame', history: 'frame', input: 'field', launcher: 'frame', keymap: 'sheet', logic_graph: 'frame', logic_node: 'node', menu: 'menu', page: 'page',
  requests: 'frame', script_text: 'frame', setting_field: 'field', shell: 'gap', tab: 'tab', table: 'frame', text: 'frame',
}
// A bar closed to a rail or a strip is drawn as that part instead.
export const outerPart = (renderer: string, form: string) =>
  renderer === 'bar' && (form === 'rail' || form === 'strip') ? form : outerParts[renderer]

// head and title name the heading's Design parts: the heading itself and the title text inside it. An icon draws only
// the capsule's icon, named by its title; the other forms draw the heading, and the body only where the form has one.
// A foldable capsule with a heading part (head, or a bar's bar_head) and a body, drawn in full, has a fold control (its
// type's fold_toggle part) in its heading; folded, it draws only the heading, in the same place. The control is named by
// part.fold_toggle in the locale's text table; a table without it draws no control rather than make a name up, and the
// fold action still works. data-folds marks such a heading, so the right-click menu (src/menu.tsx) offers Fold only
// where folding hides something.
// plain is frameless content: its heading stays in the DOM, hidden, as a hidden title's does.
function Surface({ view, head, title, brand, lead, glyph, aside, children }: { view: RendererView; head?: string; title?: string; brand?: boolean; lead?: string
  glyph?: boolean; aside?: ReactNode; children?: ReactNode }) {
  const badge = view.count !== undefined
    ? <span className="capsule-count-badge" {...view.part('count_badge')}>{view.count}</span> : undefined
  if (view.form === 'icon') return <><Icon name={view.readSetting('appearance.icon')} title={view.title} part={view.part('icon')} />{badge}</>
  const folds = head !== undefined && children !== undefined && view.form === 'full' && view.fold !== undefined
  const folded = folds && view.folded === true
  let name: string | undefined
  if (folds) try { name = view.word('part.fold_toggle') } catch { name = undefined }
  // The status line is the capsule's status_line part: plain text, announced as its status, and never a focus stop.
  const showsStatus = (view.form === 'full' || view.form === 'compact' || view.form === 'line') && view.status !== undefined
  const status = showsStatus ? <span className="capsule-status-line" role="status" aria-live="polite" tabIndex={-1}
    {...view.part('status_line')}>{view.status}</span> : undefined
  // line draws the status text where the title was, so the title is not drawn at all.
  const replacesTitle = view.form === 'line' && status !== undefined
  // Keep the heading in the DOM so the menu can still discover its fold action when the title is hidden.
  const hideTitle = (view.form === 'plain' || view.readSetting('appearance.show_title') === false) && !replacesTitle
  // The app's brand is the title of a bar whose document sets the bar renderer's about input (goal 2: CAS's header,
  // packages/cas/frame/header.json); the other bars keep their ordinary title text. It opens the About dialog capsule
  // (src/dialog.tsx).
  const word = (key: 'loading' | 'stale' | 'empty') => { try { return view.word(`cas.state.${key}`) } catch { return said(`cas.state.${key}`) } }
  const mark = (view.state === 'loading' || view.state === 'stale') && (view.form === 'full' || view.form === 'compact' || view.form === 'line')
    ? <span className="capsule-state" id={view.stateId} data-state-word="">{word(view.state)}</span> : undefined
  const empty = view.state === 'empty' && view.readSetting('state.show_empty') !== false && drawsBody(view.form) && !folded
    ? <p className="capsule-empty" data-empty="">{word('empty')}</p> : undefined
  const label = brand ? <button type="button" data-focus-stop="" data-about-brand=""
    aria-label={brandName(view.word, view.title)}
    style={{ font: 'inherit', color: 'inherit', background: 'none', border: 0, padding: 0, textAlign: 'inherit', cursor: 'pointer' }}
    onClick={event => event.currentTarget.dispatchEvent(new Event('capsule-about', { bubbles: true }))}>{view.title}</button> : view.title
  return <><header className="capsule-heading" hidden={hideTitle} style={hideTitle ? { display: 'none' } : undefined}
    {...(head && view.part(head))} {...(folds && { 'data-folds': '' })}>
    {glyph && typeof view.readSetting('appearance.icon') === 'string' && view.readSetting('appearance.icon') !== 'capsule' &&
      <svg className="capsule-glyph" viewBox="0 0 16 16" aria-hidden="true">{glyphFor(view.readSetting('appearance.icon') as string)}</svg>}
    {replacesTitle ? status : title ? <span {...view.part(title)}>{label}</span> : label}
    {mark}{badge}{aside}
    {name !== undefined && <FoldToggle name={name} folded={folded} toggle={view.fold!} part={view.part('fold_toggle')} />}
    {lead !== undefined && <p className="capsule-lead">{lead}</p>}
  </header>{view.form === 'compact' && status}{drawsBody(view.form) && !folded && children}{empty}{view.form === 'full' && status}</>
}
// The brand's accessible name: cas.about.open_named with {name} as its visible title, so the name holds what it shows; a
// table without that word, or one that leaves out {name}, names it by its title alone (BRN-0124: no word written here).
function brandName(word: (key: string) => string, title: string): string {
  let template: string | undefined
  try { template = word('cas.about.open_named') } catch { template = undefined }
  return template?.includes('{name}') ? template.replaceAll('{name}', () => title) : title
}
function AppRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.contents}</Surface> }
// A page's lead_key (issue #659) is a line under its title saying what the page is for.
function PageRenderer(v: RendererView) {
  const lead = typeof v.inputs.lead_key === 'string' ? v.inputs.lead_key : undefined
  return <Surface view={v} lead={lead !== undefined ? v.word(lead) : undefined}>{v.hosts.main}</Surface>
}
// A shell draws nothing of its own: the frame draws its contents in the app that is open (App.tsx scene).
function ShellRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.contents}</Surface> }
function BarRenderer(v: RendererView) {
  return <Surface view={v} head="bar_head" title="bar_name" brand={v.inputs.about === true}>{v.hosts.body}</Surface>
}
// REQ-0010 step 5: a panel of the Platform limits section draws its help as a lead line beside or under its title, and
// the section's whole panel adds how many of its limits are measured, from a source and unproven, and how many this world
// set. The marks are the section's own (data-limits), so the look keys on them and on no capsule id.
const TALLY = ['measured', 'source', 'unproven', 'world'] as const
function FrameRenderer(v: RendererView) {
  const limits = v.limits
  if (!limits) return <Surface view={v} head="head" title="title">{v.hosts.children}</Surface>
  const lead = limits.leadKey === undefined ? undefined : v.word(limits.leadKey)
  const tally = limits.tally
  const aside = <>{tally && <span className="limit-tally" role="group" aria-label={v.word('cas.limit.tally')}>
    {TALLY.filter(kind => kind !== 'source' || tally.source > 0).map(kind => <span key={kind} data-tally={kind}><i aria-hidden="true" />
      {v.word(`cas.limit.tally.${kind}`).split('{count}').flatMap((part, at) => at ? [<b key={at} data-filled="">{tally[kind]}</b>, part] : [part])}</span>)}</span>}
    <span hidden data-limits={limits.section ?? 'panel'} /></>
  return <Surface view={v} head="head" title="title" lead={lead} aside={aside}>{v.hosts.children}</Surface>
}
function GroupRenderer(v: RendererView) { return <Surface view={v} head="head" title="title">{v.hosts.members}</Surface> }
function DockRenderer(v: RendererView) { return <Surface view={v} head="head" title="title">{v.hosts.tabs}</Surface> }
// A control draws as its kind (src/interact.tsx); closed to an icon it draws only its icon.
function ControlRenderer(v: RendererView) { return v.form === 'icon' ? <Surface view={v} title="label" /> : <ControlKinds {...v} /> }
// A tab draws its icon before its label when its appearance.icon names one (issue #659: the side bar's page tabs).
function TabRenderer(v: RendererView) { return <Surface view={v} title="label" glyph /> }
// The title, then the body_key text with each {placeholder} filled from its input port, blank lines splitting paragraphs.
function TextRenderer(v: RendererView) {
  const key = typeof v.inputs.body_key === 'string' ? v.inputs.body_key : undefined
  return <Surface view={v} head="head" title="title">{key !== undefined ? <TextBody view={v} body={v.word(key)} /> : undefined}</Surface>
}
function CellRenderer(v: RendererView) { return <Surface view={v} /> }
// The capsule's title, then its setting's label, value, provenance, reset and refusal (src/setting-field.tsx).
function SettingFieldRenderer(v: RendererView) { return v.form === 'control' ? <SettingField {...v} /> : <><Surface view={v} /><SettingField {...v} /></> }
// The rows bound to its rows port, with its columns, sort, paging, pinning and row selection (src/table.tsx).
function TableRenderer(v: RendererView) {
  return <Surface view={v} head="head" title="title">{v.hosts.toolbar}{v.hosts.filters}<Table view={v} /></Surface>
}
// The series of the records bound to its rows port, drawn as lines, bars or areas (src/chart.tsx).
function ChartRenderer(v: RendererView) {
  const height = v.readSetting('content.chart.height')
  if (height !== undefined && (typeof height !== 'number' || !Number.isFinite(height))) throw failure('cas.chart.height')
  return <Surface view={v} head="head" title="title">{v.hosts.toolbar}<Chart view={v} height={height} /></Surface>
}
function LogicGraphRenderer(v: RendererView) { return <Surface view={v} head="head" title="title">{v.hosts.nodes}{v.hosts.steps}</Surface> }
function LogicNodeRenderer(v: RendererView) {
  return <Surface view={v} title="label">{v.op && <code>{v.op}</code>}<div className="node-ports">{v.ports.map(p => <code key={`${p.direction}/${p.name}`} {...v.part('port')}>{p.name}</code>)}</div></Surface>
}
function MenuRenderer(v: RendererView) {
  const menu = v.readSetting('content.menu.items') as { items?: { label_key?: string; kind: string }[] } | undefined
  return <Surface view={v}><ul>{menu?.items?.filter(i => i.label_key).map((item, n) => <li key={n} {...v.part('item')}>{v.word(item.label_key!)}</li>)}</ul></Surface>
}
function KeymapRenderer(v: RendererView) { return <Surface view={v} /> }
// An app_map draws the capsule tree, or with its view input types the capability matrix (goal 16). The tree's map has a
// Structure | Canvas switch beside its title (IMP-0012, src/map-canvas.tsx); which one shows is not saved.
function AppMapRenderer(v: RendererView) {
  const [mode, setMode] = useState<MapMode>('structure')
  const tree = v.inputs.view !== 'types' && v.inputs.view !== 'drives'
  return <Surface view={v} head="head" title="title" aside={tree && v.world ? <MapModes view={v} mode={mode} choose={setMode} /> : undefined}>
    {v.inputs.view === 'types' ? <MapTypes view={v} /> : v.inputs.view === 'drives' ? <MapDrives view={v} /> : <AppMap view={v} mode={mode} />}</Surface>
}
// The store's saved change sets, newest first (src/history.tsx).
function HistoryRenderer(v: RendererView) { return <Surface view={v} head="head" title="title"><History view={v} /></Surface> }
// Any script in the image as text, edited and saved as its capsules (BRN-0111, src/script-text-view.tsx).
function ScriptTextRenderer(v: RendererView) { return <Surface view={v} head="head" title="title"><ScriptTextView view={v} /></Surface> }
// The store's apps as tiles; choosing one opens it (goal 28f, src/launcher.tsx).
// Compact, it is the app switcher: a button naming the app that is open, with a menu of the apps (issue #659).
function LauncherRenderer(v: RendererView) {
  return v.form === 'compact' ? <Switcher view={v} /> : <Surface view={v} head="head" title="title"><Launcher view={v} /></Surface>
}
// What waits for the person in the app that is open (issue #659, src/requests.tsx); as an icon, its mark and how many.
function RequestsRenderer(v: RendererView) { return <Requests view={v} /> }
// A labelled field whose text, on Enter, runs as one strict command (src/command.tsx); its title is the field's label.
function CommandRenderer(v: RendererView) { return <CommandLine view={v} /> }

// This is the actual registry the engine uses, and the build checks it against both catalogue tables.
export const renderers: Record<string, Renderer> = {
  app: AppRenderer, app_map: AppMapRenderer, bar: BarRenderer, cell: CellRenderer, chart: ChartRenderer, command: CommandRenderer, control: ControlRenderer,
  dock: DockRenderer, frame: FrameRenderer, group: GroupRenderer, history: HistoryRenderer, input: InputRenderer, keymap: KeymapRenderer, launcher: LauncherRenderer,
  logic_graph: LogicGraphRenderer, logic_node: LogicNodeRenderer, menu: MenuRenderer, page: PageRenderer, requests: RequestsRenderer,
  script_text: ScriptTextRenderer, setting_field: SettingFieldRenderer, shell: ShellRenderer, tab: TabRenderer, table: TableRenderer, text: TextRenderer,
}
