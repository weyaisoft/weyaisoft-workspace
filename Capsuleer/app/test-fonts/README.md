<!-- trace: BRN-0023 REQ-0032 -->
# Test fonts

`DejaVuSans.ttf` is the DejaVu Sans Book face from Debian's `fonts-dejavu-core` package, the font GitHub's Ubuntu
runner renders in. Ticket 2246's browser tests force it so the geometry they check is measured with the runner's
metrics.

The file is committed because the browser cannot be trusted to have the font: the tests run Chromium from the seat's
node container, whose font set differs from the host's, and Windows has no fontconfig and need not install DejaVu, so
`local("DejaVu Sans")` rejects even where the host has the font. `menu-browser.test.mjs` and
`stacking-browser.test.mjs` load this file's bytes into each page as a `FontFace`, apply that family before the app's
first frame, and check that the face loads and that a family the browser lacks is refused before counting a run as
runner-like.

Licence: see `DejaVuSans.LICENCE.txt` (Bitstream Vera font licence; DejaVu changes are public domain).
