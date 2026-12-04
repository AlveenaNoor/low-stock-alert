import { useLoaderData, useNavigate } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, DEFAULT_THRESHOLD } from "../settings.server";

const PAGE_SIZE = 20;

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);

  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const direction = url.searchParams.get("direction");
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page"), 10) || 1);

  const settings = await getSettings(admin, session.shop);
  const threshold = settings.threshold ?? DEFAULT_THRESHOLD;

  const pagination =
    direction === "prev"
      ? { last: PAGE_SIZE, before: cursor }
      : { first: PAGE_SIZE, after: cursor };

  try {
    const response = await admin.graphql(
      `
      #graphql
      query lowStockVariants(
        $first: Int
        $last: Int
        $after: String
        $before: String
        $query: String!
      ) {
        productVariants(
          first: $first
          last: $last
          after: $after
          before: $before
          query: $query
          sortKey: INVENTORY_QUANTITY
        ) {
          pageInfo {
            hasNextPage
            hasPreviousPage
            endCursor
            startCursor
          }
          nodes {
            id
            displayName
            inventoryQuantity
            inventoryItem {
              tracked
            }
            product {
              id
            }
          }
        }
      }
    `,
      {
        variables: {
          ...pagination,
          // managed:true leaves out variants that don't track inventory, so
          // every page comes back full instead of being trimmed afterwards.
          query: `inventory_quantity:<${threshold} AND managed:true`,
        },
      },
    );
    const { data } = await response.json();

    // Recheck tracking and the live quantity: Shopify's search index can lag a
    // few minutes behind changes, so a just-restocked or just-untracked item
    // may still match the query.
    const variants = data.productVariants.nodes
      .filter(
        (variant) =>
          variant.inventoryItem?.tracked &&
          variant.inventoryQuantity < threshold,
      )
      .map((variant) => ({
        id: variant.id,
        displayName: variant.displayName,
        inventoryQuantity: variant.inventoryQuantity,
        productId: variant.product.id.split("/").pop(),
      }));

    const { pageInfo } = data.productVariants;

    return {
      variants,
      pageInfo,
      // Going back from page 2 always lands on page 1, even if the URL says otherwise.
      page: pageInfo.hasPreviousPage ? page : 1,
      threshold,
      email: settings.email,
      error: null,
    };
  } catch (error) {
    console.error(`Failed to load low stock items for ${session.shop}:`, error);
    return {
      variants: [],
      pageInfo: null,
      page: 1,
      threshold,
      email: settings.email,
      error: "We couldn't load your inventory. Please refresh the page.",
    };
  }
};

export default function Index() {
  const { variants, pageInfo, page, threshold, email, error } = useLoaderData();
  const navigate = useNavigate();

  const firstItem = (page - 1) * PAGE_SIZE + 1;
  const lastItem = firstItem + variants.length - 1;

  const goToPage = (cursor, direction, nextPage) =>
    navigate(
      `?cursor=${encodeURIComponent(cursor)}&direction=${direction}&page=${nextPage}`,
    );

  return (
    <s-page heading="Low Stock Dashboard">
      {!email && (
        <s-banner tone="warning" heading="Add an alert email">
          Alerts are paused until you add an email in{" "}
          <s-link href="/app/settings">Settings</s-link>.
        </s-banner>
      )}
      {error && <s-banner tone="critical">{error}</s-banner>}

      <s-section heading={`Items with fewer than ${threshold} in stock`}>
        {!error && variants.length === 0 ? (
          <s-paragraph>
            Nothing is running low right now. We&apos;ll email you when an item
            drops below {threshold}.
          </s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header>Product</s-table-header>
              <s-table-header format="numeric">In stock</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {variants.map((variant) => (
                <s-table-row key={variant.id}>
                  <s-table-cell>
                    <s-link href={`shopify://admin/products/${variant.productId}`}>
                      {variant.displayName}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={variant.inventoryQuantity <= 0 ? "critical" : "warning"}>
                      {variant.inventoryQuantity <= 0
                        ? "Out of stock"
                        : String(variant.inventoryQuantity)}
                    </s-badge>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}

        {(pageInfo?.hasPreviousPage || pageInfo?.hasNextPage) && (
          <s-stack
            direction="inline"
            gap="base"
            justifyContent="end"
            alignItems="center"
          >
            {variants.length > 0 && (
              <s-text>
                Page {page} · Items {firstItem}–{lastItem}
              </s-text>
            )}
            {pageInfo.hasPreviousPage && (
              <s-button
                onClick={() =>
                  goToPage(pageInfo.startCursor, "prev", page - 1)
                }
              >
                Previous
              </s-button>
            )}
            {pageInfo.hasNextPage && (
              <s-button
                onClick={() => goToPage(pageInfo.endCursor, "next", page + 1)}
              >
                Next
              </s-button>
            )}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
