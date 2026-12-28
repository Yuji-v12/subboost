import { Children, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminUsersPage from "../../../local/app/dashboard/admin/page";

const ui = vi.hoisted(() => ({
  actor: { user: { isAdmin: true } as { isAdmin: boolean } | null, isLoading: false, fetchUser: vi.fn() },
  replace: vi.fn(),
  effects: [] as (() => void)[],
  values: [] as unknown[],
  index: 0,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: ui.replace }) }));
vi.mock("@subboost/ui/store/user-store", () => ({ useUserStore: () => ui.actor }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => void) => ui.effects.push(fn),
  useState: (initial: unknown) => {
    const index = ui.index++;
    if (!(index in ui.values)) ui.values[index] = initial;
    return [ui.values[index], (value: unknown) => {
      ui.values[index] = typeof value === "function" ? value(ui.values[index]) : value;
    }];
  },
}));

const member = {
  id: "sample", username: "member", isAdmin: false, isExpired: true,
  maxSubscriptions: 2, maxCustomTemplates: 1, maxNodesPerSubscription: 20,
  maxImportSourcesPerType: 3, expiresAt: new Date(0).toISOString(),
};
const fetchMock = vi.fn();
const confirm = vi.fn();
function render() {
  ui.index = 0;
  ui.effects = [];
  const controls = new Map<string, Record<string, any>>();
  function visit(children: ReactNode) {
    Children.forEach(children, child => {
      if (!isValidElement<Record<string, any>>(child)) return;
      const props = child.props;
      const label = Children.toArray(props.children).filter(item => typeof item === "string").join("").trim();
      if (props.onClick || props.onSubmit || props.id || props.type === "submit") controls.set(props.id ?? (props.onSubmit ? "form" : label), props);
      visit(props.children);
    });
  }
  const root = AdminUsersPage();
  visit(root);
  return { root, control: (name: string) => controls.get(name)! };
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
}

beforeEach(() => {
  vi.resetAllMocks();
  ui.actor.user = { isAdmin: true };
  ui.actor.isLoading = false;
  ui.values = [];
  vi.stubGlobal("fetch", fetchMock.mockImplementation(async () => Response.json({ users: [member] })));
  vi.stubGlobal("window", { confirm });
});
afterEach(() => { vi.unstubAllGlobals(); });

it("shows loading and redirects a non-admin without fetching accounts", () => {
  ui.actor.isLoading = true;
  expect(render().root.props.children).toContain("加载");
  ui.actor.isLoading = false;
  ui.actor.user = null;
  expect(render().root.props.children).toContain("加载");
  ui.actor.user = { isAdmin: false };
  expect(render().root.props.children).toContain("无权限");
  ui.effects.forEach(effect => effect());
  expect(ui.replace).toHaveBeenCalledWith("/dashboard");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("loads accounts, edits quotas and resets the form after saving", async () => {
  render();
  ui.effects.forEach(effect => effect());
  expect(render().control("刷新列表").disabled).toBe(true);
  await settle();
  render().control("编辑").onClick();
  const view = render();
  expect(view.control("username").disabled).toBe(true);
  expect(view.control("expiresAt").value).toContain("T");
  for (const id of ["maxSubscriptions", "maxCustomTemplates", "maxImportSourcesPerType", "maxNodesPerSubscription"]) {
    view.control(id).onChange({ target: { value: "5" } });
  }
  render().control("form").onSubmit({ preventDefault: vi.fn() });
  expect(render().control("保存中…").disabled).toBe(true);
  await settle();
  const [path, options] = fetchMock.mock.calls[1];
  expect(path).toBe("/api/admin/users/sample");
  expect(options.method).toBe("PATCH");
  expect(JSON.parse(options.body)).toEqual({ maxSubscriptions: 5, maxCustomTemplates: 5,
    maxImportSourcesPerType: 5, maxNodesPerSubscription: 5, expiresAt: member.expiresAt });
  expect(render().control("username").value).toBe("");
  expect(ui.values[3]).toBe("用户已更新");
});

it.each(["", "invalid"])("creates a regular account without an expiry for %j", async expiresAt => {
  const view = render();
  view.control("username").onChange({ target: { value: " member " } });
  view.control("password").onChange({ target: { value: "test-only" } });
  view.control("expiresAt").onChange({ target: { value: expiresAt } });
  render().control("form").onSubmit({ preventDefault: vi.fn() });
  await settle();
  const options = fetchMock.mock.calls[0][1];
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toMatchObject({ username: "member", isAdmin: false, expiresAt: null, password: "test-only" });
  expect(ui.values[3]).toBe("用户已创建");
});

it("only exposes quota editing for administrators and supports cancellation", () => {
  ui.values = [[{ ...member, isAdmin: true, expiresAt: null, isExpired: false }]];
  const view = render();
  expect(view.control("删除")).toBeUndefined();
  view.control("编辑配额").onClick();
  expect(render().control("expiresAt").value).toBe("");
  render().control("取消编辑").onClick();
  expect(render().control("username").disabled).toBe(false);
});

it.each([true, false])("requires confirmation and clears an active edit on deletion (%s)", async editing => {
  ui.values = [[{ ...member, isExpired: false }]];
  if (editing) render().control("编辑").onClick();
  confirm.mockReturnValueOnce(false).mockReturnValue(true);
  render().control("删除").onClick();
  expect(fetchMock).not.toHaveBeenCalled();
  render().control("删除").onClick();
  await settle();
  expect(fetchMock).toHaveBeenCalledWith("/api/admin/users/sample", { method: "DELETE" });
  expect(ui.values[3]).toContain("已删除");
  expect(render().control("username").disabled).toBe(false);
});

it.each([new Error("offline"), null])("recovers from request failures (%j)", async error => {
  ui.values = [[{ ...member, expiresAt: "invalid" }]];
  confirm.mockReturnValue(true);
  fetchMock.mockRejectedValue(error);
  render().control("刷新列表").onClick();
  await settle();
  expect(ui.values[2]).toBe(error?.message ?? "加载用户失败");
  render().control("编辑").onClick();
  expect(render().control("expiresAt").value).toBe("");
  render().control("form").onSubmit({ preventDefault: vi.fn() });
  await settle();
  expect(ui.values[2]).toBe(error?.message ?? "保存失败");
  render().control("删除").onClick();
  await settle();
  expect(ui.values[2]).toBe(error?.message ?? "删除失败");
  fetchMock.mockResolvedValueOnce(Response.json({}));
  render().control("刷新列表").onClick();
  await settle();
  expect(ui.values[0]).toEqual([]);
});
