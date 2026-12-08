/* eslint-env node */
// Tests for Shopify's compliance webhooks, especially shop/redact deleting a
// shop's data. HMAC verification happens before this code, in the route, via
// Shopify's library.
//
//   npm test                         in-memory database
//   STOCKNUDGE_TEST_DB=1 node --env-file=.env --test tests/compliance.test.js
//                                    the database in .env (development only);
//                                    test rows use made-up shops and are
//                                    deleted afterwards

import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  deleteShopData,
  handleComplianceWebhook,
} from "../app/compliance.server.js";
import { createFakeDb } from "./support/fake-db.js";

const useRealDb = process.env.STOCKNUDGE_TEST_DB === "1";
const SHOP_PREFIX = `stocknudge-test-${Date.now().toString(36)}-`;

let db;
if (useRealDb) {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  const faults = { failNextTransaction: false };
  db = {
    faults,
    session: prisma.session,
    settings: prisma.settings,
    lowStockAlert: prisma.lowStockAlert,
    sentAlert: prisma.sentAlert,
    $transaction: (calls) => {
      if (faults.failNextTransaction) {
        faults.failNextTransaction = false;
        return Promise.reject(new Error("simulated database failure"));
      }
      return prisma.$transaction(calls);
    },
  };
  after(async () => {
    const where = { shop: { startsWith: SHOP_PREFIX } };
    await prisma.session.deleteMany({ where });
    await prisma.settings.deleteMany({ where });
    await prisma.lowStockAlert.deleteMany({ where });
    await prisma.sentAlert.deleteMany({ where });
    await prisma.$disconnect();
  });
} else {
  db = createFakeDb();
}

let counter = 0;
const newShop = () => `${SHOP_PREFIX}${++counter}.myshopify.com`;

// Gives a shop one of every kind of record the app stores.
async function seedShop(shop) {
  await db.session.create({
    data: {
      id: `offline_${shop}`,
      shop,
      state: "test",
      isOnline: false,
      accessToken: "test-token-not-real",
    },
  });
  await db.settings.create({
    data: { shop, threshold: 5, email: `owner@${shop}` },
  });
  await db.lowStockAlert.create({
    data: { shop, inventoryItemId: "gid://shopify/InventoryItem/1" },
  });
  await db.sentAlert.create({
    data: {
      shop,
      inventoryItemId: "gid://shopify/InventoryItem/1",
      resendId: `re_test_${shop}`,
    },
  });
}

async function recordCounts(shop) {
  const where = { shop };
  return {
    sessions: await db.session.count({ where }),
    settings: await db.settings.count({ where }),
    lowStockAlerts: await db.lowStockAlert.count({ where }),
    sentAlerts: await db.sentAlert.count({ where }),
  };
}

const NONE = { sessions: 0, settings: 0, lowStockAlerts: 0, sentAlerts: 0 };
const ONE_EACH = { sessions: 1, settings: 1, lowStockAlerts: 1, sentAlerts: 1 };

test("shop/redact deletes the shop's sessions, settings, alerts and email log", async () => {
  const shop = newShop();
  await seedShop(shop);
  assert.deepEqual(await recordCounts(shop), ONE_EACH);

  const status = await handleComplianceWebhook({ db, topic: "SHOP_REDACT", shop });

  assert.equal(status, 200);
  assert.deepEqual(await recordCounts(shop), NONE);
});

test("shop/redact leaves other shops' records untouched", async () => {
  const redacted = newShop();
  const other = newShop();
  await seedShop(redacted);
  await seedShop(other);

  await handleComplianceWebhook({ db, topic: "SHOP_REDACT", shop: redacted });

  assert.deepEqual(await recordCounts(redacted), NONE);
  assert.deepEqual(await recordCounts(other), ONE_EACH);
});

test("repeated shop/redact is safe and still returns 200", async () => {
  const shop = newShop();
  await seedShop(shop);

  const first = await handleComplianceWebhook({ db, topic: "SHOP_REDACT", shop });
  const second = await handleComplianceWebhook({ db, topic: "SHOP_REDACT", shop });

  assert.equal(first, 200);
  assert.equal(second, 200);
  assert.deepEqual(await recordCounts(shop), NONE);
});

test("shop/redact for a shop with no data returns 200", async () => {
  const status = await handleComplianceWebhook({
    db,
    topic: "SHOP_REDACT",
    shop: newShop(),
  });
  assert.equal(status, 200);
});

test("a database error is not reported as success, and nothing is half-deleted", async () => {
  const shop = newShop();
  await seedShop(shop);
  db.faults.failNextTransaction = true;

  const status = await handleComplianceWebhook({ db, topic: "SHOP_REDACT", shop });

  assert.equal(status, 500, "Shopify must retry");
  assert.deepEqual(await recordCounts(shop), ONE_EACH, "all or nothing");

  // Shopify's retry then succeeds.
  const retry = await handleComplianceWebhook({ db, topic: "SHOP_REDACT", shop });
  assert.equal(retry, 200);
  assert.deepEqual(await recordCounts(shop), NONE);
});

test("deleteShopData refuses to run without a shop", async () => {
  await assert.rejects(deleteShopData(db, ""), /needs a shop/);
  await assert.rejects(deleteShopData(db, undefined), /needs a shop/);
});

test("customer data requests and redactions return 200 and delete nothing", async () => {
  const shop = newShop();
  await seedShop(shop);

  for (const topic of ["CUSTOMERS_DATA_REQUEST", "CUSTOMERS_REDACT"]) {
    assert.equal(await handleComplianceWebhook({ db, topic, shop }), 200, topic);
  }
  assert.deepEqual(await recordCounts(shop), ONE_EACH);
});

test("an unknown topic returns 404", async () => {
  assert.equal(
    await handleComplianceWebhook({ db, topic: "SOMETHING_ELSE", shop: newShop() }),
    404,
  );
});
