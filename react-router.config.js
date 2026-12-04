/* eslint-env node */
// React Router 7.18+ rejects form submissions (actions) when the browser's
// origin (https://...) doesn't exactly match the URL the server sees. Behind
// the Shopify CLI tunnel and Render, HTTPS ends before the app, so the server
// sees http:// and every Settings save failed with "Bad Request".
// Listing our own hosts here keeps that protection for every other site.
const appHost = (() => {
  const url = process.env.SHOPIFY_APP_URL || process.env.HOST;
  try {
    return url ? new URL(url).host : null;
  } catch {
    return null;
  }
})();

/** @type {import("@react-router/dev/config").Config} */
export default {
  allowedActionOrigins: [
    // The current dev tunnel (changes on each `shopify app dev`).
    appHost,
    // Production.
    "app.stocknudge.app",
  ].filter(Boolean),
};
