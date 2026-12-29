/** Private work behind the door. Browsers and assistants cannot call any of this. */
import { v } from "convex/values";
import { dateOf, isDate, slotLabel } from "../shared/diary";
import { SHOWN_SLOTS } from "../shared/tools";
import { internalMutation, internalQuery } from "./_generated/server";
import { deskBySlug } from "./lib/access";
import { freeFor } from "./lib/diary";
import { decline, propose } from "./lib/gate";
import { limits, SLOW_DOWN } from "./lib/limits";
import { checkFor, openDraft, tell } from "./lib/talk";
import { messageKind } from "./schema";

/** Everything the model may know about a visitor: their own conversation. */
export const history = internalQuery({
  args: { conversationId: v.id("conversations"), turn: v.number() },
  returns: v.union(v.null(), v.object({ deskId: v.id("desks"), messages: v.array(v.object({ kind: messageKind, text: v.string() })) })),
  handler: async (ctx, { conversationId, turn }) => {
    const conversation = await ctx.db.get("conversations", conversationId);
    if (!conversation || conversation.turn !== turn || !conversation.thinking) return null;
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversationId))
      .order("desc")
      .take(24);
    return { deskId: conversation.deskId, messages: messages.reverse().map(({ kind, text }) => ({ kind, text })) };
  },
});

const freeList = v.object({
  free: v.array(v.object({ slot_id: v.string(), label: v.string() })),
  total: v.number(),
  note: v.string(),
});

/** The only view of the diary the desk has. It is built from times alone. */
export const freeTimes = internalQuery({
  args: { deskId: v.id("desks"), today: v.string(), day: v.optional(v.string()), part: v.optional(v.string()) },
  returns: freeList,
  handler: async (ctx, { deskId, today, day, part }) => {
    const free = isDate(today) ? await freeFor(ctx, deskId, today, { day, part }) : [];
    return { free: free.slice(0, SHOWN_SLOTS), total: free.length, note: "Free times only." };
  },
});

const requestInput = v.object({
  kind: v.string(),
  name: v.string(),
  contact: v.string(),
  message: v.string(),
  slot_id: v.optional(v.string()),
});
const drafted = v.union(
  v.object({ ok: v.literal(true), status: v.string(), time: v.optional(v.string()) }),
  v.object({ ok: v.literal(false), reason: v.string() }),
);

/** The AI's one power: put a draft in front of the visitor. The rules are checked here, in code. */
export const draft = internalMutation({
  args: { conversationId: v.id("conversations"), turn: v.number(), input: requestInput },
  returns: drafted,
  handler: async (ctx, { conversationId, turn, input }) => {
    const conversation = await ctx.db.get("conversations", conversationId);
    if (!conversation || conversation.turn !== turn || !conversation.thinking) return { ok: false as const, reason: "This ring is over." };
    const checked = await checkFor(ctx, conversation, input);
    if (!checked.ok) {
      await tell(ctx, conversationId, "refused", checked.reason);
      return checked;
    }
    const old = await openDraft(ctx, conversationId);
    if (old) await decline(ctx, old);
    await propose(ctx, "visitor", { deskId: conversation.deskId, conversationId }, { ...checked.request, via: conversation.via });
    const slot = checked.request.slot_id;
    return { ok: true as const, status: "Waiting for the visitor to press Send. Nothing is sent or booked.", ...(slot ? { time: slotLabel(slot) } : {}) };
  },
});

/** Finish a ring: what the desk says, what was refused, and what the model was sent. */
export const finish = internalMutation({
  args: {
    conversationId: v.id("conversations"),
    turn: v.number(),
    kind: v.union(v.literal("desk"), v.literal("error")),
    text: v.string(),
    note: v.optional(v.string()),
    unknownTools: v.array(v.string()),
    calls: v.array(v.object({ model: v.string(), body: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, { conversationId, turn, kind, text, note, unknownTools, calls }) => {
    const conversation = await ctx.db.get("conversations", conversationId);
    if (!conversation || conversation.turn !== turn || !conversation.thinking) return null;
    for (const name of unknownTools) await tell(ctx, conversationId, "refused", `There is no tool called ${name}.`);
    await tell(ctx, conversationId, kind, text, note);
    for (const call of calls) await ctx.db.insert("modelCalls", { conversationId, ...call });
    await ctx.db.patch("conversations", conversationId, { thinking: false, lastActivityAt: Date.now() });
    return null;
  },
});

export const giveUp = internalMutation({
  args: { conversationId: v.id("conversations"), turn: v.number() },
  returns: v.null(),
  handler: async (ctx, { conversationId, turn }) => {
    const conversation = await ctx.db.get("conversations", conversationId);
    if (!conversation || conversation.turn !== turn || !conversation.thinking) return null;
    await ctx.db.patch("conversations", conversationId, { thinking: false });
    await tell(ctx, conversationId, "error", "The desk took too long to answer. Please ring again.");
    return null;
  },
});

/** One real model answer, if today's allowance has one left. */
export const takeModelTurn = internalMutation({
  args: { deskId: v.id("desks") },
  returns: v.boolean(),
  handler: async (ctx, { deskId }) =>
    (await limits.limit(ctx, "modelPerDesk", { key: deskId })).ok && (await limits.limit(ctx, "modelOverall")).ok,
});

/** Runs when a draft or a request has waited too long. The gate also checks the time itself. */
export const expire = internalMutation({
  args: { id: v.id("proposals") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("proposals", id);
    if (!row || row.status !== "pending" || Date.now() < row.expiresAt) return null;
    await ctx.db.patch("proposals", id, { status: "expired" });
    const text = row.gate === "owner" ? "Odile did not answer within two days, so this request is closed. Please ring again." : "The draft waited an hour and was thrown away. Nothing was sent.";
    await tell(ctx, row.conversationId, "error", text);
    return null;
  },
});

// ---------- For a visitor's own assistant, through http.ts ----------

export const assistantFree = internalMutation({
  args: { slug: v.string(), day: v.optional(v.string()), part: v.optional(v.string()) },
  returns: v.union(freeList, v.object({ ok: v.literal(false), reason: v.string() })),
  handler: async (ctx, { slug, day, part }) => {
    const desk = await deskBySlug(ctx, slug);
    if (!desk) return { ok: false as const, reason: "There is no such door." };
    if (!(await limits.limit(ctx, "assistantRead", { key: desk._id })).ok) return { ok: false as const, reason: SLOW_DOWN };
    const free = await freeFor(ctx, desk._id, dateOf(Date.now()), { day, part });
    return { free: free.slice(0, SHOWN_SLOTS), total: free.length, note: "Free times only." };
  },
});

/** An assistant leaves a draft. Its person opens the link, reads it and presses Send. */
export const assistantDraft = internalMutation({
  args: { slug: v.string(), keyHash: v.string(), input: requestInput },
  returns: drafted,
  handler: async (ctx, { slug, keyHash, input }) => {
    const desk = await deskBySlug(ctx, slug);
    if (!desk) return { ok: false as const, reason: "There is no such door." };
    if (!(await limits.limit(ctx, "assistantDraft", { key: desk._id })).ok || !(await limits.limit(ctx, "ringOverall")).ok) {
      return { ok: false as const, reason: SLOW_DOWN };
    }
    const checked = await checkFor(ctx, { deskId: desk._id }, input);
    if (!checked.ok) return checked;
    const via = "an AI assistant";
    const conversationId = await ctx.db.insert("conversations", { deskId: desk._id, keyHash, via, turn: 0, thinking: false, lastActivityAt: Date.now() });
    await tell(ctx, conversationId, "desk", "Your assistant wrote this request. Check every line. Nothing goes to Odile until you press Send.");
    await propose(ctx, "visitor", { deskId: desk._id, conversationId }, { ...checked.request, via });
    const slot = checked.request.slot_id;
    return { ok: true as const, status: "Waiting for the visitor to open the link and press Send. Nothing is sent or booked.", ...(slot ? { time: slotLabel(slot) } : {}) };
  },
});

export const assistantStatus = internalQuery({
  args: { keyHash: v.string() },
  returns: v.string(),
  handler: async (ctx, { keyHash }) => {
    const conversation = await ctx.db
      .query("conversations")
      .withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash))
      .unique();
    if (!conversation) return "There is no such request.";
    const row = await ctx.db
      .query("proposals")
      .withIndex("by_conversationId_and_gate_and_status", (q) => q.eq("conversationId", conversation._id).eq("gate", "owner"))
      .order("desc")
      .first();
    if (!row) return (await openDraft(ctx, conversation._id)) ? "Waiting for the visitor to press Send." : "Not sent.";
    const time = row.content.slot_id ? ` ${slotLabel(row.content.slot_id)}.` : "";
    return { pending: "Waiting for Odile. Nothing is booked yet.", released: `Odile said yes.${time}`, declined: "Odile said no.", expired: "It expired with no answer." }[row.status];
  },
});
