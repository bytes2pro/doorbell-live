/**
 * Inside the workshop. Every function starts with `requireOwner` or `ownDesk`, and works
 * on that owner's desk only. The desk is never taken from an argument.
 */
import { v } from "convex/values";
import { dateOf, dayTitle, isDate, isOffered, openSlotIds, slotLabel, TIMES, workingDays } from "../shared/diary";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { ownDesk, ownRequest, requireOwner } from "./lib/access";
import { freeFor, visitAt, visitsAhead } from "./lib/diary";
import { approveOnce, decline as declineRow, recordApproval, refused, revise } from "./lib/gate";
import type { Refused } from "./lib/gate";
import { limits } from "./lib/limits";
import { tell, waitingIn } from "./lib/talk";
import { outcome, requestContent } from "./schema";

export const me = query({
  args: {},
  returns: v.union(v.null(), v.object({ slug: v.string() })),
  handler: async (ctx) => {
    const own = await ownDesk(ctx);
    return own && { slug: own.desk.slug };
  },
});

/** Requests waiting for a yes, and the last few decisions. */
export const tray = query({
  args: {},
  returns: v.object({
    waiting: v.array(
      v.object({
        id: v.id("proposals"),
        content: requestContent,
        when: v.union(v.null(), v.string()),
        hash: v.string(),
        revision: v.number(),
        expiresAt: v.number(),
        taken: v.boolean(),
        sameSender: v.boolean(),
      }),
    ),
    decided: v.array(
      v.object({ id: v.id("proposals"), content: requestContent, when: v.union(v.null(), v.string()), approved: v.boolean(), at: v.number() }),
    ),
  }),
  handler: async (ctx) => {
    const { desk } = await requireOwner(ctx);
    const waiting = await waitingIn(ctx, desk._id);
    const decided = await ctx.db
      .query("proposals")
      .withIndex("by_deskId_and_gate_and_decidedAt", (q) => q.eq("deskId", desk._id).eq("gate", "owner").gt("decidedAt", 0))
      .order("desc")
      .take(4);
    const when = (slot?: string) => (slot ? slotLabel(slot) : null);
    const sender = (contact: string) => contact.toLowerCase();
    return {
      waiting: await Promise.all(
        waiting.map(async (row) => ({
          id: row._id,
          content: row.content,
          when: when(row.content.slot_id),
          hash: row.hash,
          revision: row.revision,
          expiresAt: row.expiresAt,
          taken: row.content.slot_id !== undefined && (await visitAt(ctx, desk._id, row.content.slot_id)) !== null,
          // Only the owner is told this. Telling a visitor would reveal who else has rung.
          sameSender: waiting.some((other) => other._id !== row._id && sender(other.content.contact) === sender(row.content.contact)),
        })),
      ),
      decided: decided.map((row) => ({
        id: row._id,
        content: row.content,
        when: when(row.content.slot_id),
        approved: row.status === "released",
        at: row.decidedAt!,
      })),
    };
  },
});

/** The diary with names, for five days, and the free times she can move a visit to. */
export const diary = query({
  args: { today: v.string() },
  returns: v.object({
    days: v.array(
      v.object({
        date: v.string(),
        title: v.string(),
        slots: v.array(
          v.object({
            start: v.string(),
            offered: v.boolean(),
            visit: v.union(v.null(), v.object({ who: v.string(), where: v.string(), note: v.string(), bookedHere: v.boolean() })),
          }),
        ),
      }),
    ),
    free: v.array(v.object({ slot_id: v.string(), label: v.string() })),
  }),
  handler: async (ctx, { today }) => {
    const { desk } = await requireOwner(ctx);
    if (!isDate(today)) return { days: [], free: [] };
    const visits = new Map((await visitsAhead(ctx, desk._id, today)).map((visit) => [visit.slotId, visit]));
    return {
      days: workingDays(today, 5).map((date) => ({
        date,
        title: dayTitle(date),
        slots: TIMES.map(({ start }) => {
          const visit = visits.get(`${date}T${start}`);
          return {
            start,
            offered: isOffered(date, start),
            visit: visit ? { who: visit.who, where: visit.where, note: visit.note, bookedHere: visit.bookedHere } : null,
          };
        }),
      })),
      free: await freeFor(ctx, desk._id, today),
    };
  },
});

/** Tell Sentry which gate rule said no. Codes only: no names, words or fingerprints. */
async function noted(ctx: MutationCtx, refusal: Refused): Promise<Refused> {
  await ctx.scheduler.runAfter(0, internal.sentry.report, { event: "approval_refused", code: refusal.code });
  return refusal;
}

const NOT_THERE = refused("not_found", "There is no such request in your tray.");
const SLOWER = refused("slow_down", "Too many presses at once. Wait a moment.");

/**
 * The owner's yes. In this one transaction the approval is checked against the exact
 * content she read, used up, and the time is taken. Convex reruns the whole thing if
 * another booking lands first, so two approvals can never take the same time.
 */
export const approve = mutation({
  args: { id: v.id("proposals"), hash: v.string() },
  returns: outcome,
  handler: async (ctx, { id, hash }) => {
    const { userId, desk } = await requireOwner(ctx);
    if (!(await limits.limit(ctx, "ownerPress", { key: userId })).ok) return SLOWER;
    const row = await ownRequest(ctx, desk, id);
    if (!row) return NOT_THERE;
    const approval = await approveOnce(row, hash, userId, desk.ownerId);
    if (!approval.ok) return await noted(ctx, approval);

    const approved = approval.receipt.content as typeof row.content;
    if (approved.slot_id !== undefined) {
      if (await visitAt(ctx, desk._id, approved.slot_id)) return refused("taken", "That time is taken now. Choose another time first.");
      if (!openSlotIds(dateOf(Date.now())).includes(approved.slot_id)) {
        return refused("too_late", "That time is too close or has passed. Choose another time first.");
      }
      await ctx.db.insert("visits", {
        deskId: desk._id,
        slotId: approved.slot_id,
        who: approved.name,
        what: "Visit requested at the desk",
        where: "Address to follow",
        note: approved.message,
        bookedHere: true,
      });
    }
    await recordApproval(ctx, row, approval.receipt, userId);
    const what = approved.slot_id ? `your visit on ${slotLabel(approved.slot_id)}` : `your ${approved.kind}`;
    await tell(ctx, row.conversationId, "decided", `Yes to ${what}.`, "Sample site: no email is sent.");
    return { ok: true as const };
  },
});

export const decline = mutation({
  args: { id: v.id("proposals") },
  returns: outcome,
  handler: async (ctx, { id }) => {
    const { userId, desk } = await requireOwner(ctx);
    if (!(await limits.limit(ctx, "ownerPress", { key: userId })).ok) return SLOWER;
    const row = await ownRequest(ctx, desk, id);
    if (!row) return NOT_THERE;
    const result = await declineRow(ctx, row);
    if (!result.ok) return result;
    const what = row.content.slot_id ? `your visit on ${slotLabel(row.content.slot_id)}` : `your ${row.content.kind}`;
    await tell(ctx, row.conversationId, "decided", `No to ${what}. Please ring again to find another way.`);
    return { ok: true as const };
  },
});

/** Another time makes another fingerprint, so she has to read it and approve again. */
export const moveTime = mutation({
  args: { id: v.id("proposals"), slotId: v.string() },
  returns: outcome,
  handler: async (ctx, { id, slotId }) => {
    const { userId, desk } = await requireOwner(ctx);
    if (!(await limits.limit(ctx, "ownerPress", { key: userId })).ok) return SLOWER;
    const row = await ownRequest(ctx, desk, id);
    if (!row || row.content.kind !== "visit") return NOT_THERE;
    const free = await freeFor(ctx, desk._id, dateOf(Date.now()));
    if (!free.some((slot) => slot.slot_id === slotId)) return refused("taken", "That time is not free.");
    const moved = await revise(ctx, row, { ...row.content, slot_id: slotId });
    return moved.ok ? { ok: true as const } : moved;
  },
});
