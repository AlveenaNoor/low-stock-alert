/* eslint-env node */
// A stand-in for sendMail() that follows Resend's documented idempotency
// rules (https://resend.com/docs/dashboard/emails/idempotency-keys):
// - same key + same email within 24h: returns the first response, sends nothing
// - same key + different email: 409 invalid_idempotent_request
// `delivered` holds the emails Resend would actually have sent, so tests can
// count real duplicates rather than just calls.
//
// Queue what the next calls should do with fail(), failAfterAccept() and hold().

const resendError = (statusCode, code) =>
  Object.assign(
    new Error(`Resend rejected the email (${statusCode ?? "no status"} ${code})`),
    { statusCode, code },
  );

// Like real Resend ids, unique across every fake and test run.
const RUN = Date.now().toString(36);
let nextId = 0;

export function createFakeResend() {
  const keys = new Map(); // idempotency key -> { body, id }
  const plan = [];
  const fake = {
    calls: [], // every sendMail call: { email, options }
    delivered: [], // emails that would really have gone out
    // Next call gets this Resend error (statusCode null = no response).
    fail(statusCode, code = "application_error") {
      plan.push({ type: "fail", statusCode, code });
      return fake;
    },
    // Next call reaches Resend and is accepted, but the response is lost.
    failAfterAccept() {
      plan.push({ type: "lost-response" });
      return fake;
    },
    // Next call waits until release() is called, then succeeds.
    hold() {
      let release;
      const gate = new Promise((resolve) => (release = resolve));
      plan.push({ type: "hold", gate });
      return release;
    },
    async send(email, options = {}) {
      fake.calls.push({ email, options });
      const step = plan.shift() ?? { type: "ok" };
      if (step.type === "hold") await step.gate;
      if (step.type === "fail") throw resendError(step.statusCode, step.code);

      const body = JSON.stringify(email);
      const key = options.idempotencyKey;
      let id;
      const previous = key && keys.get(key);
      if (previous) {
        if (previous.body !== body) {
          throw resendError(409, "invalid_idempotent_request");
        }
        id = previous.id;
      } else {
        id = `re_fake_${RUN}_${++nextId}`;
        if (key) keys.set(key, { body, id });
        fake.delivered.push({ ...email, idempotencyKey: key, id });
      }

      if (step.type === "lost-response") throw resendError(null, "application_error");
      return { messageId: id };
    },
  };
  return fake;
}
