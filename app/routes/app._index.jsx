import { useEffect, useRef } from "react";
import { useLoaderData, useNavigate, useNavigation, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, DEFAULT_THRESHOLD } from "../settings.server";
import prisma from "../db.server";
import {
  isLowStock,
  lowStockSearchQuery,
  gettingCloseRange,
  gettingCloseSearchQuery,
  startOfMonthInTimeZone,
} from "../low-stock";
import { loadAlertStatuses } from "../alert-status.server";

const PAGE_SIZE = 20;
const GETTING_CLOSE_LIMIT = 10;

// Extra information for the dashboard: the number of tracked variants and
// emails sent this month (always), plus items getting close to the threshold
// (only when nothing is low). Runs as its own request so the low-stock list
// never depends on it; if any part fails, that part is left out and the rest
// still shows.
async function loadInsights(admin, shop, threshold, { withGettingClose }) {
  const range = gettingCloseRange(threshold);
  let gettingClose = null;
  let trackedVariants = null;
  let timeZone = null;

  try {
    const response = await admin.graphql(
      `
      #graphql
      query dashboardInsights(
        $closeQuery: String!
        $closeFirst: Int!
        $withGettingClose: Boolean!
      ) {
        shop {
          ianaTimezone
        }
        # A single count, without loading the variants themselves.
        trackedVariants: productVariantsCount(query: "managed:true") {
          count
          precision
        }
        gettingClose: productVariants(
          first: $closeFirst
          query: $closeQuery
          sortKey: INVENTORY_QUANTITY
        ) @include(if: $withGettingClose) {
          nodes {
            id
            title
            inventoryQuantity
            inventoryItem {
              tracked
            }
            product {
              id
              title
            }
          }
        }
      }
    `,
      {
        variables: {
          closeQuery: gettingCloseSearchQuery(threshold),
          // A few spare rows in case the search index lags and some get
          // filtered out below.
          closeFirst: GETTING_CLOSE_LIMIT + 5,
          withGettingClose,
        },
      },
    );
    const { data } = await response.json();

    timeZone = data.shop?.ianaTimezone ?? null;
    trackedVariants = data.trackedVariants ?? null;

    if (withGettingClose) {
      // Same double-check as the low-stock list: tracked items only, and the
      // live quantity must really be in range.
      const items = data.gettingClose.nodes
        .filter(
          (variant) =>
            variant.inventoryItem?.tracked &&
            variant.inventoryQuantity >= range.min &&
            variant.inventoryQuantity <= range.max,
        )
        .map((variant) => ({
          id: variant.id,
          productTitle: variant.product.title,
          // Products without options have a single "Default Title" variant.
          variantTitle: variant.title === "Default Title" ? "" : variant.title,
          inventoryQuantity: variant.inventoryQuantity,
          productId: variant.product.id.split("/").pop(),
        }));

      gettingClose = {
        items: items.slice(0, GETTING_CLOSE_LIMIT),
        hasMore: items.length > GETTING_CLOSE_LIMIT,
      };
    }
  } catch (error) {
    console.error(`Failed to load dashboard insights for ${shop}:`, error);
  }

  let emailsSentThisMonth = null;
  try {
    emailsSentThisMonth = await prisma.sentAlert.count({
      where: { shop, sentAt: { gte: startOfMonthInTimeZone(new Date(), timeZone) } },
    });
  } catch (error) {
    console.error(`Failed to count sent emails for ${shop}:`, error);
  }

  return { range, gettingClose, trackedVariants, emailsSentThisMonth };
}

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
              id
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
        inventoryItemId: variant.inventoryItem.id,
        inventoryQuantity: variant.inventoryQuantity,
        productId: variant.product.id.split("/").pop(),
      }));

    // Whether each low item's alert email went out. If this fails, the
    // table just leaves the Alert column out.
    let alerts = null;
    try {
      alerts = await loadAlertStatuses(
        prisma,
        session.shop,
        variants.map((variant) => variant.inventoryItemId),
      );
    } catch (alertError) {
      console.error(`Failed to load alert statuses for ${session.shop}:`, alertError);
    }

    return {
      variants,
      alerts,
      pageInfo: data.productVariants.pageInfo,
      threshold,
      email: settings.email,
      error: null,
      // Never throws.
      insights: await loadInsights(admin, session.shop, threshold, {
        withGettingClose: variants.length === 0,
      }),
    };
  } catch (error) {
    console.error(`Failed to load low stock items for ${session.shop}:`, error);
    return {
      variants: [],
      alerts: null,
      pageInfo: null,
      threshold,
      email: settings.email,
      error: "Something went wrong while loading your inventory from Shopify.",
      insights: null,
    };
  }
};

export default function Index() {
  const { variants, alerts, pageInfo, threshold, email, error, insights } =
    useLoaderData();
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
    <s-page heading="Dashboard">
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
              <s-image
                src="/empty-state.svg"
                alt=""
                accessibilityRole="presentation"
                inlineSize="auto"
              ></s-image>
              <s-heading>Everything&apos;s in stock</s-heading>
              <s-paragraph color="subdued">
                No items have {threshold} or fewer in stock.
                {email
                  ? ` We'll email ${email} when one does.`
                  : " Add an alert email to get notified when one does."}
              </s-paragraph>
              <s-button variant="primary" href="/app/settings">
                Change threshold
              </s-button>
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
                {alerts && (
                  <s-table-header listSlot="inline">Alert</s-table-header>
                )}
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
                        <s-badge tone="critical" icon="x-circle">
                          Out of stock
                        </s-badge>
                      ) : (
                        <s-badge tone="warning" icon="alert-triangle">
                          {`${variant.inventoryQuantity} left`}
                        </s-badge>
                      )}
                    </s-table-cell>
                    {alerts && (
                      <s-table-cell>
                        {renderAlert(alerts[variant.inventoryItemId], email)}
                      </s-table-cell>
                    )}
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-section>
      )}

      {!error && insights && renderInsights(insights)}

      <s-section slot="aside" accessibilityLabel="Email alerts">
        <s-stack gap="base">
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-icon type="notification" tone="info"></s-icon>
            <s-heading>Email alerts</s-heading>
          </s-stack>
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-text color="subdued">Status</s-text>
            {email ? (
              <s-badge tone="success" icon="check-circle">
                On
              </s-badge>
            ) : (
              <s-badge tone="warning" icon="alert-triangle">
                Paused
              </s-badge>
            )}
          </s-stack>
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-icon type="email" tone="info" size="small"></s-icon>
            {email ? (
              <s-text>
                Sent to <s-text type="strong">{email}</s-text>
              </s-text>
            ) : (
              <s-text color="subdued">No alert email yet.</s-text>
            )}
          </s-stack>
          <s-paragraph color="subdued">
            You&apos;ll get one email when an item&apos;s stock reaches{" "}
            <s-text type="strong">{threshold}</s-text> or fewer.
          </s-paragraph>
          <s-link href="/app/settings">Edit settings</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}

function formatCount(value) {
  return value.toLocaleString("en-US");
}

function renderQuickNumber(icon, tone, label, value) {
  return (
    <s-box padding="base" border="base" borderRadius="base">
      {/* Number first, with its colored icon, and the label underneath, so
          the number is what the eye lands on. */}
      <s-stack gap="small-300">
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-icon type={icon} tone={tone}></s-icon>
          <s-heading>{value}</s-heading>
        </s-stack>
        <s-text color="subdued">{label}</s-text>
      </s-stack>
    </s-box>
  );
}

// The Alert column: whether this item's email went out. With no alert email
// saved, nothing can be sent, which the "Alerts are paused" banner explains.
function renderAlert(alert, email) {
  if (!alert) return null;
  if (!email && alert.tone !== "success") {
    return <s-text color="subdued">Alerts paused</s-text>;
  }
  return (
    <s-badge tone={alert.tone} icon={alert.icon}>
      {alert.label}
    </s-badge>
  );
}

// Quick numbers (always), and items getting close to the threshold (only
// loaded when nothing is low). Each part hides itself if its data couldn't
// be loaded.
function renderInsights(insights) {
  const { range, gettingClose, trackedVariants, emailsSentThisMonth } = insights;

  const trackedValue = trackedVariants
    ? `${formatCount(trackedVariants.count)}${trackedVariants.precision === "AT_LEAST" ? "+" : ""}`
    : "—";
  const sentValue =
    emailsSentThisMonth === null ? "—" : formatCount(emailsSentThisMonth);

  return (
    <>
      <s-section accessibilityLabel="Quick numbers">
        {/* Two cards side by side, stacking on narrow screens. */}
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
          {renderQuickNumber("inventory", "info", "Tracked variants", trackedValue)}
          {renderQuickNumber("email", "success", "Emails sent this month", sentValue)}
        </s-grid>
      </s-section>

      {gettingClose && (
        <s-section accessibilityLabel="Getting close to low stock">
          <s-stack gap="base">
            <s-stack gap="small-200">
              <s-stack direction="inline" gap="small-200" alignItems="center">
                {/* Amber: these items need attention soon. */}
                <s-icon type="clock" tone="warning"></s-icon>
                <s-heading>Getting close to low stock</s-heading>
              </s-stack>
              <s-paragraph color="subdued">
                {`Items with ${formatCount(range.min)}–${formatCount(range.max)} left. Reorder these before they reach your threshold.`}
              </s-paragraph>
            </s-stack>

            {gettingClose.items.length === 0 ? (
              <s-paragraph>Nothing is close to your threshold either.</s-paragraph>
            ) : (
              <s-table>
                <s-table-header-row>
                  <s-table-header listSlot="primary">Product</s-table-header>
                  <s-table-header listSlot="secondary">Variant</s-table-header>
                  <s-table-header listSlot="inline" format="numeric">
                    Available
                  </s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {gettingClose.items.map((item) => (
                    <s-table-row key={item.id}>
                      <s-table-cell>
                        <s-link href={`shopify://admin/products/${item.productId}`}>
                          {item.productTitle}
                        </s-link>
                      </s-table-cell>
                      <s-table-cell>{item.variantTitle}</s-table-cell>
                      <s-table-cell>
                        <s-badge tone="info">
                          {`${formatCount(item.inventoryQuantity)} left`}
                        </s-badge>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            )}

            {gettingClose.hasMore && (
              <s-text color="subdued">
                {`Showing the ${GETTING_CLOSE_LIMIT} items with the least stock.`}
              </s-text>
            )}
          </s-stack>
        </s-section>
      )}
    </>
  );
}
