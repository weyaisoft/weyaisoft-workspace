// trace: BRN-0124
// What a capsule's menu or a control raises on a capsule (it bubbles to the app root) to open a dialog about it
// (src/dialog.tsx useDialog): the dialog's target, its subject, what the screen is given, and the control that takes focus
// back. Apart from dialog.tsx so a renderer can ask without loading the dialog's styles.
import type { DialogTarget } from './image'

export interface DialogAsk { target: DialogTarget; subject: string; facts?: Record<string, unknown>; opener?: HTMLElement }
export const askDialog = (element: HTMLElement | undefined, target: DialogTarget, subject: string,
  more: Pick<DialogAsk, 'facts' | 'opener'> = {}) =>
  element?.dispatchEvent(new CustomEvent<DialogAsk>('capsule-dialog', { bubbles: true, detail: { target, subject, ...more } }))
