import prisma from "./db.server";

export const DEFAULT_THRESHOLD = 5;

// Returns the shop's settings, creating them on first use. If no alert email
// is saved yet, it defaults to the store owner's email so alerts work right
// after install, even if the merchant never opens the Settings page.
export async function getSettings(admin, shop) {
  const existing = await prisma.settings.findUnique({ where: { shop } });
  if (existing?.email) return existing;

  const response = await admin.graphql(`
    #graphql
    query shopEmail {
      shop {
        email
      }
    }
  `);
  const { data } = await response.json();
  const email = data?.shop?.email ?? null;

  return prisma.settings.upsert({
    where: { shop },
    update: { email },
    create: { shop, threshold: DEFAULT_THRESHOLD, email },
  });
}
