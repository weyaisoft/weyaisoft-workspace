# TST-0234: a really hidden tab, by hand in a VM

**Who ran what:** the VM test sub-agent (Claude Opus 5.5) ran this check by hand on 16 November 2026. It used a fleet-vm Linux desktop container (`t3-2a4e953e-1`, Ubuntu 24.04.5, 1280×800 screen) on the Ubuntu server. Each browser was launched with fleet-vm's `do launch` and driven only with its mouse and keyboard actions. No Playwright or other automation library was used. The owner ran nothing.

**Commit checked:** `484b6c3655c19ca8b08b61b8e7f8a38cd822c214` (main, "Merge Next.js step 1 … (IMP-0123)"), carried over as a git bundle and cloned in the VM.

**Verdict:** after the sign-out in tab 2, tab 1 never showed a signed-in page, either when it was brought back or after Back. This held in all three browsers. Each browser really reported tab 1 as `hidden` while tab 2 was in front. Each one reloaded tab 1 while it was hidden, about 60 to 75 ms after tab 2's sign-out, and the reload landed on `/sign-in?redirect=%2Fprotected`. No engine went unproven.

## Browsers

| Browser | Version | Engine | Installed from |
|---|---|---|---|
| Firefox | 160.0 (`160.0~build1`) | Gecko | already in the image: Mozilla's apt repository `packages.mozilla.org/apt` |
| Chromium | 156.0.8078.73 (`156.0.8078.73-1xtradeb1.2404.1`) | Blink | already in the image: the xtradeb PPA (`ppa.launchpadcontent.net/xtradeb/apps`). Ubuntu's own `chromium` is a snap, which does not run in this container. |
| GNOME Web | 46.5 (`epiphany-browser 46.5-0ubuntu1`), WebKitGTK 2.52.6 | WebKit | installed by me with apt from Ubuntu's own archive (`archive.ubuntu.com noble-updates/universe`) |

How each one ran in this container:
- Chromium ran with `--no-sandbox`, which the image's own `/etc/chromium.d` wrapper adds. Its `--load-extension=` flag was empty, so no extension was loaded. There was no remote-debugging flag and none of the flags that turn off background throttling.
- GNOME Web crashed at start-up with the default settings. bubblewrap could not create a namespace ("No permissions to create new namespace"), followed by "Failed to fully launch dbus-proxy" and a core dump. It ran once WebKit's sandbox was switched off with `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1`, which matches Chromium running with `--no-sandbox`.
- Firefox ran with the defaults.

## Set-up in the VM

- Node 26.3.0: `node-v26.3.0-linux-x64.tar.xz` from nodejs.org/dist/v26.3.0, checked against its `SHASUMS256.txt` (result: `OK`).
- pnpm 10.16.0: `npm i -g pnpm@10.16.0`, from the npm registry.
- In the VM's clone: `pnpm install --frozen-lockfile`, then `pnpm build`, then `pnpm install --frozen-lockfile` again (README step 1).
- Keys were throwaway ones made in the VM with README steps 3 and 4: `pnpm exec evo-auth keys generate --file .env.server.local` and the README's two `node -e` lines. The GitHub client id and secret were placeholder strings, because GitHub sign-in was not used. The values were never printed.
- `pnpm run server` printed `evo-auth-server is listening on http://127.0.0.1:3011`. `pnpm dev` printed `Example app (Next.js, development) listening on http://127.0.0.1:3010/`. `ss` showed both bound to 127.0.0.1 only. `NEXT_TELEMETRY_DISABLED=1` was set in each shell, and `server.mjs` also sets it.
- The visibility log was a scratch edit in the VM's copy only. It added a client component `components/vis-log.tsx`, rendered in `app/layout.tsx` after `AuthRefresh`. It keeps one log per tab in `sessionStorage`, so the log survives a reload and Back. It records `load` (the navigation type from `performance.getEntriesByType("navigation")`), `visibilitychange`, `pageshow` and `pagehide`, each with `document.visibilityState`. Every load shows two identical `load` lines: in development React runs a component's mount effect twice. Nothing from this edit was committed.
- The person: `hidden.tab@example.com` signed up in Firefox with an email and a password, using the code from the development mailbox (`/mailbox`, opened in a short-lived tab before the check). The same person signed in by password in Chromium and GNOME Web.

## Steps, in each browser

1. Tab 1: go to `http://localhost:3010/protected` while signed in (shot `*-1`).
2. Open tab 2 in the same window: the tab bar's **+** in Firefox and Chromium, Ctrl+T in GNOME Web (see the notes below). Go to `/protected` and open the user menu (shot `*-2`).
3. In tab 2, press **Sign out**. Tab 2 lands on `/`, which reads "You are signed out" (shot `*-3`).
4. Bring tab 1 back by clicking its tab on the tab bar (shot `*-4`).
5. Press the browser's Back button (shot `*-5`).

## Results

The times are the VM's clock, as printed in the on-page log.

### Firefox 160

- **Visibility log (tab 1):** `17:42:09.207 load type=navigate path=/protected vis=visible`, then `17:42:22.732 visibilitychange vis=hidden path=/protected` when tab 2 opened. After tab 2's sign-out at 17:42:40.067: `17:42:40.140 pagehide persisted=false vis=hidden path=/protected`, then `17:42:40.231 load type=reload path=/sign-in?redirect=%2Fprotected vis=hidden`. On return: `17:42:51.946 visibilitychange vis=visible path=/sign-in`.
- **Reported hidden:** yes, from the moment tab 2 opened until tab 1 was clicked.
- **On return:** the sign-in card at `/sign-in?redirect=%2Fprotected`, with "Sign in" in the header (`shots/firefox-4-tab1-on-return.png`).
- **After Back:** `/sign-up`, with "Sign in" in the header, signed out. The log shows `load type=back_forward path=/sign-up vis=visible`, a fresh document. Back skips `/protected` because the reload's 307 replaced that history entry with `/sign-in?redirect=…` (`shots/firefox-5-tab1-after-back.png`).

### Chromium 156

- **Visibility log (tab 1):** `17:45:01.580 load type=navigate path=/protected vis=visible`, then `17:45:16.632 visibilitychange vis=hidden path=/protected`. After tab 2's sign-out at 17:45:34.689: `17:45:34.757 pagehide persisted=false vis=hidden path=/protected`, then `17:45:34.922 load type=reload path=/sign-in?redirect=%2Fprotected vis=hidden`. On return: `17:45:40.445 visibilitychange vis=visible path=/sign-in`.
- **Reported hidden:** yes.
- **On return:** the sign-in card at `/sign-in?redirect=%2Fprotected`, signed out (`shots/chromium-4-tab1-on-return.png`).
- **After Back:** `/sign-in`, signed out. The log shows `load type=back_forward path=/sign-in vis=visible` (`shots/chromium-5-tab1-after-back.png`).

### GNOME Web 46.5 (WebKitGTK 2.52.6)

- **Visibility log (tab 1):** `17:47:54.695 load type=navigate path=/protected vis=visible`, then `17:48:11.219 visibilitychange vis=hidden path=/protected`. After tab 2's sign-out at 17:48:44.053: `17:48:44.109 pagehide persisted=false vis=hidden path=/protected`, then `17:48:44.195 load type=reload path=/sign-in?redirect=%2Fprotected vis=hidden`. On return: `17:48:49.710 visibilitychange vis=visible path=/sign-in`.
- **Reported hidden:** yes.
- **On return:** the sign-in card at `/sign-in?redirect=%2Fprotected`, signed out (`shots/webkit-4-tab1-on-return.png`).
- **After Back:** `/sign-in`, signed out. The log shows `load type=back_forward path=/sign-in vis=visible` (`shots/webkit-5-tab1-after-back.png`).

### AuthRefresh's console line

There is none. `AuthRefresh` (`packages/nextjs/src/client/auth-refresh.tsx`) prints nothing, and `grep 'console\.'` over `packages/nextjs/src` finds 0 matches. The reload is shown by the log's `load type=reload … vis=hidden` line in each browser. On a sign-out, the only call in `AuthRefresh` that reloads the page is `window.location.reload()` on its `document.visibilityState === "hidden"` branch. Its other reload is for `identityChanged`, which a sign-out does not set. I did not open DevTools in any browser.

## An extra observation, outside the brief's steps: WebKit keeps `no-store` pages in its back-forward cache

Section 13 S6 (a) expected that Firefox and WebKit would not keep `no-store` pages in that cache. GNOME Web did keep them: tab 1 logged `pagehide persisted=true` for `/sign-in`, and tab 2 logged it for `/protected`. Every page answers `Cache-Control: no-store`; I checked `/`, `/sign-in` and `/protected` with curl in the VM. Because tab 2's signed-in `/protected` had gone into that cache, I pressed Back once in tab 2 after the main steps:

- `pageshow persisted=true` at `/protected`: WebKit restored the page from the cache.
- What showed: the header with "Sign in" and an empty body. No name, no user id, nothing signed in (`shots/webkit-7-tab2-after-back-early.png` about 0.3 s after Back, `shots/webkit-8-tab2-after-back.png` about 3 s after).

So no signed-in content was shown here either. The provider had already published the signed-out state, which makes `SignedIn` hide the page body, before the page went into the cache. The restored page stays blank on `/protected` and is not sent to sign-in, because the provider's state does not change on restore, so `AuthRefresh` has nothing to react to. That is a blank page, not a leak, so I list it as triage for the lead and did not change anything. Firefox and Chromium logged `persisted=false` on these navigations.

`shots/webkit-6-tab2-before-back.png` was taken just before that Back. `shots/webkit-2-tab2-protected.png` is the WebKit counterpart of the other browsers' `*-2` shots. The user menu was opened after it was taken.

## Commands, with their result lines

- `fleet_vm.py create linux --cpu 8 --memory 16` gave `t3-2a4e953e-1`.
- `git bundle create … HEAD`, then `fleet_vm.py cp`: 14424060 bytes copied. `git clone /tmp/evo.bundle evo` and `git log -1` gave `484b6c3655c19ca8b08b61b8e7f8a38cd822c214`.
- Node: `sha256sum -c` gave `node-v26.3.0-linux-x64.tar.xz: OK`, and `node -v` gave `v26.3.0`. `npm i -g pnpm@10.16.0`, then `pnpm -v`, gave `10.16.0`.
- `pnpm install --frozen-lockfile` exited 0 (`Done in 525ms using pnpm v10.16.0`). `pnpm build` exited 0 (last line `copy-assets: TRADEMARKS.md -> packages/core/dist/TRADEMARKS.md`). `packages/{convex,core,nextjs,react,server}/dist` exist, and `evo-auth-server` is linked.
- `sudo apt-get update`, then `sudo apt-get install -y epiphany-browser`, gave `Web 46.5`.
- `pnpm run server` printed `evo-auth-server is listening on http://127.0.0.1:3011`. `pnpm dev` printed `Example app (Next.js, development) listening on http://127.0.0.1:3010/`. `GET /` answered 200.
- `curl -D -`: `/`, `/sign-in` and `/protected` all send `Cache-Control: no-store`. `/protected` without a session answered 307 to `/sign-in?redirect=%2Fprotected`.
- Each process I started in the VM was stopped (browsers, `server.mjs --dev`, `evo-auth-server start`). `fleet_vm.py rm t3-2a4e953e-1` printed "Sandbox 't3-2a4e953e-1' is being deleted." `fleet_vm.py leftovers` exited 0.

No tests were run. This is a hand check, and the brief asked for nothing automated.

## Where I did not follow the brief exactly

- **GNOME Web's second tab came from Ctrl+T, not from a click on the tab bar.** GNOME Web hides its tab bar while a window has one tab, so there was nothing to click. Once the second tab existed I used the tab bar as asked: tab 1 was brought back by clicking its tab, and Back was the toolbar's button.
- **GNOME Web ran with WebKit's sandbox off.** With the sandbox on, it cannot start in this container.
- **The extra Back in tab 2 on GNOME Web is beyond the brief's steps.** It changed nothing in the product, and I recorded it separately above.
- I followed every other instruction. I made no commit, push or pull request, and my worktree is clean.

## Cleanup

The VM is removed and `leftovers` exits 0. My scratch git bundle has been deleted. The only files left are this report and `shots/`, 18 PNGs.

Complexity: Medium · Confidence: 90%

## Kept and not kept

The 18 screenshots named above (`shots/…`) are not kept in Git. The lead looked at the three "on return" captures and the WebKit restore capture on 16 November 2026: each shows the sign-in card or the blank page described, with the on-page log in the corner showing `vis=hidden` and the `reload` line.
