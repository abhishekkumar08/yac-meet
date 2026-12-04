/*
 * Plan catalogue. Prices are proposals waiting for the owner (docs/PRICING.md).
 * Limits are enforced on the server; the UI only shows them.
 * null means "no limit".
 */
export const PLANS = {
  trial: {
    id: "trial",
    trialDays: 14,
    pricePerSeatMinor: 0,
    limits: { seats: 10, participants: 25, meetingMinutes: 60, storageGb: 5, retentionDaysMax: 30 },
    features: { recording: true, breakouts: true, removePoweredBy: false, sso: false },
  },
  starter: {
    id: "starter",
    pricePerSeatMinor: 14900,
    limits: { seats: 25, participants: 25, meetingMinutes: 120, storageGb: 0, retentionDaysMax: 30 },
    features: { recording: false, breakouts: false, removePoweredBy: false, sso: false },
  },
  growth: {
    id: "growth",
    pricePerSeatMinor: 29900,
    limits: { seats: 250, participants: 50, meetingMinutes: 300, storageGb: 100, retentionDaysMax: 180 },
    features: { recording: true, breakouts: true, removePoweredBy: true, sso: false },
  },
  enterprise: {
    id: "enterprise",
    pricePerSeatMinor: 49900,
    limits: { seats: null, participants: 50, meetingMinutes: 1440, storageGb: 1000, retentionDaysMax: 365 },
    features: { recording: true, breakouts: true, removePoweredBy: true, sso: true },
  },
};

export const PLAN_ORDER = ["trial", "starter", "growth", "enterprise"];
export const PAID_PLANS = ["starter", "growth", "enterprise"];

/* The cheapest paid plan that has a feature or allows more of a limit; for upgrade prompts. */
export function upgradeFor(need) {
  return (
    PAID_PLANS.find((id) => {
      const p = PLANS[id];
      if (need.feature) return p.features[need.feature];
      const limit = p.limits[need.limit];
      return limit === null || limit >= need.value;
    }) ?? null
  );
}

export const within = (limit, value) => limit === null || value <= limit;
