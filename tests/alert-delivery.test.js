/* eslint-env node */
// Tests for sending low-stock alert emails safely across webhook retries.
//
//   npm test
//     Runs against an in-memory database and a fake Resend. No network.
//
//   STOCKNUDGE_TEST_DB=1 node --env-file=.env --test tests/
//     Runs the same tests against the database in .env (use the development
//     database only). Test rows use made-up shop names and are deleted after.
//     Resend is still faked: these tests never send real email.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  deliverLowStockAlert,
  isRetryableSendError,
  idempotencyKeyFor,
  ALERT_STATUS,
  MAX_ATTEMPTS,
  SEND_TIMEOUT_MS,
  STALE_SENDING_MS,
  RETRY_WINDOW_MS,
} from "../app/alert-delivery.server.js";
import { createFakeDb } from "./support/fake-db.js";
import { createFakeResend } from "./support/fake-resend.js";

const useRealDb = process.env.STOCKNUDGE_TEST_DB === "1";
const RUN = `t${Date.now().toString(36)}`;
const SHOP_PREFIX = `stocknudge-test-${RUN}-`;

let db;
let realPrisma;
if (useRealDb) {
  const { PrismaClient } = await import("@prisma/client");
  realPrisma = new PrismaClient();
  const faults = { failNextTransaction: false };
  db = {
    faults,
    lowStockAlert: realPrisma.lowStockAlert,
    sentAlert: realPrisma.sentAlert,
    $transaction: (calls) => {
      if (faults.failNextTransaction) {
        faults.failNextTransaction = false;
        return Promise.reject(new Error("simulated transaction failure"));
      }
      return realPrisma.$transaction(calls);
    },
  };
  after(async () => {
    const where = { shop: { startsWith: SHOP_PREFIX } };
    await realPrisma.sentAlert.deleteMany({ where });
    await realPrisma.lowStockAlert.deleteMany({ where });
    await realPrisma.$disconnect();
  });
} else {
  db = createFakeDb();
}

let shopCounter = 0;
const newShop = () => `${SHOP_PREFIX}${++shopCounter}.myshopify.com`;
const ITEM = "gid://shopify/InventoryItem/111";

function emailFor(shop, quantity = 3) {
  return {
    to: `owner@${shop}`,
    subject: `Low stock: Mug (${quantity} left)`,
    html: `<p>Mug has ${quantity} left</p>`,
    text: `Mug has ${quantity} left`,
  };
}

const deliver = (resend, shop, { item = ITEM, quantity = 3 } = {}) =>
  deliverLowStockAlert({
    db,
    send: resend.send,
    shop,
    inventoryItemId: item,
    buildEmail: () => emailFor(shop, quantity),
  });

const alertRow = (shop, item = ITEM) =>
  db.lowStockAlert.findUnique({
    where: { shop_inventoryItemId: { shop, inventoryItemId: item } },
  });
const countedEmails = (shop) => db.sentAlert.count({ where: { shop } });
// Make the alert look older, as if time had passed.
const age = (shop, data) =>
  db.lowStockAlert.updateMany({ where: { shop, inventoryItemId: ITEM }, data });

test("successful email: alert becomes SENT and is counted once", async () => {
  const shop = newShop();
  const resend = createFakeResend();

  const result = await deliver(resend, shop);

  assert.deepEqual(result, { status: 200, outcome: "sent" });
  const row = await alertRow(shop);
  assert.equal(row.status, ALERT_STATUS.SENT);
  assert.equal(row.attempts, 1);
  assert.equal(row.resendId, resend.delivered[0].id);
  assert.ok(row.sentAt);
  assert.equal(row.emailPayload, null, "frozen copy is cleared once sent");
  assert.equal(resend.delivered.length, 1);
  assert.equal(resend.delivered[0].to, `owner@${shop}`);
  assert.equal(resend.calls[0].options.idempotencyKey, idempotencyKeyFor(row.id));
  assert.equal(resend.calls[0].options.timeoutMs, SEND_TIMEOUT_MS);
  assert.equal(await countedEmails(shop), 1);
});

test("Resend failure: alert stays retryable and Shopify is told to retry", async () => {
  const shop = newShop();
  const resend = createFakeResend().fail(500);

  const result = await deliver(resend, shop);

  assert.deepEqual(result, { status: 500, outcome: "failed-retryable" });
  const row = await alertRow(shop);
  assert.equal(row.status, ALERT_STATUS.FAILED);
  assert.equal(row.lastError, "500 application_error");
  assert.ok(row.emailPayload, "frozen copy kept for the retry");
  assert.equal(resend.delivered.length, 0);
  assert.equal(await countedEmails(shop), 0, "failed sends aren't counted");
});

test("webhook retry: a failed email gets another attempt with the same key and email", async () => {
  const shop = newShop();
  const resend = createFakeResend().fail(429, "rate_limit_exceeded");

  assert.equal((await deliver(resend, shop, { quantity: 3 })).status, 500);
  // Stock dropped again before Shopify retried: the retry still sends the
  // original email, because Resend rejects a reused key with a changed body.
  const retry = await deliver(resend, shop, { quantity: 1 });

  assert.deepEqual(retry, { status: 200, outcome: "sent" });
  assert.equal(resend.calls.length, 2);
  assert.equal(
    resend.calls[0].options.idempotencyKey,
    resend.calls[1].options.idempotencyKey,
  );
  assert.deepEqual(resend.calls[0].email, resend.calls[1].email);
  assert.equal(resend.delivered.length, 1);
  const row = await alertRow(shop);
  assert.equal(row.status, ALERT_STATUS.SENT);
  assert.equal(row.attempts, 2);
  assert.equal(await countedEmails(shop), 1);
});

test("timeout after Resend accepted the email: the retry doesn't send a duplicate", async () => {
  const shop = newShop();
  const resend = createFakeResend().failAfterAccept();

  const first = await deliver(resend, shop);
  assert.deepEqual(first, { status: 500, outcome: "failed-retryable" });
  assert.equal((await alertRow(shop)).lastError, "no response application_error");
  assert.equal(resend.delivered.length, 1, "Resend did accept it");

  const retry = await deliver(resend, shop);

  assert.deepEqual(retry, { status: 200, outcome: "sent" });
  assert.equal(resend.calls.length, 2);
  assert.equal(resend.delivered.length, 1, "still only one real email");
  assert.equal((await alertRow(shop)).resendId, resend.delivered[0].id);
  assert.equal(await countedEmails(shop), 1);
});

test("duplicate webhook after sending: no second email", async () => {
  const shop = newShop();
  const resend = createFakeResend();

  await deliver(resend, shop);
  const again = await deliver(resend, shop);
  const thirdStillLow = await deliver(resend, shop, { quantity: 0 });

  assert.deepEqual(again, { status: 200, outcome: "already-sent" });
  assert.deepEqual(thirdStillLow, { status: 200, outcome: "already-sent" });
  assert.equal(resend.calls.length, 1);
  assert.equal(await countedEmails(shop), 1);
});

test("concurrent webhook requests: only one sends", async () => {
  const shop = newShop();
  const resend = createFakeResend();
  const release = resend.hold(); // the first send waits until released

  const runs = Array.from({ length: 5 }, () => deliver(resend, shop));
  // Let the other four finish while the first send is still in flight, then
  // let it complete (with a fallback so a bug can't hang the test).
  let settled = 0;
  runs.forEach((run) =>
    run.finally(() => {
      if (++settled === 4) release();
    }),
  );
  setTimeout(release, 5000).unref();
  const results = await Promise.all(runs);

  assert.equal(resend.calls.length, 1, "exactly one request reached Resend");
  assert.equal(resend.delivered.length, 1);
  assert.equal(results.filter((r) => r.outcome === "sent").length, 1);
  for (const r of results.filter((r) => r.outcome !== "sent")) {
    assert.ok(
      ["in-progress", "already-sent"].includes(r.outcome),
      `unexpected outcome ${r.outcome}`,
    );
    assert.ok(r.status === 503 || r.status === 200);
  }
  assert.equal((await alertRow(shop)).status, ALERT_STATUS.SENT);
  assert.equal(await countedEmails(shop), 1);
});

test("permanent error: gives up at once and later webhooks don't retry", async () => {
  const shop = newShop();
  const resend = createFakeResend().fail(422, "validation_error");

  const first = await deliver(resend, shop);
  const later = await deliver(resend, shop);

  assert.deepEqual(first, { status: 200, outcome: "failed-permanent" });
  assert.deepEqual(later, { status: 200, outcome: "gave-up" });
  assert.equal(resend.calls.length, 1);
  const row = await alertRow(shop);
  assert.equal(row.status, ALERT_STATUS.GAVE_UP);
  assert.equal(row.lastError, "422 validation_error");
});

test("temporary errors stop after the attempt limit", async () => {
  const shop = newShop();
  const resend = createFakeResend();
  for (let i = 0; i < MAX_ATTEMPTS + 3; i++) resend.fail(503, "service_unavailable");

  const statuses = [];
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
    statuses.push((await deliver(resend, shop)).status);
  }

  assert.equal(resend.calls.length, MAX_ATTEMPTS);
  assert.deepEqual(statuses.slice(0, MAX_ATTEMPTS), Array(MAX_ATTEMPTS).fill(500));
  assert.deepEqual(statuses.slice(MAX_ATTEMPTS), [200, 200]);
  assert.equal((await alertRow(shop)).status, ALERT_STATUS.GAVE_UP);
});

test("no retries once Resend's 24-hour idempotency window could have passed", async () => {
  const shop = newShop();
  const resend = createFakeResend().failAfterAccept();
  await deliver(resend, shop);
  await age(shop, { alertedAt: new Date(Date.now() - RETRY_WINDOW_MS - 60_000) });

  const late = await deliver(resend, shop);

  assert.deepEqual(late, { status: 200, outcome: "gave-up" });
  assert.equal(resend.calls.length, 1, "no risk of a duplicate after the key expires");
  assert.equal((await alertRow(shop)).status, ALERT_STATUS.GAVE_UP);
});

test("a request that crashed mid-send is resumed once it's stale, without a duplicate", async () => {
  const shop = newShop();
  const resend = createFakeResend().failAfterAccept();
  await deliver(resend, shop);
  // Simulate a crash: the row is left in SENDING.
  await age(shop, { status: ALERT_STATUS.SENDING, lastAttemptAt: new Date() });

  const tooSoon = await deliver(resend, shop);
  assert.deepEqual(tooSoon, { status: 503, outcome: "in-progress" });

  await age(shop, { lastAttemptAt: new Date(Date.now() - STALE_SENDING_MS - 1000) });
  const resumed = await deliver(resend, shop);

  assert.deepEqual(resumed, { status: 200, outcome: "sent" });
  assert.equal(resend.delivered.length, 1);
  assert.equal(await countedEmails(shop), 1);
});

test("email accepted but saving the result fails: the retry records it once, no duplicate", async () => {
  const shop = newShop();
  const resend = createFakeResend();
  db.faults.failNextTransaction = true;

  const first = await deliver(resend, shop);
  assert.deepEqual(first, { status: 500, outcome: "sent-not-recorded" });
  assert.equal(await countedEmails(shop), 0);

  await age(shop, { lastAttemptAt: new Date(Date.now() - STALE_SENDING_MS - 1000) });
  const retry = await deliver(resend, shop);

  assert.deepEqual(retry, { status: 200, outcome: "sent" });
  assert.equal(resend.delivered.length, 1);
  assert.equal(await countedEmails(shop), 1);
  assert.equal((await alertRow(shop)).status, ALERT_STATUS.SENT);
});

test("restock then low again is a new alert with a new key", async () => {
  const shop = newShop();
  const resend = createFakeResend();
  await deliver(resend, shop);
  const firstKey = resend.calls[0].options.idempotencyKey;
  // What the webhook does when stock goes back above the threshold.
  await db.lowStockAlert.deleteMany({ where: { shop, inventoryItemId: ITEM } });

  const again = await deliver(resend, shop);

  assert.equal(again.outcome, "sent");
  assert.notEqual(resend.calls[1].options.idempotencyKey, firstKey);
  assert.equal(resend.delivered.length, 2);
  assert.equal(await countedEmails(shop), 2);
});

test("one store's alert can't affect another store's", async () => {
  const shopA = newShop();
  const shopB = newShop();
  const resend = createFakeResend().fail(500);

  // Same inventory item id in both stores; A's send fails, B's succeeds.
  assert.equal((await deliver(resend, shopA)).status, 500);
  assert.equal((await deliver(resend, shopB)).outcome, "sent");

  const rowA = await alertRow(shopA);
  const rowB = await alertRow(shopB);
  assert.equal(rowA.status, ALERT_STATUS.FAILED);
  assert.equal(rowB.status, ALERT_STATUS.SENT);
  assert.notEqual(resend.calls[0].options.idempotencyKey, resend.calls[1].options.idempotencyKey);
  assert.equal(resend.delivered[0].to, `owner@${shopB}`);
  assert.equal(await countedEmails(shopA), 0);
  assert.equal(await countedEmails(shopB), 1);

  // A's retry sends A's own email, to A.
  assert.equal((await deliver(resend, shopA)).outcome, "sent");
  assert.equal(resend.delivered[1].to, `owner@${shopA}`);
});

test("race: a request that loses the claim doesn't give up on an alert that just failed", async () => {
  // Y claims the alert and starts sending. X arrives and can't claim it. Y's
  // send then fails with a temporary error (FAILED). X re-reads the alert
  // only after that. X must not mark it GAVE_UP.
  const shop = newShop();
  const resend = createFakeResend();

  let releaseY;
  const yMayFinish = new Promise((resolve) => (releaseY = resolve));
  let yIsSending;
  const ySendStarted = new Promise((resolve) => (yIsSending = resolve));
  const ySend = async () => {
    yIsSending();
    await yMayFinish;
    throw Object.assign(new Error("Resend unavailable"), {
      statusCode: 503,
      code: "service_unavailable",
    });
  };

  const y = deliverLowStockAlert({
    db,
    send: ySend,
    shop,
    inventoryItemId: ITEM,
    buildEmail: () => emailFor(shop),
  });
  await ySendStarted;

  // X's database: the same, except that X's re-read of the alert (by id,
  // after its claim failed) waits until Y has finished failing.
  const real = db.lowStockAlert;
  const xDb = {
    ...db,
    lowStockAlert: {
      create: (args) => real.create(args),
      updateMany: (args) => real.updateMany(args),
      deleteMany: (args) => real.deleteMany(args),
      findUnique: async (args) => {
        if (args.where.id) {
          releaseY();
          await y;
        }
        return real.findUnique(args);
      },
    },
  };
  const x = await deliverLowStockAlert({
    db: xDb,
    send: resend.send,
    shop,
    inventoryItemId: ITEM,
    buildEmail: () => emailFor(shop),
  });

  assert.deepEqual(await y, { status: 500, outcome: "failed-retryable" });
  assert.deepEqual(x, { status: 503, outcome: "retry-later" });
  assert.equal(resend.calls.length, 0, "X never sent");
  let row = await alertRow(shop);
  assert.equal(row.status, ALERT_STATUS.FAILED, "still retryable, not GAVE_UP");
  assert.equal(row.attempts, 1);

  // A later webhook (e.g. Shopify's retry) retries it and sends it.
  const retry = await deliver(resend, shop);
  assert.deepEqual(retry, { status: 200, outcome: "sent" });
  assert.equal(resend.delivered.length, 1);
  row = await alertRow(shop);
  assert.equal(row.status, ALERT_STATUS.SENT);
  assert.equal(row.attempts, 2);
  assert.equal(await countedEmails(shop), 1);
});

test("which Resend errors are retried", () => {
  const err = (statusCode, code) => ({ statusCode, code });
  const retried = [
    [null, "application_error"], // timeout / network: outcome unknown
    [undefined, undefined], // unexpected error, e.g. MAIL_FROM missing
    [429, "rate_limit_exceeded"],
    [429, "daily_quota_exceeded"],
    [500, "application_error"],
    [503, "service_unavailable"],
    [409, "concurrent_idempotent_requests"],
  ];
  const notRetried = [
    [400, "invalid_idempotency_key"],
    [401, "missing_api_key"],
    [403, "invalid_api_key"],
    [422, "validation_error"],
    [409, "invalid_idempotent_request"],
  ];
  for (const [s, c] of retried) assert.equal(isRetryableSendError(err(s, c)), true, `${s} ${c}`);
  for (const [s, c] of notRetried) assert.equal(isRetryableSendError(err(s, c)), false, `${s} ${c}`);
});
