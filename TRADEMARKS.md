# Trademarks

`@evo-auth/core` carries some marks as the icons of its built-in sign-in providers, in `packages/core/src/providers/logos.ts`:

- the GitHub mark, a trademark of GitHub, Inc.
- the Google "G", a trademark of Google LLC.
- the Microsoft logo, a trademark of Microsoft Corporation.
- the Apple logo, a trademark of Apple Inc.
- the Twitch Glitch, a trademark of Twitch Interactive, Inc.
- the GitLab tanuki, a trademark of GitLab Inc.
- the Slack mark, a trademark of Slack Technologies, LLC.
- the LinkedIn [in] logo, a trademark of LinkedIn Corporation.
- the Discord mark, a trademark of Discord Inc.
- the Facebook "f" logo, a trademark of Meta Platforms, Inc.
- the X logo, a trademark of X Corp.
- the Spotify icon, a trademark of Spotify AB.

These marks belong to their owners. They are not covered by the MIT licence in `LICENSE`, which applies to Evo Auth's own code and documentation only. They are included only to identify the sign-in provider on its sign-in button, as each owner's brand guidelines or the owner's rule below allow, and are not to be modified: not recoloured, redrawn, cropped, resized out of proportion or combined with other words or marks.

Each one is the unchanged bytes of a file from its owner's official download, except the three PNGs listed under "Resampled PNGs" below, which are the owner's official file scaled down to 64 px:

- GitHub: `GitHub_Logos.zip` from brand.github.com, used under GitHub's logo guidelines.
- Google: `signin-assets.zip` from Google's Sign in with Google branding guidelines (developers.google.com/identity/branding-guidelines).
- Microsoft: `ms-symbollockup_mssymbol_19.svg` from the Sign in with Microsoft branding guidelines (learn.microsoft.com/en-us/entra/identity-platform/howto-add-branding-in-apps), downloaded on 14 November 2026. The guidelines give this logo for sign-in buttons and say not to alter it.
- Apple: `Logo - SIWA - Logo-only - Black.svg` (the black Apple logo on its white square) from `Logo-Sign-in-with-Apple.dmg` on developer.apple.com/design/resources, downloaded on 14 November 2026, used as Apple's Human Interface Guidelines for Sign in with Apple describe a custom logo-only button: Apple's own SVG artwork, the white style in light and dark, masked to the sign-in tile's rounded corners and never cropped, padded or recoloured.
- Twitch: `glitch_flat_purple.svg` from `Twitch-Brand.zip` on brand.twitch.com, downloaded on 14 November 2026, used within the zip's Logo Usage Guidelines (no stretching, effects or colours outside the core palette).
- GitLab, a trademark of GitLab Inc.: `gitlab-logo-500-rgb.svg` (the tanuki in GitLab's colours) from about.gitlab.com/press/press-kit, downloaded on 15 November 2026. GitLab's Trademark Guidelines (handbook.gitlab.com/handbook/marketing/brand-experience/trademark-guidelines) say a request to use its logos on a sign-in button will generally be refused, so this mark is shipped under the project owner's rule below, not on GitLab's permission.
- Slack, a trademark of Slack Technologies, LLC: `SLA-Slack-icon-RGB.svg` from the Slack Media Kit Logos folder linked on slack.com/media-kit, downloaded on 15 November 2026 (no terms box appeared on that download).
- Discord, a trademark of Discord Inc.: `Discord-Symbol-Blurple.svg` from the Discord Symbol (colour) zip on discord.com/branding, downloaded on 15 November 2026. Discord asks that its logo not be edited, distorted or recoloured.
- Spotify, a trademark of Spotify AB: `Primary_Logo_Green_RGB.svg` from `2024-spotify-logo-icon.zip` on developer.spotify.com/documentation/design, downloaded on 15 November 2026. Spotify asks that its logo not be modified or paired with other brands.

The rule they ship under, the project owner's of 15 November 2026: a named provider ships its brand's official logo whenever an app may use that provider's sign-in, and also whenever the brand's rules do not mention a sign-in button.

## Resampled PNGs

LinkedIn, Facebook and X give no official file small enough for an icon (an SVG or PNG of at most 8 KB) as it is, so each of these marks is the owner's official PNG with one change: resampled to 64 px longest side, aspect kept, lossless PNG, nothing else. The tool is `scripts/resample-mark.mjs` in this repository (a Lanczos filter with three lobes on premultiplied alpha, using only Node's zlib); the command is `node scripts/resample-mark.mjs <source file> <output file>`, and the same source gives the same bytes. Each source file was downloaded on 15 November 2026, and its SHA-256 is given so the step can be repeated:

- LinkedIn, a trademark of LinkedIn Corporation: `LI-In-Bug.png` (8,375 bytes, 635 by 540 pixels) from `in-logo.zip`, the [in] Logo download on brand.linkedin.com/downloads. Source SHA-256 `3c0149f26168b5fe0f43e68664abe40341a6443b3cd435d18a73e12f64f8b600`; shipped file 64 by 54 pixels, 2,336 bytes, SHA-256 `faddd30e32beb19bf7db7b7c5d0f36a8cf80f6ce0720e08abe3e1559d9d76359`.
- Facebook, a trademark of Meta Platforms, Inc.: `Facebook_Logo_Primary.png` (54,771 bytes, 2,084 by 2,084 pixels) from the Facebook Brand Asset Pack on meta.com/brand/resources/facebook/logo. Source SHA-256 `2adfd474d91fd20c51084309ed000c1ae6cc7f5f70af14d375930f5a71301308`; shipped file 64 by 64 pixels, 3,193 bytes, SHA-256 `7b2606f792e72faf28ab444f006b85c63256dabf6de1c8b602a60b71e851e438`.
- X, a trademark of X Corp.: its brand toolkit page could not be opened (a bot check refused it), so the files were taken from about.x.com/content/dam/about-twitter/x/brand-toolkit/, and its Brand Quick Guide for External Partners was read (the logo is black on light and white on dark). The light page uses `logo-black.png` (103,375 bytes, 2,400 by 2,453 pixels), source SHA-256 `c3553a548a3c77b2380fa76e817eb4f909d37791550519b8605a14d2d5b21171`, shipped 63 by 64 pixels, 1,936 bytes, SHA-256 `e2d7143a33686ed2618548c07d48db06419bce996cbcebab784751e572e1c29f`. The dark page uses X's white `logo.svg` (430 bytes, SHA-256 `dd46f96b6f47fcd33683b79ddfaf3daca1d4f8aeba3c0f2bde1584c69cc699d4`) unmodified.

The names of all of these services are their owners' trademarks and are used only to say which service a button signs in with.

Using Evo Auth does not mean any of these companies endorses it or your app.


The names of all of these services are their owners' trademarks and are used only to say which service a button signs in with.

Using Evo Auth does not mean any of these companies endorses it or your app.
