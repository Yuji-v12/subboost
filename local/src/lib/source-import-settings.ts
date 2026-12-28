import { prisma } from "./prisma";

export async function getAllowUnsafeSubscriptionSources(adminId?: string): Promise<boolean> {
  if (!adminId) return false;
  const admin = await prisma.localAdmin.findUnique({
    where: { id: adminId },
    select: { allowUnsafeSubscriptionSources: true },
  });

  return admin?.allowUnsafeSubscriptionSources ?? false;
}
