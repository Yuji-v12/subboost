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

  it("defaults to disabled when the administrator does not exist", async () => {
    mocks.findUnique.mockResolvedValueOnce(null);

    await expect(getAllowUnsafeSubscriptionSources("admin-1")).resolves.toBe(false);
  });

  it("reads the persisted setting of the requesting administrator", async () => {
    mocks.findUnique.mockResolvedValueOnce({ allowUnsafeSubscriptionSources: true });

    await expect(getAllowUnsafeSubscriptionSources("admin-1")).resolves.toBe(true);
    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: { id: "admin-1" },
      select: { allowUnsafeSubscriptionSources: true },
    });
  });
});
