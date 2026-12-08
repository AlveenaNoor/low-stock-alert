import { useEffect } from "react";
import { useLoaderData, useActionData, Form } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getSettings, DEFAULT_THRESHOLD } from "../settings.server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_THRESHOLD = 1000;

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const settings = await getSettings(admin, session.shop);

  return {
    threshold: settings.threshold ?? DEFAULT_THRESHOLD,
    email: settings.email ?? "",
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const threshold = Number(formData.get("threshold"));
  const email = String(formData.get("email") ?? "").trim();

  const errors = {};
  if (
    !Number.isInteger(threshold) ||
    threshold < 1 ||
    threshold > MAX_THRESHOLD
  ) {
    errors.threshold = `Threshold must be a whole number from 1 to ${MAX_THRESHOLD.toLocaleString("en-US")}`;
  }
  if (!EMAIL_PATTERN.test(email)) {
    errors.email = "Enter a valid email address";
  }
  if (Object.keys(errors).length > 0) {
    return { errors };
  }

  const previous = await prisma.settings.findUnique({
    where: { shop: session.shop },
    select: { threshold: true },
  });
  const thresholdChanged =
    (previous?.threshold ?? DEFAULT_THRESHOLD) !== threshold;

  await prisma.$transaction([
    prisma.settings.upsert({
      where: { shop: session.shop },
      update: { threshold, email },
      create: { shop: session.shop, threshold, email },
    }),
    // A new threshold changes which items count as low, so forget past alerts
    // and judge every item against the new number on its next stock change.
    ...(thresholdChanged
      ? [prisma.lowStockAlert.deleteMany({ where: { shop: session.shop } })]
      : []),
  ]);

  return { success: true };
};

export default function Settings() {
  const { threshold, email } = useLoaderData();
  const actionData = useActionData();
  const shopify = useAppBridge();

  useEffect(() => {
    if (actionData?.success) {
      shopify.toast.show("Settings saved");
    }
  }, [actionData, shopify]);

  return (
    <s-page heading="Settings" inlineSize="small">
      {/* data-save-bar shows Shopify's Save / Discard bar as soon as a field
          changes, and warns before leaving with unsaved changes. Save submits
          this form; Discard resets the fields to their saved values. */}
      <Form method="post" data-save-bar>
        <s-stack gap="base">
          <s-banner tone="info" heading="How alerts work">
            <s-paragraph>
              We send one email when an item&apos;s stock reaches your threshold
              or lower, and again only after it&apos;s restocked above it.
            </s-paragraph>
          </s-banner>
          <s-section heading="Alert email">
            <s-stack gap="base">
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-icon type="email" tone="info"></s-icon>
                <s-text color="subdued">Where we send low stock alerts</s-text>
              </s-stack>
              <s-email-field
                name="email"
                label="Email address"
                details="Low stock alerts are sent to this address."
                defaultValue={email}
                error={actionData?.errors?.email}
                required
              ></s-email-field>
            </s-stack>
          </s-section>
          <s-section heading="Low stock threshold">
            <s-stack gap="base">
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-icon type="inventory" tone="warning"></s-icon>
                <s-text color="subdued">When an item counts as low stock</s-text>
              </s-stack>
              <s-number-field
                name="threshold"
                label="Alert at this stock level or lower"
                details={`You'll get one email when an item's total stock (across all locations) reaches this number or lower. Changing it resets alerts: each item is checked again the next time its stock changes. Whole numbers from 1 to ${MAX_THRESHOLD.toLocaleString("en-US")}.`}
                defaultValue={String(threshold)}
                min={1}
                max={MAX_THRESHOLD}
                step={1}
                error={actionData?.errors?.threshold}
                required
              ></s-number-field>
            </s-stack>
          </s-section>
        </s-stack>
      </Form>
    </s-page>
  );
}
