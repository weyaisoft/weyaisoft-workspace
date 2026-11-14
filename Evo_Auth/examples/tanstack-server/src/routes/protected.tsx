// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// A page only signed-in users see. Signed out, RedirectToSignIn sends the browser to the sign-in page, with redirect
// set to this page, and nothing of the page renders first. Signed in, it shows who the app server says you are: the
// user getAuth read from the session cookie it verified, handed over by a server function.

import { RedirectToSignIn, SignedIn, SignedOut } from "@evo-auth/react";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import type { ReactNode } from "react";

import { middlewareAuthState } from "../lib/auth-state.js";

const whoami = createServerFn().handler(({ context }) => {
  const auth = middlewareAuthState(context);
  return auth.state === "signed-in" ? { name: auth.user.name, userId: auth.user.id } : null;
});

export const Route = createFileRoute("/protected")({
  loader: () => whoami(),
  component: ProtectedPage,
});

function ProtectedPage(): ReactNode {
  const identity = Route.useLoaderData();
  return (
    <>
      <SignedOut>
        <RedirectToSignIn />
      </SignedOut>
      <SignedIn>
        <h1>Protected</h1>
        <p>Only signed-in users see this page. This is who the app server says you are:</p>
        {identity === null ? (
          <p>The app server did not accept the sign-in.</p>
        ) : (
          <dl className="facts">
            <dt>Name</dt>
            <dd>{identity.name}</dd>
            <dt>User id</dt>
            <dd>{identity.userId}</dd>
          </dl>
        )}
      </SignedIn>
    </>
  );
}
