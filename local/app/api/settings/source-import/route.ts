import { withCurrentAdmin } from "@local/lib/api-auth";
import { apiError, json, jsonBodyError, LOCAL_JSON_BODY_LIMITS, readJsonBody } from "@local/lib/http";
import { prisma } from "@local/lib/prisma";
import { isEffectiveAdmin } from "@local/lib/user-quota";

export async function GET() {
  return withCurrentAdmin(async (admin) => {
    const settings = await prisma.localAdmin.findUnique({
      where: { id: admin.id },
      select: { allowUnsafeSubscriptionSources: true, isAdmin: true, expiresAt: true },
    });

    if (!settings) return apiError("Local admin not found.", "NOT_FOUND", 404);
    const canManage = isEffectiveAdmin(settings);
    return json({
      allowUnsafeSubscriptionSources: canManage && settings.allowUnsafeSubscriptionSources === true,
      canManage,
    });
  });
}

export async function PATCH(request: Request) {
  return withCurrentAdmin(async (admin) => {
    if (!isEffectiveAdmin(admin)) return apiError("Admin privilege required.", "FORBIDDEN", 403);
    const parsedBody = await readJsonBody(request, LOCAL_JSON_BODY_LIMITS.small);
    if (!parsedBody.ok) return jsonBodyError(parsedBody);
    const body = parsedBody.value;

    const allowUnsafeSubscriptionSources =
      typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>).allowUnsafeSubscriptionSources
        : undefined;
    if (typeof allowUnsafeSubscriptionSources !== "boolean") {
      return apiError("allowUnsafeSubscriptionSources must be a boolean.", "VALIDATION_ERROR", 400);
    }

    const now = new Date();
    const updated = await prisma.localAdmin.updateMany({
      where: {
        id: admin.id,
        isAdmin: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      data: { allowUnsafeSubscriptionSources },
    });
    if (updated.count !== 1) return apiError("Admin privilege required.", "FORBIDDEN", 403);

    return json({ allowUnsafeSubscriptionSources, canManage: true });
  });
}
