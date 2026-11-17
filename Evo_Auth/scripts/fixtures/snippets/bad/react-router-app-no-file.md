# A react-router-app block without its file

A block of an app must say which file of the app it is, so the check must fail instead of guessing.

```ts mount=react-router-app
export const loader = (): Response => new Response("nothing");
```
