import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../../local/app/api/admin/users/route";
import { DELETE, PATCH } from "../../../local/app/api/admin/users/[id]/route";
import { createManagedUser, getUserQuotaContext, updateManagedUser } from "@local/lib/user-admin-service";
import { LocalUserPolicyError } from "@local/lib/user-quota";

const { db, current, hash } = vi.hoisted(() => ({
  db: {
    findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
  },
  current: vi.fn(),
  hash: vi.fn(),
}));
vi.mock("@local/lib/auth", () => ({ getCurrentAdmin: current }));
vi.mock("@local/lib/prisma", () => ({ prisma: { localAdmin: db } }));
vi.mock("bcryptjs", () => ({ default: { hash } }));

const account = {
  id: "member", username: "member", passwordHash: "test-hash", isAdmin: false,
  expiresAt: null, lastLoginAt: null, createdAt: new Date(0), updatedAt: new Date(0),
  _count: { subscriptions: 2, templates: 1 },
};
const admin = { ...account, id: "owner", isAdmin: true };
const credentials = { username: " member ", password: "test-only" };
const context = { params: Promise.resolve({ id: account.id }) };
function request(value: unknown) {
  return new Request("https://example.test/api/admin/users", {
    method: "POST", body: JSON.stringify(value), headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  current.mockResolvedValue(admin);
  hash.mockResolvedValue(account.passwordHash);
  db.findUnique.mockResolvedValue(account);
  db.update.mockImplementation(({ data }) => ({ ...account, ...data }));
  db.create.mockImplementation(({ data }) => ({ ...account, ...data }));
});

describe("managed account policies", () => {
  it.each([[null, 401], [account, 403], [{ ...admin, expiresAt: new Date(0) }, 403]] as const)(
    "denies unauthorized access for %o", async (actor, status) => {
      current.mockResolvedValue(actor);
      expect((await GET()).status).toBe(status);
      expect((await POST(request(credentials))).status).toBe(status);
      expect(db.findMany).not.toHaveBeenCalled();
      expect(db.create).not.toHaveBeenCalled();
    }
  );

  it("lists usage and expiry without password material", async () => {
    db.findMany.mockResolvedValue([admin, { ...account, expiresAt: new Date(0), lastLoginAt: new Date(0) }]);
    const { users } = await (await GET()).json();
    expect(users[0]).toMatchObject({ isExpired: false, expiresAt: null, lastLoginAt: null });
    expect(users[1]).toMatchObject({ isExpired: true, subscriptionCount: 2, templateCount: 1,
      lastLoginAt: new Date(0).toISOString() });
    for (const user of users) expect(user).not.toHaveProperty("passwordHash");
    await getUserQuotaContext(account.id);
    expect(db.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: account.id } }));
  });

  it.each([null, [], "wrong shape", 1])("rejects invalid JSON bodies (%j)", async (value) => {
    expect((await POST(request(value))).status).toBe(400);
    expect((await PATCH(request(value), context)).status).toBe(400);
    await expect(createManagedUser(value)).rejects.toThrow("请求体无效");
    await expect(updateManagedUser(account.id, value)).rejects.toThrow("请求体无效");
  });

  it("rejects malformed JSON before account writes", async () => {
    const malformed = () => new Request("https://example.test", { method: "POST", body: "{" });
    expect((await POST(malformed())).status).toBe(400);
    expect((await PATCH(malformed(), context)).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each([{ username: 123 }, { username: "x".repeat(65) }, { password: "short" },
    { expiresAt: 42 }, { expiresAt: "invalid" }, { maxSubscriptions: -1 },
    { maxCustomTemplates: 1.5 }, { maxNodesPerSubscription: "NaN" }])("validates %j before creation", async (invalid) => {
    db.findUnique.mockResolvedValue(null);
    expect((await POST(request({ ...credentials, ...invalid }))).status).toBe(400);
    expect(db.create).not.toHaveBeenCalled();
  });

  it("rejects duplicate usernames", async () => {
    const response = await POST(request(credentials));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("已存在");
  });

  it.each([true, false])("assigns role defaults for isAdmin=%s", async (isAdmin) => {
    db.findUnique.mockResolvedValue(null);
    const response = await POST(request({ ...credentials, isAdmin, maxCustomTemplates: null, maxSubscriptions: "" }));
    expect(response.status).toBe(201);
    expect(hash).toHaveBeenCalledWith(credentials.password, 12);
    const { user } = await response.json();
    expect(user).toMatchObject({ username: "member", isAdmin, expiresAt: null, maxSubscriptions: isAdmin ? 9999 : 1 });
    expect(user).not.toHaveProperty("passwordHash");
  });

  it("updates all limits, expiry and password, and clears stale source access", async () => {
    const limits = { maxNodesPerSubscription: 3, maxCustomTemplates: 0, maxImportSourcesPerType: 1 };
    const expiresAt = new Date(0).toISOString();
    const response = await PATCH(request({ ...limits, expiresAt, maxSubscriptions: "2", password: credentials.password }), context);
    expect((await response.json()).user).toMatchObject({ ...limits, maxSubscriptions: 2, expiresAt, isExpired: true });
    expect(db.update.mock.calls[0][0].data).toMatchObject({ passwordHash: account.passwordHash, allowUnsafeSubscriptionSources: false });
    await updateManagedUser(account.id, { password: "", expiresAt: "" });
    expect(db.update.mock.calls[1][0].data).toEqual({ expiresAt: null, allowUnsafeSubscriptionSources: false });
    await updateManagedUser(account.id, { isAdmin: true, expiresAt: null });
    expect(db.update.mock.calls[2][0].data).toEqual({ isAdmin: true, expiresAt: null });
  });

  it.each([{ expiresAt: undefined }, { password: "short" }, { maxSubscriptions: null }])("rejects invalid edits %j", async (body) => {
    await expect(updateManagedUser(account.id, body)).rejects.toThrow();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("distinguishes missing users from protected users", async () => {
    db.findUnique.mockResolvedValue(null);
    expect((await PATCH(request({}), context)).status).toBe(404);
    expect((await DELETE(request({}), context)).status).toBe(404);
    expect((await DELETE(request({}), { params: Promise.resolve({ id: admin.id }) })).status).toBe(400);
    expect(db.delete).not.toHaveBeenCalled();
  });

  it("protects the sole admin and clears access during demotion", async () => {
    db.findUnique.mockResolvedValue({ ...account, isAdmin: true });
    db.count.mockResolvedValue(1);
    expect((await PATCH(request({ isAdmin: false }), context)).status).toBe(400);
    expect((await DELETE(request({}), context)).status).toBe(400);
    expect(db.delete).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    db.count.mockResolvedValue(2);
    expect((await DELETE(request({}), context)).status).toBe(200);
    expect((await PATCH(request({ isAdmin: false }), context)).status).toBe(200);
    expect(db.update.mock.calls[0][0].data).toEqual({ isAdmin: false, allowUnsafeSubscriptionSources: false });
  });

  it("removes ordinary users without checking the administrator count", async () => {
    expect((await DELETE(request({}), context)).status).toBe(200);
    expect(db.count).not.toHaveBeenCalled();
    expect(db.delete).toHaveBeenCalledWith({ where: { id: account.id } });
  });

  it.each([[new LocalUserPolicyError("policy", 403), 403], ["unknown", 400]] as const)(
    "maps policy and unexpected errors for writes", async (error, status) => {
      db.findUnique.mockRejectedValue(error);
      expect((await POST(request(credentials))).status).toBe(status);
      expect((await PATCH(request({}), context)).status).toBe(status);
      expect((await DELETE(request({}), context)).status).toBe(status);
    }
  );
});
