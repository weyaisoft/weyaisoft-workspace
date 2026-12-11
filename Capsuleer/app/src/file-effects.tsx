// trace: BRN-0011 BRN-0012 BRN-0013 BRN-0016 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0035 BRN-0038 BRN-0041 REQ-0041 REQ-0048
// Goal 28e (BRN-0041): the files handler. An app reaches the person's files only through the file effects its scripts
// declare, and only a file the person picks:
// - open_file shows the browser's file picker (the File System Access API's showOpenFilePicker in Chromium, else a file
//   input). The pick grants this one read: the app reads the file as text (UTF-8, else Windows-1252), keeps its content once by its SHA-256
//   in the store's file storage, and raises file.opened with a handle (name, type, size, hash) and the content given to
//   the runs, which read it only through csv_read. Picking nothing reads nothing.
// - save_file is an outside action previewed before it commits, on the same path as a command's effects (goal 25c): the
//   run's content is kept by hash and the save waits in the store as the profile's request, so it outlasts a reload and a
//   restart. The preview (the cas.file_save dialog capsule, issue 752) shows the file's name, size and first rows; Approve
//   settles the request done, then offers Choose where to save, whose own press opens the save picker (showSaveFilePicker,
//   else a download) and writes the file; Deny, Escape or the dialog's close button settle it refused. A command line's
//   Approve of the same request hands it here unsettled, and it goes the same way.
// - BRN-0141, folders: open_folder shows the browser's folder picker (showDirectoryPicker, Chromium) for a group capsule.
//   The pick grants that one folder to that capsule while the page is open, held here and nowhere else, never stored:
//   the app lists the files directly in it and raises folder.listed naming the capsule; list_folder lists them again.
//   read_folder_file reads one of those files by its plain name (no path: nothing in a folder inside it, nothing above it)
//   and goes on as open_file's pick does. save_to_folder waits as a request with a preview of what is written, where, and
//   whether it replaces a file there; Approve asks the browser to let the app change that folder (its own prompt, in the
//   press), settles the request done and writes the file there.
// Without a store (a page opened with no store address), requests and content last as long as the page.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import type { Screen } from './dialog'
import { loadEffectRequests, putFile, readFile, requestEffects, settleRequest, type EffectRequest, type StoreAddress } from './store'
import { failure, fill, said } from './words'

export interface FileHandle { name: string; type: string; size: number; hash: string }
type Word = (key: string) => string

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
export const contentHash = async (text: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
// A failed save's reason within `most` UTF-8 bytes, the world's data.text_bytes, which the run-time error reason names
// (survey D12, issue 985): one longer is cut at a character's edge and says so (REQ-0010 point 4).
export function reasonOf(reason: string, most: number) {
  if (new TextEncoder().encode(reason).length <= most) return reason
  const note = ` … (cut at ${most} bytes)`
  return bytesOf(reason, Math.max(0, most - new TextEncoder().encode(note).length)) + note
}
// Text cut to a number of UTF-8 bytes at a character's edge.
function bytesOf(text: string, max: number) {
  let out = ''
  for (const ch of text) { if (new TextEncoder().encode(out + ch).length > max) break; out += ch }
  return out
}
// A picked file's bytes as text: UTF-8 when they are strictly that, else Windows-1252 (a UK bank's export writes £ as
// the byte A3), which any bytes decode as, so a file holding control characters other than tab and line ends is no text
// and undefined. The text is what is kept and hashed, as csv_read reads it.
export function textOf(bytes: ArrayBuffer): string | undefined {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { /* not UTF-8 */ }
  const text = new TextDecoder('').decode(bytes)
  // eslint-disable-next-line no-control-regex
  return /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text) ? undefined : text
}
// A file handle as a request's or effect's port gives it, or undefined when it isn't one.
export function handleOf(value: unknown): FileHandle | undefined {
  const v = value as Partial<FileHandle> | null
  return v && typeof v === 'object' && typeof v.name === 'string' && typeof v.type === 'string' && Number.isSafeInteger(v.size)
    && typeof v.hash === 'string' && /^[0-9a-f]{64}$/.test(v.hash) ? v as FileHandle : undefined
}

// open_file's accept (".csv,text/csv") as the picker's types: its media types, each offering its extensions.
function pickerTypes(accept: string) {
  const parts = accept.split(',').map(p => p.trim()).filter(Boolean)
  const extensions = parts.filter(p => /^\.[A-Za-z0-9]+$/.test(p)), types = parts.filter(p => p.includes('/'))
  if (!extensions.length && !types.length) return undefined
  return [{ description: extensions.join(', ') || types.join(', '), accept: Object.fromEntries((types.length ? types : ['application/octet-stream']).map(t => [t, extensions])) }]
}
interface Writable { write(data: Blob): Promise<void>; close(): Promise<void> }
// A folder the person picked, as Chromium's File System Access API gives it (FileSystemDirectoryHandle).
export interface FolderHandle {
  name: string
  values(): AsyncIterable<{ kind: 'file' | 'directory'; name: string; getFile?(): Promise<File> }>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{ getFile(): Promise<File>; createWritable(): Promise<Writable> }>
  requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
}
interface Pickers {
  showDirectoryPicker?(options: unknown): Promise<FolderHandle>
  showOpenFilePicker?(options: unknown): Promise<{ getFile(): Promise<File> }[]>
  showSaveFilePicker?(options: unknown): Promise<{ name: string; createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>
    getFile?(): Promise<File>; remove?(): Promise<void> }>
}
const aborted = (error: unknown) => (error as { name?: string })?.name === 'AbortError'

// The file the person picks, or undefined when they pick none. It must start in the gesture that asked (the press whose
// run took open_file), so it calls the picker before anything else waits.
export function pickFile(accept: string): Promise<File | undefined> {
  const pickers = window as unknown as Pickers
  if (typeof pickers.showOpenFilePicker === 'function') {
    return pickers.showOpenFilePicker({ multiple: false, types: pickerTypes(accept) })
      .then(([handle]) => handle?.getFile(), error => { if (aborted(error)) return undefined; throw error })
  }
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.hidden = true
    const done = (file?: File) => { input.remove(); resolve(file) }
    input.addEventListener('change', () => done(input.files?.[0]), { once: true })
    input.addEventListener('cancel', () => done(), { once: true })
    document.body.append(input)
    input.click()
  })
}
// A name that is one file directly in a folder: not empty, not . or .., and no path separator or NUL, so it can reach
// nothing in a folder inside it or above it. The browser refuses such names too; this says so before asking.
export const plainName = (name: string) => name.length > 0 && name !== '.' && name !== '..' && !/[/\\\0]/.test(name)
// The folder the person picks, or undefined when they pick none; read access only (write is asked at a save's Approve).
export function pickFolder(): Promise<FolderHandle | undefined> {
  const pickers = window as unknown as Pickers
  if (typeof pickers.showDirectoryPicker !== 'function') return Promise.reject(failure('cas.files.no_folder_picker'))
  return pickers.showDirectoryPicker({ mode: 'read' }).catch(error => { if (aborted(error)) return undefined; throw error })
}
// The files directly in a folder, by name, the first `most` (the world's data.folder_files): name, type and size; folders
// in it are left out. `cut` says the folder held more, so the listing is reported as part of it, never cut silently.
export async function listFolder(folder: FolderHandle, most: number) {
  const files: { name: string; type: string; size: number }[] = []
  for await (const entry of folder.values()) {
    if (entry.kind !== 'file' || !entry.getFile) continue
    const file = await entry.getFile()
    files.push({ name: bytesOf(entry.name, 255), type: bytesOf(file.type, 255), size: file.size })
  }
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  return { files: files.slice(0, most), cut: files.length > most }
}

// The file the person picks to save to, as what writes text to it, or discards it when nothing will be: undefined when
// they pick none. Nothing is written until write is called. Without the save picker the browser downloads it, where the
// browser's own download setting decides (it asks, or saves to the downloads folder).
export interface SaveTarget { write(text: string): Promise<void>; discard(): Promise<void> }
export async function chooseSaveFile(name: string, type: string): Promise<SaveTarget | undefined> {
  const pickers = window as unknown as Pickers
  const blob = (text: string) => new Blob([text], { type: type || 'text/plain' })
  if (typeof pickers.showSaveFilePicker === 'function') {
    let handle: Awaited<ReturnType<NonNullable<Pickers['showSaveFilePicker']>>>
    try { handle = await pickers.showSaveFilePicker({ suggestedName: name, types: pickerTypes(`${name.match(/\.[A-Za-z0-9]+$/)?.[0] ?? ''},${type}`) }) }
    catch (error) { if (aborted(error)) return undefined; throw error }
    return {
      async write(text) {
        const writable = await handle.createWritable()
        await writable.write(blob(text))
        await writable.close()
      },
      // The picker makes the chosen file, empty (and empties one that was there), before anything is written; when nothing
      // will be, an empty one is removed where the browser can (FileSystemHandle.remove, Chromium), else it stays.
      async discard() {
        try { if (handle.remove && (await handle.getFile?.())?.size === 0) await handle.remove() } catch { /* it stays */ }
      },
    }
  }
  return { discard: async () => {}, write: async text => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob(text))
    link.download = name
    link.hidden = true
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 0)
  } }
}

// RFC 4180 rows of CSV text, for the preview.
export function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

// A save waiting for the person: the request, its file and the content when read; a save into a granted folder names
// that folder's group capsule, and whether a file of its name is there already.
interface Pending { request: EffectRequest; file: FileHandle; content?: string; problem?: string; folder?: string; replaces?: boolean }
// A save approved (its request settled done) and waiting for the person to choose where to save it.
interface Ready { request: number; file: FileHandle; text: string; address?: StoreAddress }
const SAVES = ['save_file', 'save_to_folder']
const PREVIEW_ROWS = 5
// The preview table's columns (cas.file_save.rows): a file with more says how many more.
const PREVIEW_COLUMNS = Array.from({ length: 32 }, (_, n) => `c${String(n + 1).padStart(2, '0')}`)

export interface FileEffects {
  // Takes a files-handler effect; says what it couldn't do through notice.
  take(effect: HandedEffect): void
  // The save the cas.file_save dialog shows while any waits (src/dialog-screens.tsx): the oldest approved one, else the
  // oldest awaiting approval. dismiss is its close button and Escape: an awaiting save is denied, an approved one ends as
  // one whose picker was cancelled.
  save?: { screen: Screen; dismiss: () => void }
  // How many saves wait for approval and how many for a place, for a requests capsule's count (issue #659).
  waiting: number
  approved: number
}
// changed is told once a save has settled, so another list of the profile's requests (the command line's) reads again.
// limit gives the world's value of a platform limit (image.ts worldLimit): data.file_bytes bounds a file opened,
// data.folder_files a folder's listing (REQ-0010 step 4), data.text_bytes a failed save's reason (issue 985).
export function useFileEffects(runtime: BarRuntime | undefined, address: StoreAddress | undefined, word: Word,
  notice: (text: string) => void, changed?: () => void, limit: (id: string) => number = () => Infinity): FileEffects {
  const [pending, setPending] = useState<Pending[]>([])
  const [busy, setBusy] = useState<number>()
  const [ready, setReadyState] = useState<Ready[]>([])
  const readyNow = useRef<Ready[]>([])
  const setReady = (change: (given: Ready[]) => Ready[]) => { readyNow.current = change(readyNow.current); setReadyState(readyNow.current) }
  // Content this page holds by hash: what it read or a run wrote, and, without a store, every request it made.
  const contents = useRef(new Map<string, string>())
  const local = useRef<{ next: number; requests: EffectRequest[] }>({ next: 1, requests: [] })
  // BRN-0141: the folders the person granted, by the group capsule each was picked for; gone when the page goes.
  const grants = useRef(new Map<string, FolderHandle>())
  const now = useRef({ runtime, address, word, notice, changed, limit })
  now.current = { runtime, address, word, notice, changed, limit }

  // The profile's saves awaiting approval, read again after each change; each one's content is read once, by its hash.
  const reread = useCallback(async () => {
    const { address } = now.current
    let requests: EffectRequest[]
    try { requests = address ? await loadEffectRequests(address, Date.now()) : local.current.requests }
    catch (error) { now.current.notice(`${now.current.word('cas.files.unread')} ${(error as Error).message}`); return }
    const waiting = requests.filter(r => SAVES.includes(r.effect) && r.state === 'awaiting')
    const next: Pending[] = []
    for (const request of waiting) {
      const file = handleOf(request.ports.file)
      if (!file) continue
      const folder = request.effect === 'save_to_folder' ? request.ports.folder : undefined
      if (request.effect === 'save_to_folder' && typeof folder !== 'string') continue
      const granted = typeof folder === 'string' ? grants.current.get(folder) : undefined
      let replaces: boolean | undefined
      if (granted && plainName(file.name)) { try { await granted.getFileHandle(file.name); replaces = true } catch { replaces = false } }
      let content = contents.current.get(file.hash), problem: string | undefined
      if (content === undefined && address) {
        try { content = await readFile(address, file.hash); if (content !== undefined) contents.current.set(file.hash, content) }
        catch (error) { problem = (error as Error).message }
      }
      if (typeof folder === 'string' && !granted && !problem) problem = now.current.word('cas.files.folder_gone')
      next.push({ request, file, content, folder: typeof folder === 'string' ? folder : undefined, replaces,
        problem: problem ?? (content === undefined ? now.current.word('cas.files.missing') : undefined) })
    }
    setPending(next)
  }, [])
  useEffect(() => { void reread() }, [address?.store, address?.db, address?.profile])
  // A request expires in the store at its expiry; it is read again then, so it leaves the list.
  useEffect(() => {
    const next = Math.min(...pending.map(p => p.request.expires_ms))
    if (!Number.isFinite(next)) return
    const wait = setTimeout(() => void reread(), Math.max(0, next - Date.now()) + 50)
    return () => clearTimeout(wait)
  }, [pending])

  const opened = async (capsule: string, file: File) => {
    const { word, notice, address } = now.current
    const most = now.current.limit('data.file_bytes')
    if (file.size > most) { notice(`${fill(word('cas.files.too_big'), { bytes: most })} ${file.name}`); return }
    const text = textOf(await file.arrayBuffer())
    if (text === undefined) { notice(`${word('cas.files.not_text')} ${file.name}`); return }
    const hash = await contentHash(text)
    // The store keeps the content by its hash; without one the page holds it.
    if (address) {
      try {
        const kept = await putFile(address, text)
        if (kept.hash !== hash) throw failure('cas.files.other_hash')
      } catch (error) { notice(`${word('cas.files.not_kept')} ${(error as Error).message}`); return }
    }
    contents.current.set(hash, text)
    const handle: FileHandle = { name: bytesOf(file.name, 255), type: bytesOf(file.type, 255), size: new TextEncoder().encode(text).length, hash }
    if (!now.current.runtime?.raise?.('file.opened', { capsule, file: handle }, true, [text]))
      notice(`${word('cas.files.no_session')} ${file.name}`)
  }

  // A run's save: its content kept by hash, then the save kept as a request awaiting approval; folder names the granted
  // folder's group capsule for a save into it.
  const request = async (file: FileHandle, text: string, folder?: string) => {
    const { address, word, notice } = now.current
    const effect = folder === undefined ? 'save_file' : 'save_to_folder'
    const ports: Record<string, string | FileHandle> = folder === undefined ? { file } : { folder, file }
    try {
      if (address) {
        const kept = await putFile(address, text)
        if (kept.hash !== file.hash) throw failure('cas.files.other_hash')
        await requestEffects(address, [{ effect, ports }])
      } else {
        const id = local.current.next++, made = Date.now()
        local.current.requests.push({ id, revision: 0, effect, ports: { ...ports, file: { ...file } }, state: 'awaiting',
          made_ms: made, expires_ms: made + 3_600_000, ended_ms: 0, reason: '' })
      }
      contents.current.set(file.hash, text)
    } catch (error) { notice(`${word('cas.files.not_asked')} ${(error as Error).message}`); await reread(); return }
    await reread()
  }
  const settle = async (id: number, state: 'done' | 'refused' | 'failed', reason = '', address = now.current.address, keepalive = false) => {
    if (address) await settleRequest(address, id, state, reason, undefined, keepalive)
    else {
      const row = local.current.requests.find(r => r.id === id)
      if (!row || (row.state !== 'awaiting' && !(SAVES.includes(row.effect) && row.state === 'done' && state === 'failed'))) throw failure('cas.files.not_awaiting', { id })
      Object.assign(row, { state, reason, ended_ms: Date.now() })
    }
  }
  const notSaved = (error: unknown) => now.current.notice(`${now.current.word('cas.files.not_saved')} ${(error as Error).message}`)
  // Approves a save, from the panel or the command line. The request settles done first, so the store holds the approval
  // before the file is chosen: Chromium's save picker empties the chosen file before it returns (File System Access,
  // showSaveFilePicker step 7.7), so a request no longer awaiting (denied or expired elsewhere) must not reach it. Then
  // Choose where to save is offered: the picker needs a press's user activation (step 5), which the settling can outlast.
  const approveSave = async (requestId: number, file: FileHandle) => {
    const { word, notice, address } = now.current
    let text = contents.current.get(file.hash)
    if (text === undefined && address) { try { text = await readFile(address, file.hash) } catch { /* said below */ } }
    try {
      if (text === undefined) {
        notice(`${word('cas.files.missing_save')} ${file.name}`)
        try { await settle(requestId, 'failed', said('cas.files.reason.missing')) } catch { /* the notice says it wasn't saved */ }
        return
      }
      try { await settle(requestId, 'done') } catch (error) { notSaved(error); return }
      const item: Ready = { request: requestId, file, text, address }
      setReady(given => [...given, item])
    } finally { await reread(); now.current.changed?.() }
  }
  // Choose where to save's press: the picker opens first, inside the press, then the file is written. No choice, or a
  // choice or write that fails, turns the request failed, saying why.
  const choose = (item: Ready) => {
    const picked = chooseSaveFile(item.file.name, item.file.type)
    setReady(given => given.filter(r => r !== item))
    void (async () => {
      const { word, notice } = now.current
      const failed = async (reason: string) => { try { await settle(item.request, 'failed', reason, item.address) } catch { /* the notice says it wasn't saved */ } }
      const why = (error: unknown) => reasonOf((error as Error).message, now.current.limit('data.text_bytes')) || said('cas.files.reason.unwritten')
      try {
        let target: SaveTarget | undefined
        try { target = await picked } catch (error) { notSaved(error); await failed(why(error)); return }
        if (!target) { notice(word('cas.files.no_choice')); await failed(said('cas.files.reason.no_choice')); return }
        try { await target.write(item.text) } catch (error) {
          notSaved(error)
          await target.discard()
          await failed(why(error))
          return
        }
        notice(`${word('cas.files.saved')} ${item.file.name}`)
      } finally { now.current.changed?.() }
    })()
  }
  // BRN-0141: a save into a granted folder, approved. The browser is asked to let the app change that folder first, in the
  // press that approved it (requestPermission needs its user activation), so it is asked before anything waits. Then the
  // request settles done, so one denied or expired elsewhere writes nothing, and the file is written into the folder.
  const approveFolderSave = (requestId: number, folder: string, file: FileHandle) => {
    const granted = grants.current.get(folder)
    const asked = granted && plainName(file.name)
      ? granted.requestPermission?.({ mode: 'readwrite' }) ?? Promise.resolve<PermissionState>('granted')
      : undefined
    setBusy(requestId)
    void (async () => {
      const { word, notice, address } = now.current
      const failed = async (reason: string) => { try { await settle(requestId, 'failed', reason, address) } catch { /* the notice says it wasn't saved */ } }
      const why = (error: unknown) => reasonOf((error as Error).message, now.current.limit('data.text_bytes')) || said('cas.files.reason.unwritten')
      try {
        if (!granted || !asked) {
          const reason = said(granted ? 'cas.files.reason.not_a_name' : 'cas.files.reason.not_granted')
          notice(`${word('cas.files.not_saved')} ${reason}`)
          await failed(reason)
          return
        }
        let permission: PermissionState
        try { permission = await asked } catch (error) { notSaved(error); await failed(why(error)); return }
        if (permission !== 'granted') {
          notice(word('cas.files.folder_refused'))
          await failed(said('cas.files.reason.folder_refused'))
          return
        }
        let text = contents.current.get(file.hash)
        if (text === undefined && address) { try { text = await readFile(address, file.hash) } catch { /* said below */ } }
        if (text === undefined) { notice(`${word('cas.files.missing_save')} ${file.name}`); await failed(said('cas.files.reason.missing')); return }
        try { await settle(requestId, 'done', '', address) } catch (error) { notSaved(error); return }
        try {
          const writable = await (await granted.getFileHandle(file.name, { create: true })).createWritable()
          await writable.write(new Blob([text], { type: file.type || 'text/plain' }))
          await writable.close()
        } catch (error) { notSaved(error); await failed(why(error)); return }
        notice(`${word('cas.files.saved')} ${file.name} ${word('cas.files.in_folder')} ${granted.name}`)
      } finally { setBusy(undefined); await reread(); now.current.changed?.() }
    })()
  }
  // BRN-0141: lists a granted folder's files into the scripts that start on folder.listed.
  const listed = async (folder: string, granted: FolderHandle) => {
    const { word, notice } = now.current
    const most = now.current.limit('data.folder_files')
    let files: Awaited<ReturnType<typeof listFolder>>['files'], cut: boolean
    try { ({ files, cut } = await listFolder(granted, most)) } catch (error) { notice(`${word('cas.files.not_listed')} ${(error as Error).message}`); return }
    if (cut) notice(`${fill(word('cas.files.listed_part'), { most })} ${granted.name}`)
    if (!now.current.runtime?.raise?.('folder.listed', { capsule: folder, name: bytesOf(granted.name, 255), files }, true))
      notice(`${word('cas.files.no_session_folder')} ${granted.name}`)
  }

  // A save approved and never chosen ends as one whose picker was cancelled: when the page goes away, or this does.
  useEffect(() => {
    const leaving = () => {
      for (const item of readyNow.current) settle(item.request, 'failed', said('cas.files.reason.no_choice'), item.address, true).catch(() => {})
      readyNow.current = []
    }
    window.addEventListener('pagehide', leaving)
    return () => { window.removeEventListener('pagehide', leaving); leaving() }
  }, [])

  const take = (effect: HandedEffect) => {
    const { word, notice } = now.current
    const known = (port: string) => { const given = effect.ports[port]; return given?.state === 'known' ? given.value : undefined }
    if (effect.action === 'open_file') {
      const capsule = known('capsule'), accept = known('accept')
      if (typeof capsule !== 'string' || typeof accept !== 'string') { notice(`${word('cas.effect.no_value')} ${effect.action}`); return }
      pickFile(accept).then(file => file && opened(capsule, file)).catch(error => notice(`${word('cas.files.not_opened')} ${(error as Error).message}`))
    } else if (effect.action === 'save_file') {
      const file = handleOf(known('file'))
      if (!file) { notice(`${word('cas.effect.no_value')} ${effect.action}`); return }
      if (effect.request !== undefined) { void approveSave(effect.request, file); return }
      const text = effect.files?.[file.hash] ?? contents.current.get(file.hash)
      if (text === undefined) { notice(`${word('cas.files.missing_save')} ${file.name}`); return }
      void request(file, text)
    } else if (['open_folder', 'list_folder', 'read_folder_file', 'save_to_folder'].includes(effect.action)) {
      // BRN-0141: every folder effect names the group capsule its folder is granted to.
      const folder = known('folder')
      const noValue = () => notice(`${word('cas.effect.no_value')} ${effect.action}`)
      if (typeof folder !== 'string') { noValue(); return }
      if (effect.action === 'open_folder') {
        pickFolder().then(granted => { if (granted) { grants.current.set(folder, granted); return listed(folder, granted) } })
          .catch(error => notice(`${word('cas.files.no_folder_pick')} ${(error as Error).message}`))
        return
      }
      if (effect.action === 'save_to_folder') {
        const file = handleOf(known('file'))
        if (!file) { noValue(); return }
        if (effect.request !== undefined) { approveFolderSave(effect.request, folder, file); return }
        const text = effect.files?.[file.hash] ?? contents.current.get(file.hash)
        if (text === undefined) { notice(`${word('cas.files.missing_save')} ${file.name}`); return }
        void request(file, text, folder)
        return
      }
      const granted = grants.current.get(folder)
      if (!granted) { notice(word('cas.files.no_grant')); return }
      if (effect.action === 'list_folder') { void listed(folder, granted); return }
      const capsule = known('capsule'), name = known('name')
      if (typeof capsule !== 'string' || typeof name !== 'string') { noValue(); return }
      if (!plainName(name)) { notice(`${word('cas.files.not_in_folder')} ${name}`); return }
      granted.getFileHandle(name).then(handle => handle.getFile()).then(file => opened(capsule, file),
        error => notice(`${word('cas.files.not_opened')} ${(error as Error).message}`))
    } else notice(`${word('cas.effect.cannot_run')} ${effect.action}`)
  }

  const deny = async (item: Pending) => {
    setBusy(item.request.id)
    try { await settle(item.request.id, 'refused') }
    catch (error) { now.current.notice(`${now.current.word('cas.files.unread')} ${(error as Error).message}`) }
    finally { setBusy(undefined); await reread(); now.current.changed?.() }
  }
  const approve = (item: Pending) => {
    if (item.folder !== undefined) { approveFolderSave(item.request.id, item.folder, item.file); return }
    setBusy(item.request.id)
    void approveSave(item.request.id, item.file).finally(() => setBusy(undefined))
  }

  // An approved save left without choosing a file: it ends as one whose picker was cancelled.
  const abandon = (item: Ready) => {
    setReady(given => given.filter(r => r !== item))
    void settle(item.request, 'failed', said('cas.files.reason.no_choice'), item.address).catch(() => {}).finally(() => now.current.changed?.())
  }

  // The save the dialog shows, with its preview: the file's first rows under its own first row's headings, in the preview
  // table's columns (cas.file_save.rows), and what it leaves out.
  const readyItem = ready[0]
  const pendingItem = readyItem ? undefined : pending.find(item => !ready.some(r => r.request === item.request.id))
  let save: FileEffects['save']
  if (readyItem || pendingItem) {
    const id = readyItem ? readyItem.request : pendingItem!.request.id
    const file = readyItem ? readyItem.file : pendingItem!.file
    const content = readyItem ? readyItem.text : pendingItem!.content
    const problem = readyItem ? undefined : pendingItem!.problem
    const folder = readyItem ? undefined : pendingItem!.folder
    const folderName = folder !== undefined ? grants.current.get(folder)?.name : undefined
    const [header, ...body] = content === undefined ? [] : csvRows(content)
    const shown = body.slice(0, PREVIEW_ROWS)
    const record = (cells: string[]) => Object.fromEntries(PREVIEW_COLUMNS.map((column, n) => [column, cells[n] ?? '']))
    const more = [body.length > shown.length ? `${body.length - shown.length} ${word('cas.files.more_rows')}` : '',
      (header?.length ?? 0) > PREVIEW_COLUMNS.length ? `${header!.length - PREVIEW_COLUMNS.length} ${word('cas.files.more_columns')}` : '']
      .filter(Boolean).join(', ')
    const blocked = busy === id || content === undefined || problem !== undefined
    const facts: Record<string, unknown> = {
      question: word(folder !== undefined ? 'cas.files.folder_save_title' : 'cas.files.save_title'), name: file.name,
      size: `${body.length} ${word(body.length === 1 ? 'cas.files.row' : 'cas.files.rows')}, ${file.size} ${word('cas.files.bytes')}`,
      where: folderName !== undefined ? fill(word('cas.files.into_folder'), { folder: folderName }) : undefined, has_where: folderName !== undefined,
      replaces: word('cas.files.replaces'), has_replaces: !readyItem && !!pendingItem!.replaces,
      problem, has_problem: problem !== undefined,
      rows: problem || !header ? [] : [header, ...shown].map(record), has_rows: !problem && !!header,
      more: more || undefined, has_more: !problem && more !== '',
      next: word(readyItem ? 'cas.files.choose_help' : folder !== undefined ? 'cas.files.folder_save_help' : 'cas.files.save_help'),
      approve: true, show_approve: !readyItem && folder === undefined, approve_folder: true, show_approve_folder: !readyItem && folder !== undefined,
      choose: true, show_choose: !!readyItem, deny: true, show_deny: !readyItem,
    }
    const screen: Screen = {
      facts: port => facts[port],
      controls: readyItem ? { choose: { press: () => choose(readyItem) } } : {
        approve: { press: () => approve(pendingItem!), disabled: blocked },
        approve_folder: { press: () => approve(pendingItem!), disabled: blocked },
        deny: { press: () => void deny(pendingItem!), disabled: busy === id },
      },
      focus: readyItem ? 'choose' : blocked ? 'deny' : folder !== undefined ? 'approve_folder' : 'approve',
      describe: ['size', 'where', 'replaces', 'problem', 'next'], busy: busy === id,
    }
    const dismiss = () => {
      if (busy === id) return
      if (readyItem) abandon(readyItem); else void deny(pendingItem!)
    }
    save = { screen, dismiss }
  }
  const approved = ready.length, waiting = pending.filter(item => !ready.some(r => r.request === item.request.id)).length
  return { take, save, waiting, approved }
}
