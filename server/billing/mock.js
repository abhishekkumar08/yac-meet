/*
 * Mock payment provider: test mode only, no keys, no real money, no card details.
 * Each subscription carries a test "card" state in provider_ref: "mock_ok" pays,
 * "mock_decline" fails, so dunning can be tried from the admin console.
 */
import { randomBytes } from "node:crypto";

export const mockProvider = {
  id: "mock",
  testMode: true,
  checkout: async () => ({ ref: "mock_ok" }),
  charge: async ({ ref }) => (ref === "mock_decline" ? { ok: false, reason: "card_declined" } : { ok: true, receipt: `mock_${randomBytes(6).toString("hex")}` }),
  cancel: async () => ({ ok: true }),
};
