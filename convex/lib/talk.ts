/** Helpers shared by the doorstep, the desk's tools and the owner. */
import { dateOf } from "../../shared/diary";
import { checkRequest, LIMITS } from "../../shared/rules";
import type { CheckResult } from "../../shared/rules";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { freeFor } from "./diary";

export async function tell(
  ctx: MutationCtx,
  conversationId: Id<"conversations">,
  kind: Doc<"messages">["kind"],
  text: string,
  note?: string,
): Promise<void> {
  await ctx.db.insert("messages", { conversationId, kind, text, note });
}

/** A new draft closes the old one first, so there is at most one. */
export const openDraft = (ctx: QueryCtx | MutationCtx, conversationId: Id<"conversations">): Promise<Doc<"proposals"> | null> =>
  ctx.db
    .query("proposals")
    .withIndex("by_conversationId_and_gate_and_status", (q) =>
      q.eq("conversationId", conversationId).eq("gate", "visitor").eq("status", "pending"),
    )
    .first();

/** Requests waiting in a tray. The rules cap it, so this is all of them. */
export const waitingIn = (ctx: QueryCtx | MutationCtx, deskId: Id<"desks">): Promise<Doc<"proposals">[]> =>
  ctx.db
    .query("proposals")
    .withIndex("by_deskId_and_gate_and_status", (q) => q.eq("deskId", deskId).eq("gate", "owner").eq("status", "pending"))
    .take(LIMITS.tray);

/** The house rules, against the diary as it is now. */
export async function checkFor(
  ctx: MutationCtx,
  visitor: { _id?: Id<"conversations">; deskId: Id<"desks"> },
  input: unknown,
): Promise<CheckResult> {
  const free = await freeFor(ctx, visitor.deskId, dateOf(Date.now()));
  const tray = await waitingIn(ctx, visitor.deskId);
  return checkRequest(input, {
    freeSlotIds: new Set(free.map((slot) => slot.slot_id)),
    trayCount: tray.length,
    visitWaiting: tray.some((row) => row.conversationId === visitor._id && row.content.kind === "visit"),
  });
}
