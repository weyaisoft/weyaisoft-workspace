# Trademarks

`@evo-auth/core` carries some marks as the icons of its built-in sign-in providers, in `packages/core/src/providers/logos.ts`:

- the GitHub mark, a trademark of GitHub, Inc.
- the Google "G", a trademark of Google LLC.
- the Microsoft logo, a trademark of Microsoft Corporation.
- the Apple logo, a trademark of Apple Inc.
- the Twitch Glitch, a trademark of Twitch Interactive, Inc.

These marks belong to their owners. They are not covered by the MIT licence in `LICENSE`, which applies to Evo Auth's own code and documentation only. They are included only to identify the sign-in provider on its sign-in button, as each owner's brand guidelines allow, and are not to be modified: not recoloured, redrawn, cropped, resized out of proportion or combined with other words or marks.

Each one is the unchanged bytes of a file from its owner's official download:

- GitHub: `GitHub_Logos.zip` from brand.github.com, used under GitHub's logo guidelines.
- Google: `signin-assets.zip` from Google's Sign in with Google branding guidelines (developers.google.com/identity/branding-guidelines).
- Microsoft: `ms-symbollockup_mssymbol_19.svg` from the Sign in with Microsoft branding guidelines (learn.microsoft.com/en-us/entra/identity-platform/howto-add-branding-in-apps), downloaded on 14 November 2026. The guidelines give this logo for sign-in buttons and say not to alter it.
- Apple: `Logo - SIWA - Logo-only - Black.svg` (the black Apple logo on its white square) from `Logo-Sign-in-with-Apple.dmg` on developer.apple.com/design/resources, downloaded on 14 November 2026, used as Apple's Human Interface Guidelines for Sign in with Apple describe a custom logo-only button: Apple's own SVG artwork, the white style in light and dark, masked to the sign-in tile's rounded corners and never cropped, padded or recoloured.
- Twitch: `glitch_flat_purple.svg` from `Twitch-Brand.zip` on brand.twitch.com, downloaded on 14 November 2026, used within the zip's Logo Usage Guidelines (no stretching, effects or colours outside the core palette).

## Providers without a mark

Three built-in providers carry no mark and show the first letter of their name instead, because their owners' rules do not allow the mark on a sign-in button here:

- GitLab, a trademark of GitLab Inc.: GitLab's Trademark Guidelines (handbook.gitlab.com/handbook/marketing/brand-experience/trademark-guidelines) do not permit its logos on sign-in buttons.
- Slack, a trademark of Slack Technologies, LLC: Slack allows its logo on a Sign in with Slack button, but only files from its Brand folder, which are given out under a download licence this project has not accepted.
- LinkedIn, a trademark of LinkedIn Corporation: LinkedIn's brand guidelines (brand.linkedin.com) allow developers its logo only on Share and follow buttons.

`discord()`, `facebook()`, `x()` and `spotify()` carry no mark: their buttons show the first letter of the name on a coloured square. Each brand's own rules were read on 15 November 2026 and none says a sign-in button may carry its mark, so none is shipped, and no file was downloaded. `packages/core/src/providers/logos.ts` records the page and the rule for each:

- Discord: discord.com/branding. Its marks are Discord Inc.'s, and use beyond what the page permits needs Discord's permission.
- Facebook: meta.com/brand/resources/facebook/logo. The logo is Meta's, and use beyond Meta's guidelines needs Meta's permission.
- X: about.x.com/en/who-we-are/brand-toolkit. The X mark is X Corp.'s. Its toolkit page and partner guidelines could not be read, so no rule was applied.
- Spotify: developer.spotify.com/documentation/design. The Spotify logo is Spotify AB's, and its design page has no rule for a sign-in button.

The names of all of these services are their owners' trademarks and are used only to say which service a button signs in with.

Using Evo Auth does not mean any of these companies endorses it or your app.
