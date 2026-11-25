# @evo-auth/react

React provider, hooks and components for Evo Auth: the signed-in state, token refresh across tabs, and ready-made sign-in and profile screens.

## Install

```
npm install @evo-auth/react @evo-auth/core
```

## Mount

Wrap your app in `AuthProvider`, with the state and public config your server read:

```ts mount=node
import { createElement, type ComponentProps } from "react";
import { AuthProvider } from "@evo-auth/react";

export function Root(props: ComponentProps<typeof AuthProvider>) {
  return createElement(AuthProvider, props);
}
```

## Links

<!-- docs-links:start -->
- [Documentation](https://weyaisoft.github.io/evo-auth-docs/)
- [Changelog](https://weyaisoft.github.io/evo-auth-docs/changelog)
<!-- docs-links:end -->
