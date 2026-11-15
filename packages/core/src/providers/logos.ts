// SPDX-License-Identifier: MIT
// The official sign-in marks the named presets carry as their icon (review 14 section 15.1), each the bytes of one
// file from the owner's own download, unmodified, base64-encoded into a data: URI. The marks are their owners'
// trademarks and are not covered by the MIT licence: see TRADEMARKS.md beside LICENSE, shipped in this package's dist.
// They identify the sign-in provider only, and must not be changed: not recoloured, redrawn, cropped or combined.
//
//   GITHUB_ICON.light  GitHub_Logos.zip (brand.github.com), GitHub Logos/SVG/GitHub_Invertocat_Black_Clearspace.svg
//   GITHUB_ICON.dark   GitHub_Logos.zip (brand.github.com), GitHub Logos/SVG/GitHub_Invertocat_White_Clearspace.svg
//   GOOGLE_ICON.light  signin-assets.zip (developers.google.com/static/identity/images/signin-assets.zip),
//                      Android + Web/PNG @2x/Light/Theme=Light, Show text=No, Shape=Square, Platform=Android+Web@2x.png
//   GOOGLE_ICON.dark   signin-assets.zip, Android + Web/PNG @2x/Dark/Theme=Dark, Show text=No, Shape=Square, Platform=Android+Web@2x.png
//
// Google's archive has no G on its own: its icon-only sign-in button (the full-colour G on Google's square) is the
// mark it gives. Its SVG versions are over the 8 KB icon limit and draw the G through an HTML foreignObject, so the
// PNG at twice the 40 px size is used, which the icon rule allows.

import type { ProviderIcon } from "./types.js";

/** GitHub's mark: black on a light background, white on a dark one. */
export const GITHUB_ICON: ProviderIcon = Object.freeze({
  light:
    "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCIgdmlld0JveD0iMCAwIDEyOCAxMjgiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxwYXRoIGQ9Ik01Ni43OTM3IDg0Ljk2ODhDNDQuNDE4NyA4My40Njg4IDM1LjcgNzQuNTYyNSAzNS43IDYzLjAzMTNDMzUuNyA1OC4zNDM4IDM3LjM4NzUgNTMuMjgxMyA0MC4yIDQ5LjkwNjNDMzguOTgxMiA0Ni44MTI1IDM5LjE2ODcgNDAuMjUgNDAuNTc1IDM3LjUzMTNDNDQuMzI1IDM3LjA2MjUgNDkuMzg3NSAzOS4wMzEzIDUyLjM4NzUgNDEuNzVDNTUuOTUgNDAuNjI1IDU5LjcgNDAuMDYyNSA2NC4yOTM3IDQwLjA2MjVDNjguODg3NSA0MC4wNjI1IDcyLjYzNzUgNDAuNjI1IDc2LjAxMjUgNDEuNjU2M0M3OC45MTg3IDM5LjAzMTMgODQuMDc1IDM3LjA2MjUgODcuODI1IDM3LjUzMTNDODkuMTM3NSA0MC4wNjI1IDg5LjMyNSA0Ni42MjUgODguMTA2MiA0OS44MTI1QzkxLjEwNjIgNTMuMzc1IDkyLjcgNTguMTU2MyA5Mi43IDYzLjAzMTNDOTIuNyA3NC41NjI1IDgzLjk4MTIgODMuMjgxMyA3MS40MTg3IDg0Ljg3NUM3NC42MDYyIDg2LjkzNzUgNzYuNzYyNSA5MS40Mzc1IDc2Ljc2MjUgOTYuNTkzOEw3Ni43NjI1IDEwNi4zNDRDNzYuNzYyNSAxMDkuMTU2IDc5LjEwNjIgMTEwLjc1IDgxLjkxODcgMTA5LjYyNUM5OC44ODc1IDEwMy4xNTYgMTEyLjIgODYuMTg3NSAxMTIuMiA2NS4xODc1QzExMi4yIDM4LjY1NjMgOTAuNjM3NSAxNyA2NC4xMDYyIDE3QzM3LjU3NSAxNyAxNi4yIDM4LjY1NjIgMTYuMiA2NS4xODc1QzE2LjIgODYgMjkuNDE4NyAxMDMuMjUgNDcuMjMxMiAxMDkuNzE5QzQ5Ljc2MjUgMTEwLjY1NiA1Mi4yIDEwOC45NjkgNTIuMiAxMDYuNDM4TDUyLjIgOTguOTM3NUM1MC44ODc1IDk5LjUgNDkuMiA5OS44NzUgNDcuNyA5OS44NzVDNDEuNTEyNSA5OS44NzUgMzcuODU2MiA5Ni41IDM1LjIzMTIgOTAuMjE4OEMzNC4yIDg3LjY4NzUgMzMuMDc1IDg2LjE4NzUgMzAuOTE4NyA4NS45MDYzQzI5Ljc5MzcgODUuODEyNSAyOS40MTg3IDg1LjM0MzggMjkuNDE4NyA4NC43ODEzQzI5LjQxODcgODMuNjU2MyAzMS4yOTM3IDgyLjgxMjUgMzMuMTY4NyA4Mi44MTI1QzM1Ljg4NzUgODIuODEyNSAzOC4yMzEyIDg0LjUgNDAuNjY4NyA4Ny45Njg4QzQyLjU0MzcgOTAuNjg3NSA0NC41MTI1IDkxLjkwNjMgNDYuODU2MiA5MS45MDYzQzQ5LjIgOTEuOTA2MyA1MC43IDkxLjA2MjUgNTIuODU2MiA4OC45MDYzQzU0LjQ1IDg3LjMxMjUgNTUuNjY4NyA4NS45MDYzIDU2Ljc5MzcgODQuOTY4OFoiIGZpbGw9ImJsYWNrIi8+Cjwvc3ZnPgo=",
  dark:
    "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCIgdmlld0JveD0iMCAwIDEyOCAxMjgiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxwYXRoIGQ9Ik01Ni43OTM3IDg0Ljk2ODhDNDQuNDE4NyA4My40Njg4IDM1LjcgNzQuNTYyNSAzNS43IDYzLjAzMTNDMzUuNyA1OC4zNDM4IDM3LjM4NzUgNTMuMjgxMyA0MC4yIDQ5LjkwNjNDMzguOTgxMiA0Ni44MTI1IDM5LjE2ODcgNDAuMjUgNDAuNTc1IDM3LjUzMTNDNDQuMzI1IDM3LjA2MjUgNDkuMzg3NSAzOS4wMzEzIDUyLjM4NzUgNDEuNzVDNTUuOTUgNDAuNjI1IDU5LjcgNDAuMDYyNSA2NC4yOTM3IDQwLjA2MjVDNjguODg3NSA0MC4wNjI1IDcyLjYzNzUgNDAuNjI1IDc2LjAxMjUgNDEuNjU2M0M3OC45MTg3IDM5LjAzMTMgODQuMDc1IDM3LjA2MjUgODcuODI1IDM3LjUzMTNDODkuMTM3NSA0MC4wNjI1IDg5LjMyNSA0Ni42MjUgODguMTA2MiA0OS44MTI1QzkxLjEwNjIgNTMuMzc1IDkyLjcgNTguMTU2MyA5Mi43IDYzLjAzMTNDOTIuNyA3NC41NjI1IDgzLjk4MTIgODMuMjgxMyA3MS40MTg3IDg0Ljg3NUM3NC42MDYyIDg2LjkzNzUgNzYuNzYyNSA5MS40Mzc1IDc2Ljc2MjUgOTYuNTkzOEw3Ni43NjI1IDEwNi4zNDRDNzYuNzYyNSAxMDkuMTU2IDc5LjEwNjIgMTEwLjc1IDgxLjkxODcgMTA5LjYyNUM5OC44ODc1IDEwMy4xNTYgMTEyLjIgODYuMTg3NSAxMTIuMiA2NS4xODc1QzExMi4yIDM4LjY1NjMgOTAuNjM3NSAxNyA2NC4xMDYyIDE3QzM3LjU3NSAxNyAxNi4yIDM4LjY1NjIgMTYuMiA2NS4xODc1QzE2LjIgODYgMjkuNDE4NyAxMDMuMjUgNDcuMjMxMiAxMDkuNzE5QzQ5Ljc2MjUgMTEwLjY1NiA1Mi4yIDEwOC45NjkgNTIuMiAxMDYuNDM4TDUyLjIgOTguOTM3NUM1MC44ODc1IDk5LjUgNDkuMiA5OS44NzUgNDcuNyA5OS44NzVDNDEuNTEyNSA5OS44NzUgMzcuODU2MiA5Ni41IDM1LjIzMTIgOTAuMjE4OEMzNC4yIDg3LjY4NzUgMzMuMDc1IDg2LjE4NzUgMzAuOTE4NyA4NS45MDYzQzI5Ljc5MzcgODUuODEyNSAyOS40MTg3IDg1LjM0MzggMjkuNDE4NyA4NC43ODEzQzI5LjQxODcgODMuNjU2MyAzMS4yOTM3IDgyLjgxMjUgMzMuMTY4NyA4Mi44MTI1QzM1Ljg4NzUgODIuODEyNSAzOC4yMzEyIDg0LjUgNDAuNjY4NyA4Ny45Njg4QzQyLjU0MzcgOTAuNjg3NSA0NC41MTI1IDkxLjkwNjMgNDYuODU2MiA5MS45MDYzQzQ5LjIgOTEuOTA2MyA1MC43IDkxLjA2MjUgNTIuODU2MiA4OC45MDYzQzU0LjQ1IDg3LjMxMjUgNTUuNjY4NyA4NS45MDYzIDU2Ljc5MzcgODQuOTY4OFoiIGZpbGw9IndoaXRlIi8+Cjwvc3ZnPgo=",
});

/**
 * Google's full-colour G on its sign-in square, the light square in light and the dark square in dark. Each PNG is the
 * whole button, its own bordered square edge to edge, so the tile draws it exactly as it is: shape "full".
 */
export const GOOGLE_ICON: ProviderIcon = Object.freeze({
  light:
    "data:image/png;base64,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",
  dark:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAABQCAYAAACOEfKtAAAACXBIWXMAABYlAAAWJQFJUiTwAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAOdEVYdFNvZnR3YXJlAEZpZ21hnrGWYwAACzdJREFUeAHtnVtsHNUdxr8zs1fHxs7FcYgS29DSQjBJkIA0QaVFVIAqFVKakkRN8lRIVSTAD9CHqiqopQ+0aqCgSkD7wkVAqwoiWvWFKoQ2tJAWhaShSpqktnMjdnDseL3ey8ycfv8zs87GkLDJ7KwDmi86nsuOZ+3ffuec//mf44nCFG16YtNXoXE7y0oNdCMWFLCDX3bAxcO9vb19U17ztWnTpjbY+LHWuB+xziil8FgAcsQcyxeBpy1s4e7SYqGAd97ejv7+fvT39SMW0DGvA9ctuw6Llyw2x8aRHm4UiAlzhs5jlV06OjKK5559DrKNdUrHPjiG1za/hje3von1G9ajta11qRJmQK+i+7rpvv/JhU/+6skY3ieI8HDX3d9FOpOBogst+CSx872dMbwaJIykiRPReCstdhpL5eCdt99BrNok/UOg2y1+MQClnseqTVWda7eFWKEUAwypGGBIxQBDKgYYUjHAkIoBhlQMMKRigCEVAwypGGBIxQBDKoELRNe3zMCK5mb0NGVwVTaL1oSFFts2r425LgZKZYw6Lrbl8nhrLIdtLBeCphVgZzqF1bPbsHHuHANLVb0m+4oTEJr5NnntyixfZxp4RctFwHwbh1wYiD8/2I+BYgHTpWkBKO76SXcH1syeBbgGFbOTwYtK9rV/qHVwSq6xzHXKSnKTxMJECmsyM7G2oxsvDR7Bowf3YaAwgUar4W3gxq5WvLv8EqyeRydZ2i/EpbU+8zdNwuXnbaf4sTOdbqd5yH2tsKb9Yry66Gqsbe9Ao9VQB/50MatrZxtQ5O9dJhXtAZ7fzlmWMobTnhc4DsaNAtYcKYvQkmQpP7JtjsG2kTdicdDJ0090d2NhKoFHDx9Go9QQB7amLWy+hfAuz/Ijc01Rtms4aMtj0WIkA2wSXpUjlelMCNP1/Gs4pwiXn4JXCAqrrpZPpcRmoRWtQefTCDXEga/ekUVPC8FMOP4JTwqPPYL0LDM7A9evxhadZVxo8Zznu0+L0+hQKEL1Sr77tGuc529duYqdSQkr9+7HqFzfIEUO8JFbbVzV5Rl4k56i3TQBKm2ZWgxPqrJloGlCM4BEgSuNG+Ua5fDQC27iIfhm8/pAifD2HDDbRipSgGuXaWy8SeCVyUz7LJTf6yptDqDchHGc7I8WHDx9bNjEebvyBZwMnNSasNHDediepiZs7Gg34Y/fs/gfyXTBE0UGsLNd44FvEVwTIdkJFh1EIgFI+MYSFw7ki/jF/hGGIyMfey8/gB435anBIaydMwsPzO9AZyoZVNvpgSeKDOCDdxbRuYAOKrNBT5CUAJS2nZ2Gac8EHk/86dAY7nt3GKNlr+Z7v3h82ATRjyyYjx8ePDJt8ESRAOzs8LD6lpJp4xnzEpxn3kkbiElGLjZcwntpbx69b5/faghx3vr9fZhuRQLwwXVFgtO+00wPyrqbcIwLPduCw8MdxzR6t3z6l5JEAnDF1XScrfzYzoLf/jHu0wRaZhmcSODuly+MZEBY1R3g9Us8dM6TPcuPRiQskU6WLvRYCkjjmb+6ODzcuFgtStUf4FKJ16S3CMIMy4x0jfscvl0pmcXmv3023CeqO8Cez8EEwpUxrMCTKqwZrrjMpLy+3cWRIafm+827+Zd+PC33McM7LzgOokAlAzvLnJUYs/KuldSYfI8UZ2wAQ/94HPVW3QF2XhwEyqb+Ssyn/d9Ugj8rge27z63qZnu+M7mS28SNqIIXyIDTwGkJRbk2eG/Bqoujnw6AC6X9q0TKvm/8XwS2SRTsOVA+p/u5qirfoc5yofrosfFhJbGTmQUr08rcQ317/rpnYy6acXpeT/lWMFtLuRjL17/zUDVcIz+VlboI9VbdHWiATSZAYfa1DPrNYKSMXK4+n1mlGk+tzme7NgrV3YGjY0Gi1CRLxW1s3k26yaUDy1j0+dqHbNWa6jI9ZXs2F0YFT1R/gLlKiskzztOew1BQti63ZSyYe35VWH/Ca3rKhZNJ7arilU6i3qo7wH/vkyrLUYcMhAlS4DmEV9JSHNy44twG/tpkX/VZLaaq6KopPXYFrsteuN4diKjubeC29yzcupzgzESRVFwtyWYwsUWACgsvLaOZHU1uvJamHzj6zDU1XdfUswatyx8I2kU/CtBVb+GePIgoVHeAu/YxWUC3ebSCwCtrKYDM3BZkvwn4xjcLePH5bE33c2r8xROtC8Tv/pxKVUxoNjwuDe5CFKp7FX5rZwLHcwoFVts8x8Hj/OFPEtwot8Pcfsjtl24rYmbH+XUmHye7bQFSV61kpoc+t9jmWq7JO0oW3PwjxeLBtxCFIpmVe+qVtAE3JuAIcaQK3nFyG2/SuPW++q0mSH35eyglJpi7LaKkigy+S4TIORjGnVrmUFgKh7YhCkUC8NlXMhiDOI+9MrcnBKAnEBUhWiw2ZvQoXHsvwmv5KrjX3IR8ModiMg8nWUQ5UYL8E4guUxjj+/8MZzSaNjASgGPsIASizHAIPNmOsG06QYAjbJVGdZIlhZk3pvCFH7QgOff8mmL3hq/DuWMDCukxZnnG6cI8SnaeTizAS5aYuC3D4xx07l9PIypFNifywgtNWPw1TnZLj0twOYLL0X0n+ZY5nWD1ZjVHFullLZjb3YGhl0dQeuN4Tff2Zs9EccN6eJcsYS+T4x1dE+7IlKjH/YS0fZzpsxlCqZFjKA38HVEpMoDjdOHvCfHmu/IERXicBx5nQmGc7htnUjWvM6ZMeGm47TOQ/v5ceKsuQ3nrELD7BFQ/g97xIPEwIwnd3gzvi/NRvvpyOJddwfmWZpYJM6tnEg5mqYfyg3czY+qZkn9hHaJUpPPCWzdnkJjrYdFtJeT5VgYeS57VV8oEXSgZ6qKXZJyYgNeegl7FjMkqOxhQ+HPHmm2m5vdpL8vR4Qx/WQdnq7Qli41kgkquMaNwBu7BMhEeOVuehjcS7TqZyFcm/OWZJqS6OTneYxl4EwQmpYgMA+s0waXhqBR/8YRJjGpTKjqVyRFnSTYHbNe0LO+wSnRf0gerJQNu+5GzrfzY7+g+qDd+g6jVkMVFr/8si6MHkgykpaRQJLiibJFikJ1k4M1WTEtW2T6VS54c02o/q2jCERlHO6ytZZYAolWkE4sM3FnsErPeDGPY46rnf4RGqCEAy2wPt/ba2P9HexJcic4TeGVCcyDV0AoyyxVy/sbPNAcjWgFo1sfIhDPhqZJxpACFCaJ5/ME+pB67n91/Y/7+uaHrAw/8toSRAxNoWd0MZ47AY/FsuieoupXU/xT5yW0/TeY70YeomB4TkDKJpVmSW7cg+4ffoZFq+BLf4S0TOLn7KLJ3EtQNLYSXDKquv4T3o6pUan9CiakJ40TF4ZqlHZMis/57EOnX3kRi7z40WtOyRtoZLGPsyX6ol49BfftSuFfMYQ/cfFr2pFq68lXaQxnjugSYz8PqG0T6lX/C3jOA6dK0rtLXQwXoX7/ve2/RLOgr50Avmm3iPm9OxmxFKs92Lsexbd8Y1FARid0fQv1nkOenb1FRRRfM34mo94dNqahxi3TDKf5LpZCKAYZUDDCkYoAhFQMMqRhgSMUAQyoGGFIxwJCKAYZUDDCkYoAhJQD7ZKeruwuxatO8eebvOMzjkAXgZjno6ooB1qprl13r7yi1w2KG/NXKyba2NsQ6u4RR5YHcnAl72Ort7X2Du49nMhms27AuhngWCRthZOThcXmuvkmo0oUPsTX8ijyh+5577zHPlJbHIsdP9vUl/UNnVyeWLbvOfwC3PAoeZIYp/xkBp2bl5H2IdWbReYT20Gn/GUG1gkfDP8T5/SUaeiliyZLhPrLYLP1F0ORN6v+M/vCD8nbXHAAAAABJRU5ErkJggg==",
  shape: "full",
});

// discord(), facebook(), x() and spotify() carry no mark: each shows the letter tile (review 15 section 3, REQ-0175). For each
// brand the rules were read from the brand's own page on 15 November 2026, and none says a sign-in button may carry its
// mark. A mark ships unmodified or not at all, and each rule below either asks for permission before any use it does not
// list or is silent on a sign-in button, so the letter tile stays until the brand's rule or its permission says otherwise.
// Nothing was downloaded: no file is shipped, so there is nothing to compare byte for byte.
//
//   Discord   discord.com/branding. Lists the marks as free to use "in color, black or white" to say you are a Discord user or
//             have a server, "Please do not edit, change, distort, recolor, or reconfigure the Discord logo", and "You must have
//             permission from Discord before using any of the Discord Marks or Brand Assets except as permitted here." Says
//             nothing of a sign-in button.
//   Facebook  meta.com/brand/resources/facebook/logo (the Facebook logo page; its download is behind a box saying the
//             guidelines were read and accepted). Lists the complete, unaltered logo in Facebook Blue with a white f, "Do not
//             recolor", "Do not connect any other words to the logo", and Meta's marks used "as provided in these guidelines or
//             with Meta's permission". Says nothing of a login button; the Facebook Login button page
//             (developers.facebook.com/docs/facebook-login/web/login-button) gives the SDK's own button, not a file.
//   X         about.x.com/en/who-we-are/brand-toolkit lists a black or white logo; the toolkit page and its partner PDF
//             (about.x.com/content/dam/about-twitter/x/brand-toolkit/x-brand-guidelines.pdf) did not open to this reader
//             (HTTP 403 and 402), so no rule was read and nothing was downloaded.
//   Spotify   developer.spotify.com/documentation/design. The full logo (icon and wordmark) is for Spotify metadata and
//             playback, "The logo should not be misinterpreted, modified, or added to", it must not be "paired with other
//             brands", and the page has no rule or file for a sign-in button.

// The six OpenID Connect presets of IMP-0106 (review 15 section 3, REQ-0175). Each brand's mark was downloaded from the
// brand's own page on 2026-11-14 and its usage rules read; where they allow it on a sign-in button and an official file
// fits, the file's bytes are below unchanged, and otherwise the preset sets no icon and its button shows the letter tile.
// TRADEMARKS.md records the same, owner by owner.

/**
 * Microsoft's four-square logo. Source: ms-symbollockup_mssymbol_19.svg, the "Microsoft logo" SVG of
 * https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-branding-in-apps (downloaded 2026-11-14).
 * Rule: that page gives the logo for "Sign in with Microsoft" buttons in apps, light or dark, and says not to alter
 * it. One file, drawn on both light and dark pages.
 */
export const MICROSOFT_ICON: ProviderIcon = Object.freeze({
  light:
    "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMSIgaGVpZ2h0PSIyMSIgdmlld0JveD0iMCAwIDIxIDIxIj48dGl0bGU+TVMtU3ltYm9sTG9ja3VwPC90aXRsZT48cmVjdCB4PSIxIiB5PSIxIiB3aWR0aD0iOSIgaGVpZ2h0PSI5IiBmaWxsPSIjZjI1MDIyIi8+PHJlY3QgeD0iMSIgeT0iMTEiIHdpZHRoPSI5IiBoZWlnaHQ9IjkiIGZpbGw9IiMwMGE0ZWYiLz48cmVjdCB4PSIxMSIgeT0iMSIgd2lkdGg9IjkiIGhlaWdodD0iOSIgZmlsbD0iIzdmYmEwMCIvPjxyZWN0IHg9IjExIiB5PSIxMSIgd2lkdGg9IjkiIGhlaWdodD0iOSIgZmlsbD0iI2ZmYjkwMCIvPjwvc3ZnPg==",
});

/**
 * Apple's logo-only Sign in with Apple artwork: the black Apple logo on its white square, the one file for light and dark
 * (review 15 section 5, Apple's tile). Source: Logo-Sign-in-with-Apple.dmg from https://developer.apple.com/design/resources/
 * (downloaded 2026-11-14), Sign in with Apple - Logo Only/SVG/Logo - SIWA - Logo-only - Black.svg, 1,817 bytes, unmodified
 * (Apple names the file by the colour of the logo; its square is white, which Apple calls the white style). Rule: Apple's
 * Human Interface Guidelines, Sign in with Apple, "Creating a custom Sign in with Apple button"
 * (https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple): a logo-only button uses only this
 * artwork, in the SVG unless the button is 44 x 44 pt (the PNG is for that size only), "Use a mask to change the default
 * square shape of the logo-only image", and "Never crop the Apple-provided artwork to decrease its built-in padding".
 * The white style is used in both themes: with the tile's own outline it is Apple's white outlined style on a light page
 * and its white style on a dark one. The file draws its 44 x 44 square inside a 56 x 56 canvas; the sign-in tile masks the
 * canvas to its own corner radius and draws that square at the tile's size, with the tile's outline: shape "square".
 */
export const APPLE_ICON: ProviderIcon = Object.freeze({
  light:
    "data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPHN2ZyB3aWR0aD0iNTZweCIgaGVpZ2h0PSI1NnB4IiB2aWV3Qm94PSIwIDAgNTYgNTYiIHZlcnNpb249IjEuMSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIiB4bWxuczp4bGluaz0iaHR0cDovL3d3dy53My5vcmcvMTk5OS94bGluayI+CiAgICA8IS0tIEdlbmVyYXRvcjogU2tldGNoIDYxICg4OTU4MSkgLSBodHRwczovL3NrZXRjaC5jb20gLS0+CiAgICA8dGl0bGU+QmxhY2sgTG9nbyBTcXVhcmU8L3RpdGxlPgogICAgPGRlc2M+Q3JlYXRlZCB3aXRoIFNrZXRjaC48L2Rlc2M+CiAgICA8ZyBpZD0iQmxhY2stTG9nby1TcXVhcmUiIHN0cm9rZT0ibm9uZSIgc3Ryb2tlLXdpZHRoPSIxIiBmaWxsPSJub25lIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiPgogICAgICAgIDxyZWN0IGlkPSJSZWN0YW5nbGUiIGZpbGw9IiNGRkZGRkYiIHg9IjYiIHk9IjYiIHdpZHRoPSI0NCIgaGVpZ2h0PSI0NCI+PC9yZWN0PgogICAgICAgIDxwYXRoIGQ9Ik0yOC4yMjI2NTYyLDIwLjM4NDYxNTQgQzI5LjA1NDY4NzUsMjAuMzg0NjE1NCAzMC4wOTc2NTYyLDE5LjgwNDgzMTUgMzAuNzE4NzUsMTkuMDMxNzg2NCBDMzEuMjgxMjUsMTguMzMxMjE0MiAzMS42OTE0MDYyLDE3LjM1MjgyOSAzMS42OTE0MDYyLDE2LjM3NDQ0MzcgQzMxLjY5MTQwNjIsMTYuMjQxNTc2NiAzMS42Nzk2ODc1LDE2LjEwODcwOTUgMzEuNjU2MjUsMTYgQzMwLjczMDQ2ODcsMTYuMDM2MjM2NSAyOS42MTcxODc1LDE2LjY0MDE3OCAyOC45NDkyMTg3LDE3LjQ0OTQ1OTYgQzI4LjQyMTg3NSwxOC4wNjU0OCAyNy45NDE0MDYyLDE5LjAzMTc4NjQgMjcuOTQxNDA2MiwyMC4wMjIyNTA1IEMyNy45NDE0MDYyLDIwLjE2NzE5NjQgMjcuOTY0ODQzOCwyMC4zMTIxNDI0IDI3Ljk3NjU2MjUsMjAuMzYwNDU3NyBDMjguMDM1MTU2MiwyMC4zNzI1MzY2IDI4LjEyODkwNjIsMjAuMzg0NjE1NCAyOC4yMjI2NTYyLDIwLjM4NDYxNTQgWiBNMjUuMjkyOTY4OCwzNSBDMjYuNDI5Njg3NSwzNSAyNi45MzM1OTM4LDM0LjIxNDg3NiAyOC4zNTE1NjI1LDM0LjIxNDg3NiBDMjkuNzkyOTY4OCwzNC4yMTQ4NzYgMzAuMTA5Mzc1LDM0Ljk3NTg0MjMgMzEuMzc1LDM0Ljk3NTg0MjMgQzMyLjYxNzE4NzUsMzQuOTc1ODQyMyAzMy40NDkyMTg4LDMzLjc5MjExNyAzNC4yMzQzNzUsMzIuNjMyNTQ5MyBDMzUuMTEzMjgxMiwzMS4zMDM4Nzc5IDM1LjQ3NjU2MjUsMjkuOTk5MzY0MyAzNS41LDI5LjkzODk3MDEgQzM1LjQxNzk2ODgsMjkuOTE0ODEyNSAzMy4wMzkwNjI1LDI4LjkxMjI2OTUgMzMuMDM5MDYyNSwyNi4wOTc5MDIxIEMzMy4wMzkwNjI1LDIzLjY1Nzk3ODQgMzQuOTE0MDYyNSwyMi41NTg4MDQ4IDM1LjAxOTUzMTIsMjIuNDc0MjUzIEMzMy43NzczNDM4LDIwLjYzODI3MDggMzEuODkwNjI1LDIwLjU4OTk1NTUgMzEuMzc1LDIwLjU4OTk1NTUgQzI5Ljk4MDQ2ODgsMjAuNTg5OTU1NSAyOC44NDM3NSwyMS40NTk2MzEzIDI4LjEyODkwNjIsMjEuNDU5NjMxMyBDMjcuMzU1NDY4OCwyMS40NTk2MzEzIDI2LjMzNTkzNzUsMjAuNjM4MjcwOCAyNS4xMjg5MDYyLDIwLjYzODI3MDggQzIyLjgzMjAzMTIsMjAuNjM4MjcwOCAyMC41LDIyLjU5NTA0MTMgMjAuNSwyNi4yOTExNjM0IEMyMC41LDI4LjU4NjE0MTEgMjEuMzY3MTg3NSwzMS4wMTM5ODYgMjIuNDMzNTkzOCwzMi41ODQyMzM5IEMyMy4zNDc2NTYyLDMzLjkxMjkwNTMgMjQuMTQ0NTMxMiwzNSAyNS4yOTI5Njg4LDM1IFoiIGlkPSLvo78iIGZpbGw9IiMwMDAwMDAiIGZpbGwtcnVsZT0ibm9uemVybyI+PC9wYXRoPgogICAgPC9nPgo8L3N2Zz4=",
  shape: "square",
});

/**
 * Twitch's Glitch in Twitch Purple. Source: Twitch-Brand.zip from https://brand.twitch.com/ (downloaded 2026-11-14),
 * Twitch Brand/Twitch Logos/02. Glitch/01. Twitch Purple/glitch_flat_purple.svg. Rule: the zip's Logo Usage Guidelines
 * (Speedrun Edition, v3.0, 12.14.23) set no limit on naming Twitch on a sign-in button and forbid stretching, effects,
 * imagery inside it, low resolution and colours outside the core palette or with too little contrast; Twitch Purple
 * is a core colour and is shown there on light and black backgrounds. One file, drawn on both light and dark pages.
 */
export const TWITCH_ICON: ProviderIcon = Object.freeze({
  light:
    "data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0idXRmLTgiPz4KPCEtLSBHZW5lcmF0b3I6IEFkb2JlIElsbHVzdHJhdG9yIDIzLjAuNiwgU1ZHIEV4cG9ydCBQbHVnLUluIC4gU1ZHIFZlcnNpb246IDYuMDAgQnVpbGQgMCkgIC0tPgo8c3ZnIHZlcnNpb249IjEuMSIgaWQ9IkxheWVyXzEiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgeG1sbnM6eGxpbms9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHg9IjBweCIgeT0iMHB4IgoJIHZpZXdCb3g9IjAgMCAyNDAwIDI4MDAiIHN0eWxlPSJlbmFibGUtYmFja2dyb3VuZDpuZXcgMCAwIDI0MDAgMjgwMDsiIHhtbDpzcGFjZT0icHJlc2VydmUiPgo8c3R5bGUgdHlwZT0idGV4dC9jc3MiPgoJLnN0MHtmaWxsOiNGRkZGRkY7fQoJLnN0MXtmaWxsOiM5MTQ2RkY7fQo8L3N0eWxlPgo8dGl0bGU+QXNzZXQgMjwvdGl0bGU+CjxnPgoJPHBvbHlnb24gY2xhc3M9InN0MCIgcG9pbnRzPSIyMjAwLDEzMDAgMTgwMCwxNzAwIDE0MDAsMTcwMCAxMDUwLDIwNTAgMTA1MCwxNzAwIDYwMCwxNzAwIDYwMCwyMDAgMjIwMCwyMDAgCSIvPgoJPGc+CgkJPGcgaWQ9IkxheWVyXzEtMiI+CgkJCTxwYXRoIGNsYXNzPSJzdDEiIGQ9Ik01MDAsMEwwLDUwMHYxODAwaDYwMHY1MDBsNTAwLTUwMGg0MDBsOTAwLTkwMFYwSDUwMHogTTIyMDAsMTMwMGwtNDAwLDQwMGgtNDAwbC0zNTAsMzUwdi0zNTBINjAwVjIwMGgxNjAwCgkJCQlWMTMwMHoiLz4KCQkJPHJlY3QgeD0iMTcwMCIgeT0iNTUwIiBjbGFzcz0ic3QxIiB3aWR0aD0iMjAwIiBoZWlnaHQ9IjYwMCIvPgoJCQk8cmVjdCB4PSIxMTUwIiB5PSI1NTAiIGNsYXNzPSJzdDEiIHdpZHRoPSIyMDAiIGhlaWdodD0iNjAwIi8+CgkJPC9nPgoJPC9nPgo8L2c+Cjwvc3ZnPgo=",
});

// gitlab(): no icon, the letter tile. Source: https://about.gitlab.com/press/press-kit/ (2026-11-14) offers the tanuki,
// but GitLab's Trademark Guidelines (https://handbook.gitlab.com/handbook/marketing/brand-experience/trademark-guidelines/)
// permit no use of the Logos beyond distributing unmodified GitLab software and say requests to use them on
// "website/application sign-in buttons" will generally be refused.
//
// slack(): no icon, the letter tile. Slack's button guidelines (https://docs.slack.dev/authentication/sign-in-with-slack/,
// 2026-11-14) allow an icon button of the Slack logo alone, and its brand terms
// (https://slack.com/terms-of-service/slack-brand) allow only the files of the Slack Brand folder, but that folder
// (https://salesforce.widencollective.com/c/yn6bxnam, linked from https://slack.com/media-kit) hands out files only
// after a download licence is accepted, which this task did not do; Slack's own sign-in assets are text buttons that do
// not fit a tile. The mark can be added from that folder once its licence is accepted.
//
// linkedin(): no icon, the letter tile. LinkedIn's brand guidelines (https://brand.linkedin.com/policies and
// https://brand.linkedin.com/in-logo, 2026-11-14) allow developers the [in] logo only as a Share button or a
// follow-company widget, and any other use only with LinkedIn's written permission.
