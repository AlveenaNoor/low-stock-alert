/* eslint-env node */
/* global globalThis */
// Checks that sendMail() passes the idempotency key and timeout through the
// real Resend SDK, by replacing the network (fetch). No email is sent.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const realFetch = globalThis.fetch;
const saved = {};
let sendMail;
let lastRequest;

before(async () => {
  for (const key of ["RESEND_API_KEY", "MAIL_FROM"]) saved[key] = process.env[key];
  process.env.RESEND_API_KEY = "re_test_not_a_real_key";
  process.env.MAIL_FROM = "Stocknudge <alerts@example.com>";
  ({ sendMail } = await import("../app/mail.server.js"));
});

after(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const email = { to: "owner@example.com", subject: "Low stock", html: "<p>x</p>", text: "x" };

test("sends the idempotency key header and returns Resend's id", async () => {
  globalThis.fetch = async (url, options) => {
    lastRequest = { url, options };
    return new Response(JSON.stringify({ id: "email_123" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const result = await sendMail(email, {
    idempotencyKey: "low-stock-alert/abc",
    timeoutMs: 3000,
  });

  assert.deepEqual(result, { messageId: "email_123" });
  assert.equal(lastRequest.options.headers.get("Idempotency-Key"), "low-stock-alert/abc");
  assert.ok(lastRequest.options.signal, "a timeout signal is attached");
  const body = JSON.parse(lastRequest.options.body);
  assert.equal(body.to, "owner@example.com");
  assert.equal(body.from, "Stocknudge <alerts@example.com>");
});

test("a request that runs past the timeout fails with 'no response'", async () => {
  // Never answers; only stops when the timeout aborts it.
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });

  const started = Date.now();
  await assert.rejects(sendMail(email, { idempotencyKey: "k", timeoutMs: 200 }), (error) => {
    assert.equal(error.statusCode, null);
    assert.equal(error.code, "application_error");
    return true;
  });
  assert.ok(Date.now() - started < 2000, "gave up near the timeout");
});

test("a Resend error keeps its status and code", async () => {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ statusCode: 429, name: "rate_limit_exceeded", message: "Too many requests" }),
      { status: 429, headers: { "content-type": "application/json" } },
    );

  await assert.rejects(sendMail(email, { idempotencyKey: "k" }), (error) => {
    assert.equal(error.statusCode, 429);
    assert.equal(error.code, "rate_limit_exceeded");
    assert.ok(!error.message.includes("re_test_not_a_real_key"), "API key never in errors");
    return true;
  });
});
