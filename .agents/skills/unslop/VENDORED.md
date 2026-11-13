# Vendored unslop

Source: https://github.com/theclaymethod/unslop at 17ed39c9d0b522f44190ff0c6233867eadee192a.
The source SKILL metadata and pinned README declare MIT. The upstream tree has no separate LICENSE file or copyright attribution; no new attribution is invented here.

This copy holds what the skill and its scanners need at run time: SKILL.md, references/, scripts/, presets/ and assets/. Upstream evals, eval fixtures, maintenance and contribution helpers (contribute, wiki sync, refresh status, pack check), the multi-model pipeline notes and the helpers that start separate model CLIs (the mimic refine loop, the structure climb) are not included; add a new pattern or run those upstream. Two runtime inputs moved out of upstream's `evals/fixtures/`: the voice impostor pool is `assets/voice-impostors/` and the silhouette human reference is `assets/silhouette-human-reference.json`.

Retained source-copy fixes: the mimic command supplies its required impostor fixture arguments; zero-variance score deltas are not counted as improvements. Source-project trace annotations have been removed. Fleet maps these resources as third-party directories instead of inserting project IDs into them.

## Patterns from humanizer

The "Humanizer-Derived Additions" section of `references/taboo-phrases.md` adapts patterns from humanizer (https://github.com/blader/humanizer at 8c307f367c91bd974002f10f2be2965d642c13df, v3.1.0), which Fleet shipped as a separate skill until it was folded in here. Its licence:

MIT License

Copyright (c) 2025 Siqi Chen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
