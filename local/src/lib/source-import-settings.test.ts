import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
}));

vi.mock("./prisma", () => ({
  prisma: {
    localAdmin: { findUnique: mocks.findUnique },
  },
}));

import { getAllowUnsafeSubscriptionSources } from "./source-import-settings";

describe("local source import settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defaults to disabled when no administrator id is supplied", async () => {
    await expect(getAllowUnsafeSubscriptionSources()).resolves.toBe(false);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("defaults to disabled when the account does not exist", async () => {
    mocks.findUnique.mockResolvedValueOnce(null);

    await expect(getAllowUnsafeSubscriptionSources("admin-1")).resolves.toBe(false);
  });

  it("only enables unsafe sources for an effective admin with the flag set", async () => {
    mocks.findUnique.mockResolvedValueOnce({
      allowUnsafeSubscriptionSources: true,
      isAdmin: true,
      expiresAt: null,
    });

    await expect(getAllowUnsafeSubscriptionSources("admin-1")).resolves.toBe(true);
    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: { id: "admin-1" },
      select: { allowUnsafeSubscriptionSources: true, isAdmin: true, expiresAt: true },
    });
  });

  it("ignores historical flags on regular, expired, and disabled accounts", async () => {
    mocks.findUnique.mockResolvedValueOnce({
      allowUnsafeSubscriptionSources: true,
      isAdmin: false,
      expiresAt: null,
    });
    await expect(getAllowUnsafeSubscriptionSources("regular-1")).resolves.toBe(false);

    mocks.findUnique.mockResolvedValueOnce({
      allowUnsafeSubscriptionSources: true,
      isAdmin: true,
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
    });
    await expect(getAllowUnsafeSubscriptionSources("expired-admin")).resolves.toBe(false);

    mocks.findUnique.mockResolvedValueOnce({
      allowUnsafeSubscriptionSources: false,
      isAdmin: true,
      expiresAt: null,
    });
    await expect(getAllowUnsafeSubscriptionSources("admin-off")).resolves.toBe(false);
  });
});
