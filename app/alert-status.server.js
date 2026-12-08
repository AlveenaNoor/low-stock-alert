// What the dashboard says about each low item's alert email, read from the
// LowStockAlert rows that alert-delivery.server.js keeps. Read-only: nothing
// here changes or sends anything.
//
// "Email sent" means Resend accepted the email, not that it reached the inbox.

import {
  ALERT_STATUS,
  MAX_ATTEMPTS,
  RETRY_WINDOW_MS,
} from "./alert-delivery.server.js";

// Shopify redelivers a failed webhook for about 4 hours. If no attempt has
// happened for longer than that, no retry is on its way.
export const RETRIES_OVER_AFTER_MS = 5 * 60 * 60 * 1000;

const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

// "just now", "2 minutes ago", "3 hours ago", "yesterday", "4 days ago".
export function timeAgo(date, now) {
  const seconds = Math.max(0, Math.round((now.getTime() - date.getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return relativeTime.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relativeTime.format(-hours, "hour");
  return relativeTime.format(-Math.floor(hours / 24), "day");
}

// One row (or null when the item has no alert record) -> { tone, icon, label }.
export function describeAlert(row, now) {
  if (!row) {
    // Already low before the app started tracking it, or the threshold was
    // changed (which clears alert records). The webhook emails on the item's
    // next stock change while it's still low.
    return { tone: "neutral", icon: "clock", label: "Will email on next stock change" };
  }

  if (row.status === ALERT_STATUS.SENT) {
    return {
      tone: "success",
      icon: "check-circle",
      label: row.sentAt ? `Email sent ${timeAgo(row.sentAt, now)}` : "Email sent",
    };
  }

  const lastActivity = row.lastAttemptAt ?? row.alertedAt;
  const noMoreRetries =
    row.status === ALERT_STATUS.GAVE_UP ||
    row.attempts >= MAX_ATTEMPTS ||
    now.getTime() - row.alertedAt.getTime() >= RETRY_WINDOW_MS ||
    now.getTime() - lastActivity.getTime() >= RETRIES_OVER_AFTER_MS;
  if (noMoreRetries) {
    return { tone: "critical", icon: "alert-circle", label: "Email couldn't be sent" };
  }

  // FAILED, or a later attempt in progress: at least one attempt failed.
  if (row.status === ALERT_STATUS.FAILED || row.attempts > 1) {
    return { tone: "warning", icon: "refresh", label: "Retrying…" };
  }
  return { tone: "info", icon: "email", label: "Sending…" };
}

// Alert descriptions for the given inventory items of one shop, keyed by
// inventory item id. Items without a record get the "no record" description.
export async function loadAlertStatuses(db, shop, inventoryItemIds, now = new Date()) {
  if (!shop) throw new Error("loadAlertStatuses needs a shop");
  const rows = inventoryItemIds.length
    ? await db.lowStockAlert.findMany({
        where: { shop, inventoryItemId: { in: inventoryItemIds } },
      })
    : [];
  const byItem = new Map(rows.map((row) => [row.inventoryItemId, row]));
  return Object.fromEntries(
    inventoryItemIds.map((id) => [id, describeAlert(byItem.get(id) ?? null, now)]),
  );
}
