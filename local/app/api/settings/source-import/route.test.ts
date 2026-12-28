import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentAdmin: vi.fn(),
  prisma: {
    localAdmin: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

vi.mock("@local/lib/auth", () => ({
  getCurrentAdmin: mocks.getCurrentAdmin,
}));

vi.mock("@local/lib/prisma", () => ({
  prisma: mocks.prisma,
}));

import { GET, PATCH } from "./route";

const effectiveAdmin = {
  id: "admin-1",
  username: "admin",
  isAdmin: true,
  expiresAt: null,
  maxSubscriptions: 9999,
  maxNodesPerSubscription: 10000,
  maxCustomTemplates: 9999,
  maxImportSourcesPerType: 9999,
};

async function readJson(response: Response) {
  return { status: response.status, body: await response.json() };
}

function patchRequest(body: string) {
  return new Request("https://local.test/api/settings/source-import", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

describe("local source import settings route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentAdmin.mockResolvedValue(effectiveAdmin);
  });

  it("requires the local administrator for reads and writes", async () => {
    mocks.getCurrentAdmin.mockResolvedValue(null);

    await expect(readJson(await GET())).resolves.toEqual({
      status: 401,
      body: { error: "Authentication required.", code: "UNAUTHORIZED" },
    });
    await expect(readJson(await PATCH(patchRequest("{}")))).resolves.toEqual({
      status: 401,
      body: { error: "Authentication required.", code: "UNAUTHORIZED" },
    });
    expect(mocks.prisma.localAdmin.findUnique).not.toHaveBeenCalled();
    expect(mocks.prisma.localAdmin.updateMany).not.toHaveBeenCalled();
  });

  it("returns the effective persisted setting for an effective admin", async () => {
    mocks.prisma.localAdmin.findUnique.mockResolvedValueOnce({
      allowUnsafeSubscriptionSources: true,
      isAdmin: true,
      expiresAt: null,
    });

    await expect(readJson(await GET())).resolves.toEqual({
      status: 200,
      body: { allowUnsafeSubscriptionSources: true, canManage: true },
    });
    expect(mocks.prisma.localAdmin.findUnique).toHaveBeenCalledWith({
      where: { id: "admin-1" },
      select: { allowUnsafeSubscriptionSources: true, isAdmin: true, expiresAt: true },
    });
  });

  it("neutralizes historical switches on regular and expired accounts", async () => {
    mocks.prisma.localAdmin.findUnique.mockResolvedValueOnce({
      allowUnsafeSubscriptionSources: true,
      isAdmin: false,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    });
    await expect(readJson(await GET())).resolves.toEqual({
      status: 200,
      body: { allowUnsafeSubscriptionSources: false, canManage: false },
    });

    mocks.getCurrentAdmin.mockResolvedValueOnce({
      ...effectiveAdmin,
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
    });
    mocks.prisma.localAdmin.findUnique.mockResolvedValueOnce({
      allowUnsafeSubscriptionSources: true,
      isAdmin: true,
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
    });
    await expect(readJson(await GET())).resolves.toEqual({
      status: 200,
      body: { allowUnsafeSubscriptionSources: false, canManage: false },
    });
  });

  it("rejects saving by regular, expired, and revoked accounts", async () => {
    mocks.getCurrentAdmin.mockResolvedValueOnce({ ...effectiveAdmin, isAdmin: false });
    await expect(
      readJson(await PATCH(patchRequest(JSON.stringify({ allowUnsafeSubscriptionSources: true }))))
    ).resolves.toEqual({
      status: 403,
      body: { error: "Admin privilege required.", code: "FORBIDDEN" },
    });

    mocks.getCurrentAdmin.mockResolvedValueOnce({
      ...effectiveAdmin,
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
    });
    await expect(
      readJson(await PATCH(patchRequest(JSON.stringify({ allowUnsafeSubscriptionSources: true }))))
    ).resolves.toEqual({
      status: 403,
      body: { error: "Admin privilege required.", code: "FORBIDDEN" },
    });

    mocks.prisma.localAdmin.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      readJson(await PATCH(patchRequest(JSON.stringify({ allowUnsafeSubscriptionSources: true }))))
    ).resolves.toEqual({
      status: 403,
      body: { error: "Admin privilege required.", code: "FORBIDDEN" },
    });
    expect(mocks.prisma.localAdmin.updateMany).toHaveBeenCalledTimes(1);
  });

  it("updates the setting with a boolean value when current permission still holds", async () => {
    mocks.prisma.localAdmin.updateMany.mockResolvedValueOnce({ count: 1 });

    await expect(
      readJson(await PATCH(patchRequest(JSON.stringify({ allowUnsafeSubscriptionSources: true }))))
    ).resolves.toEqual({
      status: 200,
      body: { allowUnsafeSubscriptionSources: true, canManage: true },
    });
    expect(mocks.prisma.localAdmin.updateMany).toHaveBeenCalledWith({
      where: {
        id: "admin-1",
        isAdmin: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
      },
      data: { allowUnsafeSubscriptionSources: true },
    });
  });

  it("rejects malformed JSON and non-boolean values", async () => {
    await expect(readJson(await PATCH(patchRequest("{")))).resolves.toEqual({
      status: 400,
      body: { error: "Invalid JSON body.", code: "BAD_REQUEST" },
    });
    await expect(
      readJson(await PATCH(patchRequest(JSON.stringify({ allowUnsafeSubscriptionSources: "yes" }))))
    ).resolves.toEqual({
      status: 400,
      body: {
        error: "allowUnsafeSubscriptionSources must be a boolean.",
        code: "VALIDATION_ERROR",
      },
    });
    expect(mocks.prisma.localAdmin.updateMany).not.toHaveBeenCalled();
  });

  it("rejects settings bodies above 64 KiB", async () => {
    const response = await PATCH(new Request("https://local.test/api/settings/source-import", {
      method: "PATCH",
      headers: { "content-length": String(64 * 1024 + 1) },
      body: "{}",
    }));
    expect(await readJson(response)).toEqual({
      status: 413,
      body: { error: "Request body is too large.", code: "PAYLOAD_TOO_LARGE" },
    });
  });
});
