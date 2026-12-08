/* eslint-env node */
// The public homepage (/) must never ask for a shop domain: Shopify App Store
// requirement 2.3.1. Loads the real route file through Vite (for its JSX and
// CSS module) and renders it to HTML.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
let vite;
let route;
let renderHomepage;

before(async () => {
  vite = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false },
    esbuild: { jsx: "automatic" },
  });
  route = await vite.ssrLoadModule("/app/routes/_index/route.jsx");
  // Rendering happens inside a Vite-loaded helper so the page and the
  // renderer share one copy of React Router.
  ({ renderHomepage } = await vite.ssrLoadModule(
    "/tests/support/render-homepage.js",
  ));
});

after(async () => {
  await vite?.close();
});

test("homepage has no shop-domain form", () => {
  const html = renderHomepage();

  assert.doesNotMatch(html, /<form/i);
  assert.doesNotMatch(html, /<input/i);
  assert.doesNotMatch(html, /name="shop"/i);
  assert.doesNotMatch(html, /shop domain/i);
  assert.doesNotMatch(html, /myshopify\.com/i);
  assert.doesNotMatch(html, /log in/i);
});

test("homepage keeps the app name, description, features and privacy link", () => {
  const html = renderHomepage();

  assert.match(html, /<h1[^>]*>Stocknudge-Low Stock Alert<\/h1>/);
  assert.match(html, /Get an email the moment a product runs low/);
  assert.match(html, /Email alerts/);
  assert.match(html, /Low stock dashboard/);
  assert.match(html, /Your threshold/);
  assert.match(html, /<a[^>]*href="\/privacy"[^>]*>Privacy policy<\/a>/);
});

test("visits from Shopify with ?shop= still go into the app", async () => {
  const request = new Request(
    "https://app.example/?shop=test.myshopify.com&host=abc",
  );
  await assert.rejects(route.loader({ request }), (response) => {
    assert.ok(response instanceof Response);
    assert.equal(response.status, 302);
    assert.equal(
      response.headers.get("Location"),
      "/app?shop=test.myshopify.com&host=abc",
    );
    return true;
  });
});

test("a plain visit to / just shows the page", async () => {
  const result = await route.loader({ request: new Request("https://app.example/") });
  assert.equal(result, null);
});
