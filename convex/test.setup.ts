/// <reference types="vite/client" />
import { registerCore, sessionIdentity } from "@convex-dev/auth/test";
import { registerPassword } from "@convex-dev/auth/components/password/test";
import { registerUsername } from "@convex-dev/auth/components/username/test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

export const modules = import.meta.glob(["./**/*.ts", "./**/*.js", "!./**/*.test.ts", "!./**/*.setup.ts", "!./**/*.config.ts", "!./**/*.d.ts"]);

/** A Wednesday, so the first days offered are Friday, Monday and Tuesday. */
export const NOW = Date.UTC(2027, 0, 6, 10);
export const TODAY = "2027-01-06";

export function setup() {
  vi.useFakeTimers({ now: NOW });
  const t = convexTest(schema, modules);
  registerCore(t);
  registerPassword(t);
  registerUsername(t);
  registerRateLimiter(t);
  return t;
}
export type T = ReturnType<typeof setup>;

/** Run what is due now, but not the timers that wait for hours. */
export async function settle(t: T) {
  for (let i = 0; i < 4; i++) {
    vi.advanceTimersByTime(20);
    await t.finishInProgressScheduledFunctions();
  }
}

/** Sign up for real, and call as that session. */
export async function openWorkshop(t: T, username: string) {
  const result = await t.mutation(api.auth.signUpWithUsernamePassword, { username, password: `${username}-long-password-41` });
  if (result.status !== "complete") throw new Error("sign-up failed");
  const as = t.withIdentity(sessionIdentity(result.tokens));
  const me = await as.query(api.owner.me);
  return { as, slug: me!.slug, refreshToken: result.tokens.refreshToken };
}

let keys = 0;
export const newKey = () => `test${String(++keys).padStart(39, "0")}`;

export async function ring(t: T, slug: string, text: string, key = newKey(), fooled = false) {
  const outcome = await t.mutation(api.door.ring, { slug, key, text, fooled });
  await settle(t);
  return { key, outcome, thread: (await t.query(api.door.thread, { key }))! };
}

export const VISIT = "Could someone tune my upright on a Monday morning? I'm Sam Okafor, sam@example.com.";

/** Ring, then press Send on what was drafted. */
export async function ringAndSend(t: T, slug: string, text = VISIT) {
  const { key, thread } = await ring(t, slug, text);
  if (!thread.draft) throw new Error(`no draft: ${JSON.stringify(thread.messages)}`);
  const sent = await t.mutation(api.door.send, { key, id: thread.draft.id, hash: thread.draft.hash });
  return { key, sent, draft: thread.draft };
}

export const rows = (t: T, table: "visits" | "proposals" | "approvals" | "conversations" | "messages" | "modelCalls") =>
  t.run(async (ctx) => await ctx.db.query(table).take(500)) as Promise<any[]>;
export const booked = async (t: T) => (await rows(t, "visits")).filter((visit) => visit.bookedHere);
export type RequestId = Id<"proposals">;
