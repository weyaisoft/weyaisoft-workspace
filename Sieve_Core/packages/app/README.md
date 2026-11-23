# Sieve app

A local web app that displays and configures Sieve for one project (owner approved, 2026-11-21).

Start it with `node packages/cli/dist/sieve.js app [--port N] [--project <folder>]` after `npm run build`. It listens
on 127.0.0.1 only (port 7341 unless given; 0 picks a free one).

- `src/server/`: the server (plain `node:http`), the JSON API (`api.ts`, reads through the core's own functions) and
  the write path (`write.ts`: the repo layer only, checked with `checkConfig` before saving).
- `src/ui/`: the React UI, built by Vite into `dist/ui`, which the server serves. Desktop only. The look is a sieve
  analysis rig (`style.css` says how); `LayerStack.tsx` draws the layers a value passed through, `Health.tsx` the
  strip at the top of every page. Each page has an address (`#rules`, `#settings-hooks`).
- `test/`: the API, the write path, the server and the views.
