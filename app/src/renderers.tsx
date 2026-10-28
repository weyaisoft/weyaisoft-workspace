// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
import type { ComponentType, ReactNode } from 'react'
import type { Fields } from './image'

// A renderer never receives the declaration's content.props. Only the contract reader can supply inputs.
export interface RendererView {
  title: string
  inputs: Readonly<Fields>
  hosts: Record<string, ReactNode>
  compact: boolean
  readSetting: (id: string) => unknown
  word: (key: string) => string
  op?: string
  ports: { name: string; direction: string }[]
  binding?: { kind: string; key: string }
}
export type Renderer = ComponentType<RendererView>

function Surface({ view, children }: { view: RendererView; children?: ReactNode }) {
  return <><header className="capsule-heading">{view.title}</header>{!view.compact && children}</>
}
function AppRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.contents}</Surface> }
function PageRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.main}</Surface> }
function BarRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.body}</Surface> }
function FrameRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.children}</Surface> }
function GroupRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.members}</Surface> }
function DockRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.tabs}</Surface> }
function ControlRenderer(v: RendererView) { return <Surface view={v} /> }
function TabRenderer(v: RendererView) { return <Surface view={v} /> }
function TextRenderer(v: RendererView) { return <Surface view={v} /> }
function CellRenderer(v: RendererView) { return <Surface view={v} /> }
function SettingFieldRenderer(v: RendererView) { return <Surface view={v} /> }
function TableRenderer(v: RendererView) {
  return <Surface view={v}>{v.hosts.toolbar}{v.hosts.filters}</Surface>
}
function ChartRenderer(v: RendererView) {
  const height = v.readSetting('content.chart.height')
  if (height !== undefined && (typeof height !== 'number' || !Number.isFinite(height))) throw Error('Chart height must be a number.')
  return <Surface view={v}>{v.hosts.toolbar}<div className="chart-space" style={{ minHeight: height }} /></Surface>
}
function LogicGraphRenderer(v: RendererView) { return <Surface view={v}>{v.hosts.nodes}{v.hosts.steps}</Surface> }
function LogicNodeRenderer(v: RendererView) {
  return <Surface view={v}>{v.op && <code>{v.op}</code>}<div className="node-ports">{v.ports.map(p => <code key={`${p.direction}/${p.name}`}>{p.name}</code>)}</div></Surface>
}
function MenuRenderer(v: RendererView) {
  const menu = v.readSetting('content.menu.items') as { items?: { label_key?: string; kind: string }[] } | undefined
  return <Surface view={v}><ul>{menu?.items?.filter(i => i.label_key).map((item, n) => <li key={n}>{v.word(item.label_key!)}</li>)}</ul></Surface>
}
function KeymapRenderer(v: RendererView) { return <Surface view={v} /> }

// This is the actual registry the engine uses, and the build checks it against both catalogue tables.
export const renderers: Record<string, Renderer> = {
  app: AppRenderer, bar: BarRenderer, cell: CellRenderer, chart: ChartRenderer, control: ControlRenderer,
  dock: DockRenderer, frame: FrameRenderer, group: GroupRenderer, keymap: KeymapRenderer,
  logic_graph: LogicGraphRenderer, logic_node: LogicNodeRenderer, menu: MenuRenderer, page: PageRenderer,
  setting_field: SettingFieldRenderer, tab: TabRenderer, table: TableRenderer, text: TextRenderer,
}
