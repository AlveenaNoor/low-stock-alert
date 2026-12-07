// The one rule for "low stock", shared by the webhook (emails) and the
// dashboard so they always agree: an item is low when its total stock is at
// or below the merchant's threshold. With a threshold of 5, stock of 5 is low.
export function isLowStock(quantity, threshold) {
  return quantity <= threshold;
}

// Shopify search query matching the same items as isLowStock.
export function lowStockSearchQuery(threshold) {
  return `inventory_quantity:<=${threshold} AND managed:true`;
}

// "Getting close" range shown on the dashboard when nothing is low: from one
// above the threshold up to twice the threshold, and always at least 5
// numbers wide. Threshold 5 -> 6-10, threshold 1 -> 2-6, threshold 50 -> 51-100.
export function gettingCloseRange(threshold) {
  return { min: threshold + 1, max: Math.max(threshold * 2, threshold + 5) };
}

export function gettingCloseSearchQuery(threshold) {
  const { min, max } = gettingCloseRange(threshold);
  return `inventory_quantity:>=${min} AND inventory_quantity:<=${max} AND managed:true`;
}

// The first moment of the current calendar month in the store's time zone,
// as a Date, e.g. midnight on the 1st in America/New_York. Falls back to UTC
// if the time zone is missing or unknown.
export function startOfMonthInTimeZone(now, timeZone) {
  let format;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hourCycle: "h23",
    });
  } catch {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }

  // The store's local wall-clock time for an instant, read as if it were UTC.
  const wallClock = (date) => {
    const parts = Object.fromEntries(
      format.formatToParts(date).map((part) => [part.type, Number(part.value)]),
    );
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  };

  const local = new Date(wallClock(now));
  const target = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1);
  // Shift by the zone's offset; repeat once in case that crosses a DST change.
  let guess = target - (wallClock(new Date(target)) - target);
  guess = target - (wallClock(new Date(guess)) - guess);
  return new Date(guess);
}
