import { useEffect } from "react";
import { useLoaderData, useActionData, useNavigation, Form } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getSettings, DEFAULT_THRESHOLD } from "../settings.server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  if (!Number.isInteger(threshold) || threshold < 1) {
    errors.threshold = "Threshold must be a whole number of 1 or more";
  }
  if (!EMAIL_PATTERN.test(email)) {
    errors.email = "Enter a valid email address";
  }
  if (Object.keys(errors).length > 0) {
    return { errors };
  }

  await prisma.settings.upsert({
    where: { shop: session.shop },
    update: { threshold, email },
    create: { shop: session.shop, threshold, email },
  });

  return { success: true };
};

export default function Settings() {
  const { threshold, email } = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const isSaving = navigation.state === "submitting";

  useEffect(() => {
    if (actionData?.success) {
      shopify.toast.show("Settings saved");
    }
  }, [actionData, shopify]);

  return (
    <s-page heading="Settings">
      <Form method="post">
        <s-section heading="Low stock alerts">
          <s-stack direction="block" gap="base">
            <s-number-field
              name="threshold"
              label="Low stock threshold"
              details="You'll get an alert when an item's total stock drops below this number."
              defaultValue={String(threshold)}
              min={1}
              step={1}
              error={actionData?.errors?.threshold}
            ></s-number-field>
            <s-email-field
              name="email"
              label="Alert email"
              details="Where low stock alerts are sent."
              defaultValue={email}
              error={actionData?.errors?.email}
            ></s-email-field>
            <s-button type="submit" variant="primary" loading={isSaving}>
              Save
            </s-button>
          </s-stack>
        </s-section>
      </Form>
    </s-page>
  );
}
