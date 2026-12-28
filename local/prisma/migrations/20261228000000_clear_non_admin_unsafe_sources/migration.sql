-- 内网访问放宽仅允许有效管理员使用；清理普通/过期账号历史遗留的开关值。
UPDATE "LocalAdmin"
SET "allowUnsafeSubscriptionSources" = false
WHERE "isAdmin" = false
   OR ("expiresAt" IS NOT NULL AND "expiresAt" <= CURRENT_TIMESTAMP);
