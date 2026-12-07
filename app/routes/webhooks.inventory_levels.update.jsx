import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { sendMail } from "../mail.server";
import { getSettings, DEFAULT_THRESHOLD } from "../settings.server";
import { lowStockAlertEmail } from "../emails/low-stock-alert.server";
import { isLowStock } from "../low-stock";
import { deliverLowStockAlert } from "../alert-delivery.server";

export const action = async ({ request }) => {
  const { shop, payload, admin } = await authenticate.webhook(request);

  // No session means the app was uninstalled; nothing to do.
  if (!admin) {
    return new Response();
  }

  // Creates the shop's settings (default threshold, store owner's email) if
  // the merchant hasn't opened the app yet, so alerts work from install.
  const settings = await getSettings(admin, shop);

  if (!settings.email) {
    return new Response();
  }

  const threshold = settings.threshold ?? DEFAULT_THRESHOLD;
  const gid = `gid://shopify/InventoryItem/${payload.inventory_item_id}`;

  // The webhook only reports one location, so look up the variant's total
  // stock across all locations before deciding whether it's low.
  const response = await admin.graphql(
    `
    #graphql
    query inventoryItemStock($id: ID!) {
      inventoryItem(id: $id) {
        tracked
        variants(first: 1) {
          nodes {
            displayName
            inventoryQuantity
          }
        }
      }
    }
  `,
    { variables: { id: gid } },
  );
  const { data } = await response.json();
  const item = data?.inventoryItem;
  const variant = item?.variants?.nodes?.[0];

  if (!item?.tracked || !variant) {
    return new Response();
  }

  const { displayName, inventoryQuantity } = variant;

  if (!isLowStock(inventoryQuantity, threshold)) {
    // Back above the threshold, so a future drop should alert again.
    await prisma.lowStockAlert.deleteMany({
      where: { shop, inventoryItemId: gid },
    });
    return new Response();
  }

  // Records the alert (one per low-stock episode) and sends its email once.
  // Duplicate and retried webhooks resume the same alert instead of being
  // skipped, and can't send it twice. A 5xx tells Shopify to retry later.
  const { status } = await deliverLowStockAlert({
    db: prisma,
    send: sendMail,
    shop,
    inventoryItemId: gid,
    // The recipient is this shop's own saved alert email. `shop` comes from
    // the webhook's verified signature, so one store can't read another's.
    buildEmail: () => ({
      to: settings.email,
      ...lowStockAlertEmail({
        shop,
        productName: displayName,
        quantity: inventoryQuantity,
        threshold,
      }),
    }),
  });

  return new Response(null, { status });
};
