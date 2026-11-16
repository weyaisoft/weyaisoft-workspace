# A next-app block without its file

A block of an app must say which file of the app it is, so the check must fail instead of guessing.

```ts mount=next-app
export const proxy = (request: Request): Response => new Response(request.url);
```
