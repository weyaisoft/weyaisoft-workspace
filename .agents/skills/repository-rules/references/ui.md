<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Repository policy: ui

These sections remain mandatory repository instructions. “Here” and “this file” in retained clauses refer to AGENTS.md. Load this reference when its AGENTS.md trigger applies.

## Interface and writing

- Apply the installed `unslop` skill to user-facing prose. Keep visible copy short and specific. Put longer explanations behind working help controls, while keeping errors, current status, and action-blocking rules visible.
- Follow existing layout, spacing, typography, and colour conventions. Group related form fields, align labels and units, and make actions predictable. Reuse shared fields and settings forms.
- Avoid displaying duplicate controls or metrics that serve the same purpose on the same screen.
- Modals must fit the viewport, scroll content without hiding actions, have a clear title and close control, preserve edits during live refresh, and work at supported desktop and narrow/mobile widths.
- Field-help icons must be accessible buttons. Verify keyboard focus, click/tap, and hover where supported. Keep explanations legible, within the viewport, above dialogs, and accessibly associated with their fields. A `title` attribute alone is insufficient.
- Use visible labels and units, accessible icon names, sensible tab order, and focus return. Modal dialogs need focus containment and Escape-to-close behavior, with an explicit way to handle unsaved changes. Do not rely on colour alone to convey identity or state.
- Check changed UI in a real browser, covering applicable default, validation, loading, saved, and error states. Capture the changed layout after checking it. If browser access is unavailable, record that limitation; a build does not establish visual or interaction correctness.
- Follow the locale preferences recorded in `memory.json` and existing product conventions. Label currencies, units, conversion dates, and timezones. Preserve source values and unambiguous timestamps in exports.
