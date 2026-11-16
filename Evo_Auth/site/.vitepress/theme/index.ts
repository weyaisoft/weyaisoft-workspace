// SPDX-License-Identifier: MIT
// VitePress's default layout without its bundled font, dressed in the product's own tokens (generated/tokens.css,
// read from @evo-auth/react's stylesheet at build time) and the mapping in style.css.
import DefaultTheme from "vitepress/theme-without-fonts";
import "../generated/tokens.css";
import "./style.css";
import Layout from "./Layout.vue";

export default { extends: DefaultTheme, Layout };
