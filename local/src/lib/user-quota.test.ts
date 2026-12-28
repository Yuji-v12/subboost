import { describe, expect, it } from "vitest";
import {
  ADMIN_DEFAULT_QUOTA,
  EXPIRED_NODE_NAME,
  LocalUserPolicyError,
  REGULAR_USER_DEFAULT_QUOTA,
  assertUserCanWriteSubscriptions,
  assertUserCanWriteTemplates,
  assertWithinImportSourceQuota,
  assertWithinNodeQuota,
  assertWithinSubscriptionQuota,
  assertWithinTemplateQuota,
  buildExpiredClashYaml,
  buildExpiredPlaceholderNode,
  isEffectiveAdmin,
  isUserExpired,
  quotaFromUser,
  type LocalUserQuotaFields,
} from "./user-quota";

function regular(overrides: Partial<LocalUserQuotaFields> = {}): LocalUserQuotaFields {
  return {
    isAdmin: false,
    maxSubscriptions: 1,
    maxNodesPerSubscription: 2,
    maxCustomTemplates: 1,
    maxImportSourcesPerType: 1,
    expiresAt: null,
    ...overrides,
  };
}

describe("local user quota policy", () => {
  it("returns unlimited defaults for administrators and stored fields for regular users", () => {
    expect(quotaFromUser(regular({ isAdmin: true }))).toEqual(ADMIN_DEFAULT_QUOTA);
    expect(quotaFromUser(regular())).toEqual({
      maxSubscriptions: 1,
      maxNodesPerSubscription: 2,
      maxCustomTemplates: 1,
      maxImportSourcesPerType: 1,
      canUseSubscriptionLink: true,
    });
    expect(REGULAR_USER_DEFAULT_QUOTA).toMatchObject({ maxSubscriptions: 1, maxNodesPerSubscription: 300 });
  });

  it("detects expired regular accounts but never expires administrators", () => {
    const now = new Date("2026-07-23T00:00:00.000Z");
    expect(isUserExpired(regular({ expiresAt: new Date("2026-07-22T23:59:59.000Z") }), now)).toBe(true);
    expect(isUserExpired(regular({ expiresAt: new Date("2026-07-23T00:00:01.000Z") }), now)).toBe(false);
    expect(isUserExpired(regular({ expiresAt: null }), now)).toBe(false);
    expect(isUserExpired(regular({ isAdmin: true, expiresAt: new Date("2020-01-01T00:00:00.000Z") }), now)).toBe(false);
  });

  it("treats only non-expired administrators as effective admins", () => {
    const now = new Date("2026-07-23T00:00:00.000Z");
    expect(isEffectiveAdmin({ isAdmin: true, expiresAt: null }, now)).toBe(true);
    expect(isEffectiveAdmin({ isAdmin: true, expiresAt: new Date("2026-07-24T00:00:00.000Z") }, now)).toBe(true);
    expect(isEffectiveAdmin({ isAdmin: true, expiresAt: new Date("2026-07-23T00:00:00.000Z") }, now)).toBe(false);
    expect(isEffectiveAdmin({ isAdmin: false, expiresAt: null }, now)).toBe(false);
  });

  it("enforces subscription, node, template and import-source boundaries", () => {
    const user = regular();
    expect(() => assertWithinSubscriptionQuota(user, 0)).not.toThrow();
    expect(() => assertWithinSubscriptionQuota(user, 1)).toThrow(LocalUserPolicyError);
    expect(() => assertWithinNodeQuota(user, 2)).not.toThrow();
    expect(() => assertWithinNodeQuota(user, 3)).toThrow("节点数量超过上限（3/2）");
    expect(() => assertWithinTemplateQuota(user, 0)).not.toThrow();
    expect(() => assertWithinTemplateQuota(user, 1)).toThrow("模板配额已用尽");
    expect(() =>
      assertWithinImportSourceQuota(user, {
        sources: [{ type: "url" }, { type: "url", content: "https://example.com" }],
      })
    ).toThrow("导入源配额超限");
    expect(() => assertWithinImportSourceQuota(user, { sources: [{ type: "url" }] })).not.toThrow();
    expect(() => assertWithinImportSourceQuota(regular({ isAdmin: true }), {
      sources: [{ type: "url" }, { type: "url" }],
    })).not.toThrow();
  });

  it("blocks writes for expired users while keeping reads available", () => {
    const expired = regular({ expiresAt: new Date("2020-01-01T00:00:00.000Z") });
    expect(() => assertUserCanWriteSubscriptions(expired)).toThrow("账号已到期，无法编辑订阅。");
    expect(() => assertUserCanWriteTemplates(expired)).toThrow("账号已到期，无法编辑模板。");
    expect(() => assertUserCanWriteSubscriptions(regular())).not.toThrow();
    expect(() => assertUserCanWriteSubscriptions(regular({ isAdmin: true, expiresAt: new Date("2020-01-01") }))).not.toThrow();
  });

  it("builds the expired placeholder node and Clash YAML", () => {
    expect(buildExpiredPlaceholderNode()).toEqual({
      name: EXPIRED_NODE_NAME,
      type: "socks5",
      server: "127.0.0.1",
      port: 1,
    });
    const yaml = buildExpiredClashYaml();
    expect(yaml).toContain("proxies:");
    expect(yaml).toContain("name: 已到期");
    expect(yaml).toContain("rules:");
    expect(yaml).toContain("MATCH,PROXY");
  });
});
