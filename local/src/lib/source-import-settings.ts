import { prisma } from "./prisma";
import { isEffectiveAdmin } from "./user-quota";

export async function getAllowUnsafeSubscriptionSources(adminId?: string): Promise<boolean> {
  if (!adminId) return false;
  const admin = await prisma.localAdmin.findUnique({
    where: { id: adminId },
    select: { allowUnsafeSubscriptionSources: true, isAdmin: true, expiresAt: true },
  });

  if (!admin || !isEffectiveAdmin(admin)) return false;
  return admin.allowUnsafeSubscriptionSources === true;
}
