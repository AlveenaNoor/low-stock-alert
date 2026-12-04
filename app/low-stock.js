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
