-- Track the email for each low-stock alert, so a saved alert no longer means
-- its email was sent.

-- Alerts that already exist were created by the old flow, which only kept a
-- row once Resend had accepted the email, so they are marked SENT. New rows
-- start as PENDING.
ALTER TABLE "LowStockAlert" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'SENT';
ALTER TABLE "LowStockAlert" ALTER COLUMN "status" SET DEFAULT 'PENDING';

ALTER TABLE "LowStockAlert"
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastAttemptAt" TIMESTAMP(3),
  ADD COLUMN "sentAt" TIMESTAMP(3),
  ADD COLUMN "resendId" TEXT,
  ADD COLUMN "lastError" TEXT,
  ADD COLUMN "emailPayload" TEXT;

-- An idempotent retry returns the same Resend id, so this stops the same
-- email being counted twice in "Emails sent this month".
CREATE UNIQUE INDEX "SentAlert_resendId_key" ON "SentAlert"("resendId");
