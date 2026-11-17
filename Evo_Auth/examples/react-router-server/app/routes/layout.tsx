// SPDX-License-Identifier: MIT
// The layout every page renders in: the header and the page's content. Its error page shows a 404 (the splat route), a
// 405 and any failure of a page's loader inside the same layout. Because this route, and not the root, is the nearest
// error boundary, React Router still runs the root loader for those requests, so the error page has the auth state and
// the header shows who is signed in.

import type { ReactNode } from "react";
import { Link, Outlet, isRouteErrorResponse, useRouteError } from "react-router";

import { Header } from "../components/header.js";

export default function PageLayout(): ReactNode {
  return (
    <>
      <Header />
      <main className="content">
        <Outlet />
      </main>
    </>
  );
}

export function ErrorBoundary(): ReactNode {
  const error = useRouteError();
  const status = isRouteErrorResponse(error) ? error.status : 500;
  return (
    <>
      <Header />
      <main className="content">
        <h1>{status === 404 ? "Page not found" : status === 405 ? "Not allowed here" : "Something went wrong"}</h1>
        <p>{status === 404 ? "There is no page at this address." : status === 405 ? "This page doesn't take that kind of request." : "The page couldn't be shown. Try again."}</p>
        <p>
          <Link to="/">Go to the home page</Link>
        </p>
      </main>
    </>
  );
}
