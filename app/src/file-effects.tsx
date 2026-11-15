// trace: BRN-0011 BRN-0012 BRN-0013 BRN-0016 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0035 BRN-0038 BRN-0041 REQ-0041 REQ-0048
// Goal 28e (BRN-0041): the files handler. An app reaches the person's files only through the file effects its scripts
// declare, and only a file the person picks:
// - open_file shows the browser's file picker (the File System Access API's showOpenFilePicker in Chromium, else a file
//   input). The pick grants this one read: the app reads the file as text (UTF-8, else Windows-1252), keeps its content once by its SHA-256
//   in the store's file storage, and raises file.opened with a handle (name, type, size, hash) and the content given to
//   the runs, which read it only through csv_read. Picking nothing reads nothing.
// - save_file is an outside action previewed before it commits, on the same path as a command's effects (goal 25c): the
//   run's content is kept by hash and the save waits in the store as the profile's request, so it outlasts a reload and a
//   restart. The preview shows the file's name, size and first rows; Approve settles the request done, then offers
//   Choose where to save, whose own press opens the save picker (showSaveFilePicker, else a download) and writes the file;
//   Deny settles it refused. A command line's Approve of the same request hands it here unsettled, and it goes the same way.
// - BRN-0141, folders: open_folder shows the browser's folder picker (showDirectoryPicker, Chromium) for a group capsule.
//   The pick grants that one folder to that capsule while the page is open, held here and nowhere else, never stored:
//   the app lists the files directly in it and raises folder.listed naming the capsule; list_folder lists them again.
//   read_folder_file reads one of those files by its plain name (no path: nothing in a folder inside it, nothing above it)
//   and goes on as open_file's pick does. save_to_folder waits as a request with a preview of what is written, where, and
//   whether it replaces a file there; Approve asks the browser to let the app change that folder (its own prompt, in the
//   press), settles the request done and writes the file there.
// Without a store (a page opened with no store address), requests and content last as long as the page.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import { loadEffectRequests, putFile, readFile, requestEffects, settleRequest, type EffectRequest, type StoreAddress } from './store'

// The most bytes a file holds: a file handle's size allows no more (core catalogue, file.opened).
export const MAX_FILE_BYTES = 1_048_576
export interface FileHandle { name: string; type: string; size: number; hash: string }
type Word = (key: string, fallback: string) => string

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
export const contentHash = async (text: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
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
// The most files folder.listed carries, the first by name (core catalogue).
export const MAX_FOLDER_FILES = 1000
// A name that is one file directly in a folder: not empty, not . or .., and no path separator or NUL, so it can reach
// nothing in a folder inside it or above it. The browser refuses such names too; this says so before asking.
export const plainName = (name: string) => name.length > 0 && name !== '.' && name !== '..' && !/[/\\\0]/.test(name)
// The folder the person picks, or undefined when they pick none; read access only (write is asked at a save's Approve).
export function pickFolder(): Promise<FolderHandle | undefined> {
  const pickers = window as unknown as Pickers
  if (typeof pickers.showDirectoryPicker !== 'function') return Promise.reject(Error('this browser can\'t grant a folder; open the app in Chrome or Edge'))
  return pickers.showDirectoryPicker({ mode: 'read' }).catch(error => { if (aborted(error)) return undefined; throw error })
}
// The files directly in a folder, by name, the first MAX_FOLDER_FILES: name, type and size; folders in it are left out.
export async function listFolder(folder: FolderHandle) {
  const files: { name: string; type: string; size: number }[] = []
  for await (const entry of folder.values()) {
    if (entry.kind !== 'file' || !entry.getFile) continue
    const file = await entry.getFile()
    files.push({ name: bytesOf(entry.name, 255), type: bytesOf(file.type, 255), size: file.size })
  }
  return files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).slice(0, MAX_FOLDER_FILES)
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

export interface FileEffects {
  // Takes a files-handler effect; says what it couldn't do through notice.
  take(effect: HandedEffect): void
  // The saves waiting for approval, each with its preview.
  panel: ReactNode
}
// changed is told once a save has settled, so another list of the profile's requests (the command line's) reads again.
export function useFileEffects(runtime: BarRuntime | undefined, address: StoreAddress | undefined, word: Word,
  notice: (text: string) => void, changed?: () => void): FileEffects {
  const [pending, setPending] = useState<Pending[]>([])
  const [busy, setBusy] = useState<number>()
  const [ready, setReadyState] = useState<Ready[]>([])
  const readyNow = useRef<Ready[]>([])
  const setReady = (change: (given: Ready[]) => Ready[]) => { readyNow.current = change(readyNow.current); setReadyState(readyNow.current) }
  const [focusOn, setFocusOn] = useState<number>()
  // A save this page's run just asked for: its preview opens above the page, so its Approve takes the focus (and so comes
  // into view) rather than leaving it on the control that asked, a page away.
  const [focusApprove, setFocusApprove] = useState(false)
  // Content this page holds by hash: what it read or a run wrote, and, without a store, every request it made.
  const contents = useRef(new Map<string, string>())
  const local = useRef<{ next: number; requests: EffectRequest[] }>({ next: 1, requests: [] })
  // BRN-0141: the folders the person granted, by the group capsule each was picked for; gone when the page goes.
  const grants = useRef(new Map<string, FolderHandle>())
  const now = useRef({ runtime, address, word, notice, changed })
  now.current = { runtime, address, word, notice, changed }

  // The profile's saves awaiting approval, read again after each change; each one's content is read once, by its hash.
  const reread = useCallback(async () => {
    const { address } = now.current
    let requests: EffectRequest[]
    try { requests = address ? await loadEffectRequests(address, Date.now()) : local.current.requests }
    catch (error) { now.current.notice(`${now.current.word('cas.files.unread', 'The saves waiting for you could not be read:')} ${(error as Error).message}`); return }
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
      if (typeof folder === 'string' && !granted && !problem) problem = now.current.word('cas.files.folder_gone', 'The folder isn\'t granted to this page any more, so it can only be denied; choose the folder again and save again.')
      next.push({ request, file, content, folder: typeof folder === 'string' ? folder : undefined, replaces,
        problem: problem ?? (content === undefined ? now.current.word('cas.files.missing', 'Its content is no longer kept, so it can only be denied.') : undefined) })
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
    if (file.size > MAX_FILE_BYTES) { notice(`${word('cas.files.too_big', 'That file is too big to open here; the most is 1 MB:')} ${file.name}`); return }
    const text = textOf(await file.arrayBuffer())
    if (text === undefined) { notice(`${word('cas.files.not_text', 'That file isn\'t text, so it wasn\'t opened:')} ${file.name}`); return }
    const hash = await contentHash(text)
    // The store keeps the content by its hash; without one the page holds it.
    if (address) {
      try {
        const kept = await putFile(address, text)
        if (kept.hash !== hash) throw Error('the store kept it under another hash')
      } catch (error) { notice(`${word('cas.files.not_kept', 'The file could not be kept, so it wasn\'t opened:')} ${(error as Error).message}`); return }
    }
    contents.current.set(hash, text)
    const handle: FileHandle = { name: bytesOf(file.name, 255), type: bytesOf(file.type, 255), size: new TextEncoder().encode(text).length, hash }
    if (!now.current.runtime?.raise?.('file.opened', { capsule, file: handle }, true, [text]))
      notice(`${word('cas.files.no_session', 'The app\'s logic isn\'t running, so the file wasn\'t opened:')} ${file.name}`)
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
        if (kept.hash !== file.hash) throw Error('the store kept it under another hash')
        await requestEffects(address, [{ effect, ports }])
      } else {
        const id = local.current.next++, made = Date.now()
        local.current.requests.push({ id, revision: 0, effect, ports: { ...ports, file: { ...file } }, state: 'awaiting',
          made_ms: made, expires_ms: made + 3_600_000, ended_ms: 0, reason: '' })
      }
      contents.current.set(file.hash, text)
    } catch (error) { notice(`${word('cas.files.not_asked', 'The save could not wait for your approval, so nothing was saved:')} ${(error as Error).message}`); await reread(); return }
    await reread()
    setFocusApprove(true)
  }
  const settle = async (id: number, state: 'done' | 'refused' | 'failed', reason = '', address = now.current.address, keepalive = false) => {
    if (address) await settleRequest(address, id, state, reason, undefined, keepalive)
    else {
      const row = local.current.requests.find(r => r.id === id)
      if (!row || (row.state !== 'awaiting' && !(SAVES.includes(row.effect) && row.state === 'done' && state === 'failed'))) throw Error(`Effect request ${id} is not awaiting.`)
      Object.assign(row, { state, reason, ended_ms: Date.now() })
    }
  }
  const notSaved = (error: unknown) => now.current.notice(`${now.current.word('cas.files.not_saved', 'Not saved:')} ${(error as Error).message}`)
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
        notice(`${word('cas.files.missing_save', 'Its content is no longer kept, so nothing was saved:')} ${file.name}`)
        try { await settle(requestId, 'failed', 'its content is no longer kept') } catch { /* the notice says it wasn't saved */ }
        return
      }
      try { await settle(requestId, 'done') } catch (error) { notSaved(error); return }
      const item: Ready = { request: requestId, file, text, address }
      setReady(given => [...given, item])
      setFocusOn(requestId)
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
      const why = (error: unknown) => (error as Error).message.slice(0, 200) || 'the file could not be written'
      try {
        let target: SaveTarget | undefined
        try { target = await picked } catch (error) { notSaved(error); await failed(why(error)); return }
        if (!target) { notice(word('cas.files.no_choice', 'Not saved: no file was chosen.')); await failed('no file was chosen'); return }
        try { await target.write(item.text) } catch (error) {
          notSaved(error)
          await target.discard()
          await failed(why(error))
          return
        }
        notice(`${word('cas.files.saved', 'Saved')} ${item.file.name}`)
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
      const why = (error: unknown) => (error as Error).message.slice(0, 200) || 'the file could not be written'
      try {
        if (!granted || !asked) {
          const reason = granted ? 'its name is not a file name in the folder' : 'the folder is no longer granted'
          notice(`${word('cas.files.not_saved', 'Not saved:')} ${reason}`)
          await failed(reason)
          return
        }
        let permission: PermissionState
        try { permission = await asked } catch (error) { notSaved(error); await failed(why(error)); return }
        if (permission !== 'granted') {
          notice(word('cas.files.folder_refused', 'Not saved: the browser wasn\'t allowed to change the folder.'))
          await failed('the browser was not allowed to change the folder')
          return
        }
        let text = contents.current.get(file.hash)
        if (text === undefined && address) { try { text = await readFile(address, file.hash) } catch { /* said below */ } }
        if (text === undefined) { notice(`${word('cas.files.missing_save', 'Its content is no longer kept, so nothing was saved:')} ${file.name}`); await failed('its content is no longer kept'); return }
        try { await settle(requestId, 'done', '', address) } catch (error) { notSaved(error); return }
        try {
          const writable = await (await granted.getFileHandle(file.name, { create: true })).createWritable()
          await writable.write(new Blob([text], { type: file.type || 'text/plain' }))
          await writable.close()
        } catch (error) { notSaved(error); await failed(why(error)); return }
        notice(`${word('cas.files.saved', 'Saved')} ${file.name} ${word('cas.files.in_folder', 'in')} ${granted.name}`)
      } finally { setBusy(undefined); await reread(); now.current.changed?.() }
    })()
  }
  // BRN-0141: lists a granted folder's files into the scripts that start on folder.listed.
  const listed = async (folder: string, granted: FolderHandle) => {
    const { word, notice } = now.current
    let files: Awaited<ReturnType<typeof listFolder>>
    try { files = await listFolder(granted) } catch (error) { notice(`${word('cas.files.not_listed', 'The folder\'s files couldn\'t be listed:')} ${(error as Error).message}`); return }
    if (!now.current.runtime?.raise?.('folder.listed', { capsule: folder, name: bytesOf(granted.name, 255), files }, true))
      notice(`${word('cas.files.no_session_folder', 'The app\'s logic isn\'t running, so the folder wasn\'t listed:')} ${granted.name}`)
  }

  // A save approved and never chosen ends as one whose picker was cancelled: when the page goes away, or this does.
  useEffect(() => {
    const leaving = () => {
      for (const item of readyNow.current) settle(item.request, 'failed', 'no file was chosen', item.address, true).catch(() => {})
      readyNow.current = []
    }
    window.addEventListener('pagehide', leaving)
    return () => { window.removeEventListener('pagehide', leaving); leaving() }
  }, [])
  useEffect(() => {
    if (focusOn === undefined) return
    document.getElementById(`file-save-${focusOn}-choose`)?.focus()
    setFocusOn(undefined)
  }, [focusOn, ready])
  useEffect(() => {
    if (!focusApprove) return
    const newest = Math.max(...pending.map(item => item.request.id))
    if (Number.isFinite(newest)) document.getElementById(`file-save-${newest}-approve`)?.focus()
    setFocusApprove(false)
  }, [focusApprove, pending])

  const take = (effect: HandedEffect) => {
    const { word, notice } = now.current
    const known = (port: string) => { const given = effect.ports[port]; return given?.state === 'known' ? given.value : undefined }
    if (effect.action === 'open_file') {
      const capsule = known('capsule'), accept = known('accept')
      if (typeof capsule !== 'string' || typeof accept !== 'string') { notice(`${word('cas.effect.no_value', 'This action was given nothing the app can use, so it hasn\'t run:')} ${effect.action}`); return }
      pickFile(accept).then(file => file && opened(capsule, file)).catch(error => notice(`${word('cas.files.not_opened', 'The file wasn\'t opened:')} ${(error as Error).message}`))
    } else if (effect.action === 'save_file') {
      const file = handleOf(known('file'))
      if (!file) { notice(`${word('cas.effect.no_value', 'This action was given nothing the app can use, so it hasn\'t run:')} ${effect.action}`); return }
      if (effect.request !== undefined) { void approveSave(effect.request, file); return }
      const text = effect.files?.[file.hash] ?? contents.current.get(file.hash)
      if (text === undefined) { notice(`${word('cas.files.missing_save', 'Its content is no longer kept, so nothing was saved:')} ${file.name}`); return }
      void request(file, text)
    } else if (['open_folder', 'list_folder', 'read_folder_file', 'save_to_folder'].includes(effect.action)) {
      // BRN-0141: every folder effect names the group capsule its folder is granted to.
      const folder = known('folder')
      const noValue = () => notice(`${word('cas.effect.no_value', 'This action was given nothing the app can use, so it hasn\'t run:')} ${effect.action}`)
      if (typeof folder !== 'string') { noValue(); return }
      if (effect.action === 'open_folder') {
        pickFolder().then(granted => { if (granted) { grants.current.set(folder, granted); return listed(folder, granted) } })
          .catch(error => notice(`${word('cas.files.no_folder_pick', 'No folder was granted:')} ${(error as Error).message}`))
        return
      }
      if (effect.action === 'save_to_folder') {
        const file = handleOf(known('file'))
        if (!file) { noValue(); return }
        if (effect.request !== undefined) { approveFolderSave(effect.request, folder, file); return }
        const text = effect.files?.[file.hash] ?? contents.current.get(file.hash)
        if (text === undefined) { notice(`${word('cas.files.missing_save', 'Its content is no longer kept, so nothing was saved:')} ${file.name}`); return }
        void request(file, text, folder)
        return
      }
      const granted = grants.current.get(folder)
      if (!granted) { notice(word('cas.files.no_grant', 'No folder is granted here yet; choose the folder first.')); return }
      if (effect.action === 'list_folder') { void listed(folder, granted); return }
      const capsule = known('capsule'), name = known('name')
      if (typeof capsule !== 'string' || typeof name !== 'string') { noValue(); return }
      if (!plainName(name)) { notice(`${word('cas.files.not_in_folder', 'That isn\'t a file in the folder, so it wasn\'t opened:')} ${name}`); return }
      granted.getFileHandle(name).then(handle => handle.getFile()).then(file => opened(capsule, file),
        error => notice(`${word('cas.files.not_opened', 'The file wasn\'t opened:')} ${(error as Error).message}`))
    } else notice(`${word('cas.effect.cannot_run', 'The app can\'t run this action:')} ${effect.action}`)
  }

  const deny = async (item: Pending) => {
    setBusy(item.request.id)
    try { await settle(item.request.id, 'refused') }
    catch (error) { now.current.notice(`${now.current.word('cas.files.unread', 'The saves waiting for you could not be read:')} ${(error as Error).message}`) }
    finally { setBusy(undefined); await reread(); now.current.changed?.() }
  }
  const approve = (item: Pending) => {
    if (item.folder !== undefined) { approveFolderSave(item.request.id, item.folder, item.file); return }
    setBusy(item.request.id)
    void approveSave(item.request.id, item.file).finally(() => setBusy(undefined))
  }

  // One save's preview, with its actions: Approve and Deny while it awaits, then Choose where to save once approved.
  const section = (request: number, file: FileHandle, content: string | undefined, problem: string | undefined, actions: ReactNode,
    into?: { folder: string; replaces?: boolean }) => {
    const folderName = into && grants.current.get(into.folder)?.name
    const rows = content === undefined ? [] : csvRows(content)
    const [header, ...body] = rows
    const shown = body.slice(0, PREVIEW_ROWS)
    const id = `file-save-${request}`
    return <section key={request} className="live-status file-save" aria-labelledby={`${id}-title`} data-request={request}>
      <p id={`${id}-title`} className="file-save-title">
        {into ? word('cas.files.folder_save_title', 'Save this file into the folder?') : word('cas.files.save_title', 'Save this file?')} <strong>{file.name}</strong>
        {folderName && <> {word('cas.files.in_folder', 'in')} <strong>{folderName}</strong></>}
        <span className="file-save-size"> {body.length} {body.length === 1 ? word('cas.files.row', 'row') : word('cas.files.rows', 'rows')}, {file.size} {word('cas.files.bytes', 'bytes')}</span>
      </p>
      {into?.replaces && <p className="file-save-problem">{word('cas.files.replaces', 'A file of this name is in the folder already; saving replaces it.')}</p>}
      {problem ? <p className="file-save-problem">{problem}</p> : header && <div className="file-save-preview">
        <table>
          <thead><tr>{header.map((cell, i) => <th key={i} scope="col">{cell}</th>)}</tr></thead>
          <tbody>{shown.map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
        </table>
        {body.length > shown.length && <p className="file-save-more">{body.length - shown.length} {word('cas.files.more_rows', 'more rows')}</p>}
      </div>}
      <p className="file-save-actions">{actions}</p>
    </section>
  }
  const saves = [...ready.map(item => section(item.request, item.file, item.text, undefined, <>
    <span>{word('cas.files.choose_help', 'Approved. Nothing is written until you choose where to save it.')}</span>
    <button type="button" id={`file-save-${item.request}-choose`} className="reset-link" data-focus-stop=""
      onClick={() => choose(item)}>{word('cas.files.choose', 'Choose where to save')}</button>
  </>)), ...pending.filter(item => !ready.some(r => r.request === item.request.id)).map(item =>
    section(item.request.id, item.file, item.content, item.problem, <>
      <span>{item.folder !== undefined ? word('cas.files.folder_save_help', 'Nothing is written until you approve it.') : word('cas.files.save_help', 'Nothing is written until you approve and choose where to save it.')}</span>
      <button type="button" id={`file-save-${item.request.id}-approve`} className="reset-link" data-focus-stop=""
        disabled={busy === item.request.id || item.content === undefined || item.problem !== undefined}
        onClick={() => approve(item)}>{item.folder !== undefined ? word('cas.files.approve_folder', 'Approve and save') : word('cas.files.approve', 'Approve and choose where to save')}</button>
      <button type="button" className="reset-link" data-focus-stop="" disabled={busy === item.request.id}
        onClick={() => void deny(item)}>{word('cas.files.deny', 'Deny')}</button>
    </>, item.folder !== undefined ? { folder: item.folder, replaces: item.replaces } : undefined))]
  const panel = saves.length ? saves : undefined
  return { take, panel }
}
