import { useEffect, useRef } from "react";
import { useLoaderData, useNavigate, useNavigation, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, DEFAULT_THRESHOLD } from "../settings.server";
import { isLowStock, lowStockSearchQuery } from "../low-stock";

const PAGE_SIZE = 20;

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);

  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const direction = url.searchParams.get("direction");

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
          query: lowStockSearchQuery(threshold),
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
          isLowStock(variant.inventoryQuantity, threshold),
      )
      .map((variant) => ({
        id: variant.id,
        displayName: variant.displayName,
        inventoryQuantity: variant.inventoryQuantity,
        productId: variant.product.id.split("/").pop(),
      }));

    return {
      variants,
      pageInfo: data.productVariants.pageInfo,
      threshold,
      email: settings.email,
      error: null,
    };
  } catch (error) {
    console.error(`Failed to load low stock items for ${session.shop}:`, error);
    return {
      variants: [],
      pageInfo: null,
      threshold,
      email: settings.email,
      error: "Something went wrong while loading your inventory from Shopify.",
    };
  }
};

export default function Index() {
  const { variants, pageInfo, threshold, email, error } = useLoaderData();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const tableRef = useRef(null);

  const isLoading =
    revalidator.state === "loading" ||
    (navigation.state === "loading" && navigation.location?.pathname === "/app");
  const hasPages = Boolean(pageInfo?.hasPreviousPage || pageInfo?.hasNextPage);

  // s-table reports page changes as custom events, which React 18 can't attach
  // through props, so listen on the element directly.
  useEffect(() => {
    const table = tableRef.current;
    if (!table || !pageInfo) return undefined;

    const goTo = (cursor, direction) =>
      navigate(`?cursor=${encodeURIComponent(cursor)}&direction=${direction}`);
    const onNext = () => goTo(pageInfo.endCursor, "next");
    const onPrevious = () => goTo(pageInfo.startCursor, "prev");

    table.addEventListener("nextpage", onNext);
    table.addEventListener("previouspage", onPrevious);
    return () => {
      table.removeEventListener("nextpage", onNext);
      table.removeEventListener("previouspage", onPrevious);
    };
  }, [navigate, pageInfo]);

  return (
    <s-page heading="Low stock">
      {!email && (
        <s-banner tone="warning" heading="Alerts are paused">
          <s-paragraph>
            Add an alert email so we can tell you when stock runs low.
          </s-paragraph>
          <s-button slot="secondary-actions" href="/app/settings">
            Add email
          </s-button>
        </s-banner>
      )}

      {error ? (
        <s-banner tone="critical" heading="We couldn't load your inventory">
          <s-paragraph>{error}</s-paragraph>
          <s-button
            slot="secondary-actions"
            onClick={() => revalidator.revalidate()}
            loading={isLoading || undefined}
          >
            Try again
          </s-button>
        </s-banner>
      ) : (
        <s-section
          heading={
            variants.length > 0
              ? `Items with ${threshold} or fewer in stock`
              : undefined
          }
          accessibilityLabel="Low stock items"
        >
          {variants.length === 0 ? (
            <s-stack alignItems="center" gap="base" padding="large">
              <s-heading>Everything&apos;s in stock</s-heading>
              <s-paragraph>
                No items have {threshold} or fewer in stock.
                {email
                  ? ` We'll email ${email} when one does.`
                  : " Add an alert email to get notified when one does."}
              </s-paragraph>
              <s-button href="/app/settings">Change threshold</s-button>
            </s-stack>
          ) : (
            <s-table
              ref={tableRef}
              paginate={hasPages || undefined}
              hasPreviousPage={pageInfo?.hasPreviousPage || undefined}
              hasNextPage={pageInfo?.hasNextPage || undefined}
              loading={isLoading || undefined}
            >
              <s-table-header-row>
                <s-table-header listSlot="primary">Product</s-table-header>
                <s-table-header listSlot="secondary" format="numeric">
                  Stock
                </s-table-header>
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
                      {variant.inventoryQuantity <= 0 ? (
                        <s-badge tone="critical">Out of stock</s-badge>
                      ) : (
                        <s-badge tone="warning">
                          {`${variant.inventoryQuantity} left`}
                        </s-badge>
                      )}
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-section>
      )}

      <s-section slot="aside" heading="Email alerts">
        <s-stack gap="base">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-text>Status</s-text>
            {email ? (
              <s-badge tone="success">On</s-badge>
            ) : (
              <s-badge tone="warning">Paused</s-badge>
            )}
          </s-stack>
          <s-paragraph>
            {email ? (
              <>
                Sent to <s-text type="strong">{email}</s-text>
              </>
            ) : (
              "No alert email yet."
            )}
          </s-paragraph>
          <s-paragraph>
            You&apos;ll get one email when an item&apos;s stock reaches{" "}
            <s-text type="strong">{threshold}</s-text> or fewer.
          </s-paragraph>
          <s-link href="/app/settings">Edit settings</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}
