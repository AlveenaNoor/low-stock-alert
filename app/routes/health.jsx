// GET /health: tells the hosting provider (and uptime monitors) that the
// server is running. It deliberately skips the database, Shopify and email,
// so frequent checks stay fast, have no side effects, and don't keep the Neon
// database awake (which would use up its free compute hours).
export const loader = () =>
  new Response("ok", {
    status: 200,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
