import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);

// Sends one email through Resend. The sender comes from MAIL_FROM, for example
// "Stocknudge <alerts@stocknudge.app>". Its domain must be verified in Resend,
// or Resend only delivers to the Resend account owner's own address.
// Throws if Resend reports a failure, so callers never treat it as sent.
//
// Options:
// - idempotencyKey: Resend's Idempotency-Key. Resending the same email with
//   the same key within 24 hours returns the first response instead of
//   sending a second email.
// - timeoutMs: give up waiting after this long. A timed-out request may still
//   have reached Resend, so callers must treat it as "outcome unknown".
//
// The thrown error has statusCode (null when no response arrived: network
// error or timeout) and code (Resend's error name, e.g. rate_limit_exceeded).
export async function sendMail(
  { to, subject, html, text },
  { idempotencyKey, timeoutMs } = {},
) {
  const from = process.env.MAIL_FROM;
  if (!from) {
    throw new Error("MAIL_FROM is not set");
  }

  const { data, error } = await resend.emails.send(
    { from, to, subject, html, text },
    {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    },
  );

  if (error) {
    // Log only Resend's error details, never the API key or email body.
    const failure = new Error(
      `Resend rejected the email (${error.statusCode ?? "no status"} ${error.name}): ${error.message}`,
    );
    failure.statusCode = error.statusCode ?? null;
    failure.code = error.name;
    throw failure;
  }

  return { messageId: data.id };
}
