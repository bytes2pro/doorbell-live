/** Names, emails and words are deleted 21 days after a visitor's last ring. */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";

const KEEP_MS = 21 * 24 * 60 * 60_000;
const BATCH = 50;

/** One conversation a run, a batch of its rows at a time, until none is old enough. */
export const forget = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query("conversations")
      .withIndex("by_lastActivityAt", (q) => q.lt("lastActivityAt", Date.now() - KEEP_MS))
      .first();
    if (!old) return null;

    const messages = await ctx.db.query("messages").withIndex("by_conversationId", (q) => q.eq("conversationId", old._id)).take(BATCH);
    for (const row of messages) await ctx.db.delete("messages", row._id);
    const calls = await ctx.db.query("modelCalls").withIndex("by_conversationId", (q) => q.eq("conversationId", old._id)).take(BATCH);
    for (const row of calls) await ctx.db.delete("modelCalls", row._id);
    const proposals = await ctx.db
      .query("proposals")
      .withIndex("by_conversationId_and_gate_and_status", (q) => q.eq("conversationId", old._id))
      .take(BATCH);
    for (const row of proposals) {
      const approval = await ctx.db.query("approvals").withIndex("by_proposal", (q) => q.eq("proposal", row._id)).unique();
      if (approval) await ctx.db.delete("approvals", approval._id);
      const { slot_id } = row.content;
      if (row.gate === "owner" && row.status === "released" && slot_id) {
        const visit = await ctx.db
          .query("visits")
          .withIndex("by_deskId_and_slotId", (q) => q.eq("deskId", row.deskId).eq("slotId", slot_id))
          .unique();
        if (visit?.bookedHere) await ctx.db.delete("visits", visit._id);
      }
      await ctx.db.delete("proposals", row._id);
    }
    if (messages.length < BATCH && calls.length < BATCH && proposals.length < BATCH) await ctx.db.delete("conversations", old._id);
    await ctx.scheduler.runAfter(0, internal.cleanup.forget, {});
    return null;
  },
});
