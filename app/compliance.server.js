// Shopify's mandatory privacy (compliance) webhooks. The route verifies the
// webhook's HMAC signature first; this module decides what to do with it.
//
// StockNudge stores no customer data, only data about the shop itself:
//   Session        Shopify access tokens for the shop
//   Settings       the merchant's alert email and threshold
//   LowStockAlert  alert state, including saved copies of unsent emails
//   SentAlert      the log behind "Emails sent this month"

// Deletes everything stored for one shop, and nothing for any other shop.
// All four deletes run in one transaction: either all of it is gone or none
// of it is, and any database error is thrown rather than hidden. deleteMany
// finds nothing on a repeat, so running it twice is safe.
export async function deleteShopData(db, shop) {
  if (!shop) throw new Error("deleteShopData needs a shop");
  const where = { shop };
  await db.$transaction([
    db.session.deleteMany({ where }),
    db.settings.deleteMany({ where }),
    db.lowStockAlert.deleteMany({ where }),
    db.sentAlert.deleteMany({ where }),
  ]);
}

// Returns the HTTP status to send back to Shopify: 200 when handled, 500 if
// deletion failed (Shopify then retries the webhook), 404 for unknown topics.
export async function handleComplianceWebhook({ db, topic, shop }) {
  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
    case "CUSTOMERS_REDACT":
      // No customer data is stored, so there's nothing to report or delete.
      return 200;

    case "SHOP_REDACT":
      // Sent about 48 hours after the shop uninstalls the app.
      try {
        await deleteShopData(db, shop);
        return 200;
      } catch (error) {
        console.error(`Couldn't delete data for ${shop} on shop/redact:`, error);
        return 500;
      }

    default:
      return 404;
  }
}
