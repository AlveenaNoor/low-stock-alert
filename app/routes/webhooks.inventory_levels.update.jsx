import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { sendMail } from "../mail.server";
import { getSettings, DEFAULT_THRESHOLD } from "../settings.server";
import { lowStockAlertEmail } from "../emails/low-stock-alert.server";
import { isLowStock } from "../low-stock";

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

  // Record the alert before sending. The unique constraint makes this the
  // dedupe check, so webhook retries can't send the same alert twice.
  try {
    await prisma.lowStockAlert.create({
      data: { shop, inventoryItemId: gid },
    });
  } catch (error) {
    if (error.code === "P2002") {
      return new Response();
    }
    throw error;
  }

  let sent;
  try {
    // The recipient is this shop's own saved alert email. `shop` comes from
    // the webhook's verified signature, so one store can't read another's.
    sent = await sendMail({
      to: settings.email,
      ...lowStockAlertEmail({
        shop,
        productName: displayName,
        quantity: inventoryQuantity,
        threshold,
      }),
    });
  } catch (error) {
    console.error(`Low stock email failed for ${shop}:`, error);
    // Clear the record so Shopify's retry can try sending again.
    await prisma.lowStockAlert.deleteMany({
      where: { shop, inventoryItemId: gid },
    });
    return new Response(null, { status: 500 });
  }

  // Resend accepted the email: count it for "Emails sent this month". This
  // runs only after a successful send, so failed attempts are never counted.
  // If it fails, the email has still gone out, so log it and return 200;
  // a 500 here would make Shopify retry for an alert that was already sent.
  try {
    await prisma.sentAlert.create({
      data: { shop, inventoryItemId: gid, resendId: sent?.messageId ?? null },
    });
  } catch (error) {
    console.error(`Couldn't record sent alert for ${shop}:`, error);
  }

  return new Response();
};
