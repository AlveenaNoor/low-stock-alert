// Sends the email for one low-stock alert, safely across webhook retries.
//
// Each LowStockAlert row is one low-stock episode of one item, and its status
// says where its email is:
//   PENDING  created, no attempt yet
//   SENDING  one request is trying right now (it "claimed" the row)
//   SENT     Resend accepted the email (accepted, not necessarily delivered)
//   FAILED   the last attempt failed in a way worth retrying
//   GAVE_UP  won't be retried: permanent error, too many attempts, or too old
//
// Retries come from Shopify: a 5xx response makes Shopify redeliver the
// webhook later (up to 8 times over about 4 hours), and that redelivery picks
// up the same row. There are no retry loops inside a request, so each webhook
// answers within Shopify's 5-second limit.
//
// Duplicates are prevented two ways:
// - Only one request can claim a row (one atomic UPDATE ... WHERE status ...),
//   so concurrent webhooks can't both send.
// - Every attempt for a row sends the same frozen email with the same Resend
//   idempotency key. If an earlier attempt reached Resend but its answer was
//   lost (timeout, crash), Resend returns the original result instead of
//   sending again. Resend keeps keys for 24 hours, so retries stop at 23.

export const ALERT_STATUS = {
  PENDING: "PENDING",
  SENDING: "SENDING",
  SENT: "SENT",
  FAILED: "FAILED",
  GAVE_UP: "GAVE_UP",
};

// Leaves room inside Shopify's 5 seconds for the other work in the webhook.
export const SEND_TIMEOUT_MS = 3000;
// A SENDING row older than this belongs to a request that crashed or froze;
// another request may take it over. Far longer than one attempt can take.
export const STALE_SENDING_MS = 60 * 1000;
export const MAX_ATTEMPTS = 10;
// Resend forgets idempotency keys after 24 hours. Retrying after that could
// send a second copy, so stop an hour early.
export const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;

export function idempotencyKeyFor(alertId) {
  return `low-stock-alert/${alertId}`;
}

// Whether a failed send is worth trying again later.
// - No response (timeout, network error) or an unexpected error: yes. The
//   email may or may not have gone; the idempotency key makes retrying safe.
// - 429 (rate limit, daily quota) and 5xx: yes, they're temporary.
// - 409: yes, except invalid_idempotent_request (key reused with a different
//   email), which fails the same way every time.
// - Other 4xx (invalid address, bad API key, validation): no.
export function isRetryableSendError(error) {
  const status = error?.statusCode;
  if (status === null || status === undefined) return true;
  if (status === 409) return error.code !== "invalid_idempotent_request";
  return status === 429 || status >= 500;
}

function describeError(error) {
  const status = error?.statusCode ?? "no response";
  return `${status} ${error?.code ?? error?.message ?? "unknown error"}`.slice(
    0,
    200,
  );
}

// Returns { status, outcome }: status is the HTTP status for Shopify (200 =
// done, don't redeliver; 5xx = redeliver later) and outcome is a short label
// for logs and tests.
//
// buildEmail() returns { to, subject, html, text }. It's only called when the
// alert row is first created; retries reuse the saved copy.
export async function deliverLowStockAlert({
  db,
  send,
  shop,
  inventoryItemId,
  buildEmail,
  now = () => new Date(),
}) {
  const alert = await findOrCreateAlert(db, shop, inventoryItemId, buildEmail);
  if (!alert) {
    // Deleted between our insert and read (restocked meanwhile).
    return { status: 200, outcome: "gone" };
  }

  // Claim the row. Postgres runs this as one statement and re-checks the
  // WHERE on the locked row, so only one concurrent request can succeed.
  const claimedAt = now();
  const claim = await db.lowStockAlert.updateMany({
    where: {
      id: alert.id,
      attempts: { lt: MAX_ATTEMPTS },
      alertedAt: { gt: new Date(claimedAt.getTime() - RETRY_WINDOW_MS) },
      OR: [
        { status: { in: [ALERT_STATUS.PENDING, ALERT_STATUS.FAILED] } },
        {
          status: ALERT_STATUS.SENDING,
          lastAttemptAt: {
            lt: new Date(claimedAt.getTime() - STALE_SENDING_MS),
          },
        },
      ],
    },
    data: {
      status: ALERT_STATUS.SENDING,
      attempts: { increment: 1 },
      lastAttemptAt: claimedAt,
    },
  });

  if (claim.count === 0) {
    return explainUnclaimed(db, alert.id, claimedAt);
  }

  // Only this request may now finish the row: every later write requires
  // status SENDING with our exact claim time.
  const ours = {
    id: alert.id,
    status: ALERT_STATUS.SENDING,
    lastAttemptAt: claimedAt,
  };
  const email = alert.emailPayload
    ? JSON.parse(alert.emailPayload)
    : buildEmail();

  let sent;
  try {
    sent = await send(email, {
      idempotencyKey: idempotencyKeyFor(alert.id),
      timeoutMs: SEND_TIMEOUT_MS,
    });
  } catch (error) {
    const retryable = isRetryableSendError(error);
    await db.lowStockAlert.updateMany({
      where: ours,
      data: {
        status: retryable ? ALERT_STATUS.FAILED : ALERT_STATUS.GAVE_UP,
        lastError: describeError(error),
      },
    });
    if (retryable) {
      console.error(
        `Low stock email failed for ${shop}, will retry:`,
        describeError(error),
      );
      return { status: 500, outcome: "failed-retryable" };
    }
    console.error(
      `Low stock email failed for ${shop}, not retrying:`,
      describeError(error),
    );
    return { status: 200, outcome: "failed-permanent" };
  }

  // Resend accepted it. Mark the alert sent and count it for the dashboard
  // together. skipDuplicates + the unique resendId mean an idempotent replay
  // (same Resend id) is never counted twice.
  const resendId = sent?.messageId ?? null;
  const sentAt = now();
  try {
    await db.$transaction([
      db.lowStockAlert.updateMany({
        where: ours,
        data: {
          status: ALERT_STATUS.SENT,
          sentAt,
          resendId,
          lastError: null,
          emailPayload: null,
        },
      }),
      db.sentAlert.createMany({
        data: [{ shop, inventoryItemId, resendId, sentAt }],
        skipDuplicates: true,
      }),
    ]);
  } catch (error) {
    // The email went out but we couldn't record it. The row stays SENDING;
    // once it's stale a Shopify retry resends with the same key, Resend
    // returns the same result without a second email, and we record it then.
    console.error(`Couldn't record sent alert for ${shop}:`, error);
    return { status: 500, outcome: "sent-not-recorded" };
  }

  return { status: 200, outcome: "sent" };
}

async function findOrCreateAlert(db, shop, inventoryItemId, buildEmail) {
  try {
    return await db.lowStockAlert.create({
      data: {
        shop,
        inventoryItemId,
        status: ALERT_STATUS.PENDING,
        emailPayload: JSON.stringify(buildEmail()),
      },
    });
  } catch (error) {
    if (error.code !== "P2002") throw error;
  }
  // This item already has an alert for this episode (duplicate or retried
  // webhook): continue with that one.
  return db.lowStockAlert.findUnique({
    where: { shop_inventoryItemId: { shop, inventoryItemId } },
  });
}

// The claim didn't match. Work out why and answer Shopify accordingly.
async function explainUnclaimed(db, id, claimedAt) {
  const row = await db.lowStockAlert.findUnique({ where: { id } });

  if (!row) return { status: 200, outcome: "gone" };
  if (row.status === ALERT_STATUS.SENT) {
    return { status: 200, outcome: "already-sent" };
  }
  if (row.status === ALERT_STATUS.GAVE_UP) {
    return { status: 200, outcome: "gave-up" };
  }
  if (
    row.status === ALERT_STATUS.SENDING &&
    row.lastAttemptAt &&
    row.lastAttemptAt.getTime() >= claimedAt.getTime() - STALE_SENDING_MS
  ) {
    // Another request is sending it right now. Ask Shopify to come back
    // later; by then it's SENT (-> 200) or FAILED (-> we retry).
    return { status: 503, outcome: "in-progress" };
  }

  // The claim can also fail because another request owned the row and has
  // since finished with a retryable failure (FAILED) before our re-read. That
  // alert is still retryable, so never give up on it here: ask Shopify to
  // come back later, when the claim can succeed.
  const windowStart = new Date(claimedAt.getTime() - RETRY_WINDOW_MS);
  const limitReached =
    row.attempts >= MAX_ATTEMPTS ||
    row.alertedAt.getTime() <= windowStart.getTime();
  if (!limitReached) {
    return { status: 503, outcome: "retry-later" };
  }

  // Out of attempts, or past Resend's idempotency window: stop for good. The
  // WHERE re-checks the limits, so a row that changed since our read can't be
  // given up by mistake.
  await db.lowStockAlert.updateMany({
    where: {
      id,
      status: row.status,
      attempts: row.attempts,
      OR: [
        { attempts: { gte: MAX_ATTEMPTS } },
        { alertedAt: { lte: windowStart } },
      ],
    },
    data: { status: ALERT_STATUS.GAVE_UP },
  });
  console.error(
    `Giving up on low stock email for ${row.shop} after ${row.attempts} attempts:`,
    row.lastError ?? "no error recorded",
  );
  return { status: 200, outcome: "gave-up" };
}
