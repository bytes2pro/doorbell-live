import { DAY, HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "../_generated/api";

/** Limits are per visitor, per desk and overall, because a visitor can always make a new key. */
export const limits = new RateLimiter(components.rateLimiter, {
  ringPerVisitor: { kind: "token bucket", rate: 10, period: MINUTE, capacity: 6 },
  ringPerDesk: { kind: "token bucket", rate: 120, period: HOUR, capacity: 40 },
  ringOverall: { kind: "token bucket", rate: 1500, period: HOUR, capacity: 300, shards: 4 },
  visitorPress: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 10 },
  ownerPress: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 20 },
  newDesk: { kind: "token bucket", rate: 60, period: HOUR, capacity: 30 },
  assistantRead: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 30 },
  assistantDraft: { kind: "token bucket", rate: 40, period: HOUR, capacity: 15 },
  assistantCheck: { kind: "token bucket", rate: 600, period: MINUTE, capacity: 200, shards: 2 },
  modelPerDesk: { kind: "token bucket", rate: 60, period: DAY, capacity: 60 },
  modelOverall: { kind: "token bucket", rate: 400, period: DAY, capacity: 200 },
  report: { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
});

export const SLOW_DOWN = "Too many rings just now. Please wait a minute and try again.";
