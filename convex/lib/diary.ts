/** Reads of the private diary. The visitor's side only ever uses `freeFor`. */
import { freeTimes, openSlotIds } from "../../shared/diary";
import type { FreeQuery, Slot } from "../../shared/diary";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const visitAt = (ctx: QueryCtx | MutationCtx, deskId: Id<"desks">, slotId: string): Promise<Doc<"visits"> | null> =>
  ctx.db
    .query("visits")
    .withIndex("by_deskId_and_slotId", (q) => q.eq("deskId", deskId).eq("slotId", slotId))
    .unique();

/** At most one row per time in the ten open days, so the range is small. */
export async function visitsAhead(ctx: QueryCtx | MutationCtx, deskId: Id<"desks">, today: string): Promise<Doc<"visits">[]> {
  const open = openSlotIds(today);
  return await ctx.db
    .query("visits")
    .withIndex("by_deskId_and_slotId", (q) =>
      q.eq("deskId", deskId).gte("slotId", open[0]!).lte("slotId", open[open.length - 1]!),
    )
    .take(open.length);
}

export async function freeFor(ctx: QueryCtx | MutationCtx, deskId: Id<"desks">, today: string, query?: FreeQuery): Promise<Slot[]> {
  const taken = new Set((await visitsAhead(ctx, deskId, today)).map((visit) => visit.slotId));
  return freeTimes(today, taken, query);
}
