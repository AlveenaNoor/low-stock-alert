/* eslint-env node */
// What the dashboard's Alert column says for each low item.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeAlert,
  loadAlertStatuses,
  timeAgo,
  RETRIES_OVER_AFTER_MS,
} from "../app/alert-status.server.js";
import {
  ALERT_STATUS,
  MAX_ATTEMPTS,
  RETRY_WINDOW_MS,
} from "../app/alert-delivery.server.js";
import { createFakeDb } from "./support/fake-db.js";

const NOW = new Date("2026-12-08T12:00:00Z");
const ago = (ms) => new Date(NOW.getTime() - ms);
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const row = (overrides) => ({
  status: ALERT_STATUS.PENDING,
  attempts: 0,
  alertedAt: ago(2 * MIN),
  lastAttemptAt: null,
  sentAt: null,
  ...overrides,
});

test("sent: says when Resend accepted it", () => {
  const alert = describeAlert(
    row({ status: ALERT_STATUS.SENT, attempts: 1, sentAt: ago(2 * MIN) }),
    NOW,
  );
  assert.deepEqual(alert, {
    tone: "success",
    icon: "check-circle",
    label: "Email sent 2 minutes ago",
  });
});

test("sent long ago is still sent: no retry limits apply", () => {
  const alert = describeAlert(
    row({
      status: ALERT_STATUS.SENT,
      attempts: MAX_ATTEMPTS,
      alertedAt: ago(5 * 24 * HOUR),
      sentAt: ago(5 * 24 * HOUR),
    }),
    NOW,
  );
  assert.equal(alert.label, "Email sent 5 days ago");
  assert.equal(alert.tone, "success");
});

test("no record: emails on the next stock change", () => {
  assert.deepEqual(describeAlert(null, NOW), {
    tone: "neutral",
    icon: "clock",
    label: "Will email on next stock change",
  });
});

test("first attempt not finished: Sending…", () => {
  assert.equal(describeAlert(row({}), NOW).label, "Sending…");
  assert.equal(
    describeAlert(
      row({ status: ALERT_STATUS.SENDING, attempts: 1, lastAttemptAt: ago(MIN) }),
      NOW,
    ).label,
    "Sending…",
  );
});

test("a failed attempt waiting for Shopify's retry: Retrying…", () => {
  const alert = describeAlert(
    row({ status: ALERT_STATUS.FAILED, attempts: 1, lastAttemptAt: ago(10 * MIN) }),
    NOW,
  );
  assert.deepEqual(alert, { tone: "warning", icon: "refresh", label: "Retrying…" });
});

test("a second attempt in progress is a retry, not a first send", () => {
  const alert = describeAlert(
    row({ status: ALERT_STATUS.SENDING, attempts: 2, lastAttemptAt: ago(MIN) }),
    NOW,
  );
  assert.equal(alert.label, "Retrying…");
});

test("gave up: Email couldn't be sent", () => {
  const alert = describeAlert(
    row({ status: ALERT_STATUS.GAVE_UP, attempts: 1, lastAttemptAt: ago(MIN) }),
    NOW,
  );
  assert.deepEqual(alert, {
    tone: "critical",
    icon: "alert-circle",
    label: "Email couldn't be sent",
  });
});

test("never shows Retrying… when no retry can happen", () => {
  const cases = {
    "out of attempts": row({
      status: ALERT_STATUS.FAILED,
      attempts: MAX_ATTEMPTS,
      lastAttemptAt: ago(MIN),
    }),
    "past the retry window": row({
      status: ALERT_STATUS.FAILED,
      attempts: 2,
      alertedAt: ago(RETRY_WINDOW_MS),
      lastAttemptAt: ago(MIN),
    }),
    "Shopify's retries are over": row({
      status: ALERT_STATUS.FAILED,
      attempts: 3,
      alertedAt: ago(RETRIES_OVER_AFTER_MS + HOUR),
      lastAttemptAt: ago(RETRIES_OVER_AFTER_MS),
    }),
    "stuck sending": row({
      status: ALERT_STATUS.SENDING,
      attempts: 1,
      alertedAt: ago(RETRIES_OVER_AFTER_MS + HOUR),
      lastAttemptAt: ago(RETRIES_OVER_AFTER_MS + HOUR),
    }),
  };
  for (const [name, r] of Object.entries(cases)) {
    assert.equal(describeAlert(r, NOW).label, "Email couldn't be sent", name);
  }
});

test("time wording", () => {
  assert.equal(timeAgo(ago(10 * 1000), NOW), "just now");
  assert.equal(timeAgo(ago(MIN), NOW), "1 minute ago");
  assert.equal(timeAgo(ago(59 * MIN), NOW), "59 minutes ago");
  assert.equal(timeAgo(ago(3 * HOUR), NOW), "3 hours ago");
  assert.equal(timeAgo(ago(25 * HOUR), NOW), "yesterday");
  assert.equal(timeAgo(ago(4 * 24 * HOUR), NOW), "4 days ago");
  // A clock slightly ahead never shows a future time.
  assert.equal(timeAgo(new Date(NOW.getTime() + 5000), NOW), "just now");
});

test("loadAlertStatuses only reads the given shop's alerts", async () => {
  const db = createFakeDb();
  const item = "gid://shopify/InventoryItem/1";
  await db.lowStockAlert.create({
    data: {
      shop: "other.myshopify.com",
      inventoryItemId: item,
      status: ALERT_STATUS.SENT,
      sentAt: ago(MIN),
    },
  });

  const alerts = await loadAlertStatuses(db, "mine.myshopify.com", [item], NOW);

  // The other store's SENT row for the same item id must not show here.
  assert.equal(alerts[item].label, "Will email on next stock change");
});

test("loadAlertStatuses matches each item to its own alert", async () => {
  const db = createFakeDb();
  const shop = "mine.myshopify.com";
  const [sent, failed, none] = [1, 2, 3].map((n) => `gid://shopify/InventoryItem/${n}`);
  await db.lowStockAlert.create({
    data: { shop, inventoryItemId: sent, status: ALERT_STATUS.SENT, sentAt: ago(3 * HOUR) },
  });
  await db.lowStockAlert.create({
    data: {
      shop,
      inventoryItemId: failed,
      status: ALERT_STATUS.FAILED,
      attempts: 1,
      lastAttemptAt: ago(MIN),
      alertedAt: ago(2 * MIN),
    },
  });

  const alerts = await loadAlertStatuses(db, shop, [sent, failed, none], NOW);

  assert.equal(alerts[sent].label, "Email sent 3 hours ago");
  assert.equal(alerts[failed].label, "Retrying…");
  assert.equal(alerts[none].label, "Will email on next stock change");
  assert.deepEqual(Object.keys(alerts), [sent, failed, none]);
});

test("loadAlertStatuses with no items doesn't query, and needs a shop", async () => {
  const db = createFakeDb();
  assert.deepEqual(await loadAlertStatuses(db, "mine.myshopify.com", [], NOW), {});
  await assert.rejects(loadAlertStatuses(db, "", ["x"], NOW), /needs a shop/);
});
