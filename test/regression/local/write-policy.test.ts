import { expect, it, vi } from "vitest";
import { LocalUserPolicyError } from "@local/lib/user-quota";
import { createSubscriptionResponse, updateSubscriptionResponse, deleteSubscriptionResponse,
  refreshSubscriptionResponse } from "@local/lib/subscription-route-handlers";
import { POST, DELETE } from "../../../local/app/api/templates/route";

const write = vi.hoisted(() => vi.fn());
vi.mock("@local/lib/auth", () => ({ getCurrentAdmin: async () => ({ id: "member" }) }));
vi.mock("@local/lib/template-service", () => ({ createTemplate: write, deleteTemplate: write }));
vi.mock("@local/lib/subscription-service", () => ({
  createSubscription: write, updateSubscription: write, deleteSubscription: write, refreshSubscription: write,
}));

it.each([[new LocalUserPolicyError("expired", 403), 403], [new Error("invalid"), 400], [null, 400]] as const)(
  "preserves policy status for subscription and template writes (%j)", async (error, status) => {
    write.mockRejectedValue(error);
    const request = () => new Request("https://example.test/?id=one", {
      method: "POST", body: "{}", headers: { "Content-Type": "application/json" },
    });
    const responses = await Promise.all([
      createSubscriptionResponse(request()), updateSubscriptionResponse(request(), "one"),
      deleteSubscriptionResponse("one"), refreshSubscriptionResponse("one"), POST(request()), DELETE(request()),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(status);
      if (error instanceof Error) expect((await response.json()).error).toBe(error.message);
    }
  }
);
