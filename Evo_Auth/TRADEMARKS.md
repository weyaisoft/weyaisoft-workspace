# Trademarks

`@evo-auth/core` carries some marks as the icons of its built-in sign-in providers, in `packages/core/src/providers/logos.ts`:

- the GitHub mark, a trademark of GitHub, Inc.
- the Google "G", a trademark of Google LLC.
- the Microsoft logo, a trademark of Microsoft Corporation.
- the Apple logo, a trademark of Apple Inc.
- the Twitch Glitch, a trademark of Twitch Interactive, Inc.
- the GitLab tanuki, a trademark of GitLab Inc.
- the Slack mark, a trademark of Slack Technologies, LLC.
- the Discord mark, a trademark of Discord Inc.
- the Spotify icon, a trademark of Spotify AB.

These marks belong to their owners. They are not covered by the MIT licence in `LICENSE`, which applies to Evo Auth's own code and documentation only. They are included only to identify the sign-in provider on its sign-in button, as each owner's brand guidelines or the owner's rule below allow, and are not to be modified: not recoloured, redrawn, cropped, resized out of proportion or combined with other words or marks.

Each one is the unchanged bytes of a file from its owner's official download:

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

## Providers without a mark

Three built-in providers carry no mark and show the first letter of their name instead, because no official file their owners give fits an icon (a file ships unmodified or not at all, and an icon is an SVG or PNG of at most 8 KB that shows on both a light and a dark tile). Checked on 15 November 2026; `packages/core/src/providers/logos.ts` records what was found:

- LinkedIn, a trademark of LinkedIn Corporation: its [in] Logo download (brand.linkedin.com/downloads) holds PNG files only, the smallest 8,375 bytes, over the limit once encoded.
- Facebook, a trademark of Meta Platforms, Inc.: its Brand Asset Pack (meta.com/brand/resources/facebook/logo) holds PNG and Illustrator files only, the smaller 47,324 bytes.
- X, a trademark of X Corp.: its brand toolkit page could not be opened (a bot check refused it), but its Brand Quick Guide for External Partners was read; the only small file, a white SVG, cannot be seen on a light tile, and the black logo is a 103,375-byte PNG.

The names of all of these services are their owners' trademarks and are used only to say which service a button signs in with.

Using Evo Auth does not mean any of these companies endorses it or your app.


The names of all of these services are their owners' trademarks and are used only to say which service a button signs in with.

Using Evo Auth does not mean any of these companies endorses it or your app.
