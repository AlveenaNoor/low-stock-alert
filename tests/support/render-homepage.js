/* eslint-env node */
// Loaded through Vite by tests/landing.test.js, together with the homepage
// route, so the page and the renderer share one copy of React Router.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import Homepage from "../../app/routes/_index/route.jsx";

export function renderHomepage() {
  const Stub = createRoutesStub([
    { path: "/", Component: Homepage, loader: () => null, HydrateFallback: () => null },
    { path: "/privacy", Component: () => null },
  ]);
  // React Router's test router uses useLayoutEffect, which React warns about
  // when rendering on the server. That warning is about the test harness, not
  // the page, so hide only it.
  const consoleError = console.error;
  console.error = (message, ...rest) => {
    if (String(message).includes("useLayoutEffect does nothing on the server")) return;
    consoleError(message, ...rest);
  };
  try {
    return renderToString(
      createElement(Stub, {
        initialEntries: ["/"],
        hydrationData: { loaderData: { 0: null } },
      }),
    );
  } finally {
    console.error = consoleError;
  }
}
