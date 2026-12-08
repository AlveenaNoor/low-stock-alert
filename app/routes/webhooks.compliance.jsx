import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { handleComplianceWebhook } from "../compliance.server";

export const action = async ({ request }) => {
  // Verifies Shopify's HMAC signature; an invalid one gets a 401 response.
  const { topic, shop } = await authenticate.webhook(request);

  console.log(`Received ${topic} for ${shop}`);

  const status = await handleComplianceWebhook({ db: prisma, topic, shop });
  if (status === 404) {
    return new Response("Unhandled topic", { status });
  }
  return new Response(null, { status });
};
