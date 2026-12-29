/**
 * The doorstep: everything a visitor's browser can call, with no account. A visitor sees
 * their own conversation and nothing else. Nothing here can book or approve a visit.
 */
import { v } from "convex/values";
import { shortHash } from "../packages/gate/src/index";
import { isDate, slotLabel } from "../shared/diary";
import { internal } from "./_generated/api";
import { env, mutation, query } from "./_generated/server";
import { deskBySlug, hashKey, ownConversation } from "./lib/access";
import { freeFor } from "./lib/diary";
import { approveOnce, decline, propose, recordApproval, refused } from "./lib/gate";
import { limits, SLOW_DOWN } from "./lib/limits";
import { checkFor, openDraft, tell } from "./lib/talk";
import { modelName } from "./lib/model";
import { messageKind, outcome, requestContent } from "./schema";

const WEBSITE = "the website";

/** Whether this door exists, and what answers it. */
export const front = query({
  args: { slug: v.string() },
  returns: v.union(v.null(), v.object({ model: v.union(v.null(), v.string()) })),
  handler: async (ctx, { slug }) => ((await deskBySlug(ctx, slug)) ? { model: modelName(env) } : null),
});

/** The diary from outside: which times are free. Everything else is simply not free. */
export const freeTimes = query({
  args: { slug: v.string(), today: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, { slug, today }) => {
    const desk = isDate(today) ? await deskBySlug(ctx, slug) : null;
    return desk ? (await freeFor(ctx, desk._id, today)).map((slot) => slot.slot_id) : [];
  },
});

/** The visitor's own conversation, live. Without the right key there is nothing to see. */
export const thread = query({
  args: { key: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      thinking: v.boolean(),
      messages: v.array(v.object({ id: v.id("messages"), kind: messageKind, text: v.string(), note: v.optional(v.string()) })),
      draft: v.union(v.null(), v.object({ id: v.id("proposals"), hash: v.string(), content: requestContent, when: v.union(v.null(), v.string()) })),
    }),
  ),
  handler: async (ctx, { key }) => {
    const conversation = await ownConversation(ctx, key);
    if (!conversation) return null;
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversation._id))
      .order("desc")
      .take(60);
    const draft = await openDraft(ctx, conversation._id);
    return {
      thinking: conversation.thinking,
      messages: messages.reverse().map((m) => ({ id: m._id, kind: m.kind, text: m.text, note: m.note })),
      draft: draft && {
        id: draft._id,
        hash: draft.hash,
        content: draft.content,
        when: draft.content.slot_id ? slotLabel(draft.content.slot_id) : null,
      },
    };
  },
});

/** The full body of this visitor's recent model requests, for them to search. */
export const sentToModel = query({
  args: { key: v.string() },
  returns: v.array(v.object({ id: v.id("modelCalls"), model: v.string(), body: v.string() })),
  handler: async (ctx, { key }) => {
    const conversation = await ownConversation(ctx, key);
    if (!conversation) return [];
    const calls = await ctx.db
      .query("modelCalls")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversation._id))
      .order("desc")
      .take(6);
    return calls.map((call) => ({ id: call._id, model: call.model, body: call.body }));
  },
});

/** Ring the bell. The answer arrives in `thread`. */
export const ring = mutation({
  args: { slug: v.string(), key: v.string(), text: v.string(), fooled: v.boolean() },
  returns: outcome,
  handler: async (ctx, { slug, key, text, fooled }) => {
    const words = text.trim();
    if (!words || words.length > 500) return refused("invalid", "Say what you need, in up to 500 characters.");
    const keyHash = await hashKey(key);
    if (!keyHash) return refused("invalid", "This visit has no valid key. Start over and ring again.");
    const desk = await deskBySlug(ctx, slug);
    if (!desk) return refused("not_found", "There is no such door.");

    let conversation = await ownConversation(ctx, key);
    if (conversation && conversation.deskId !== desk._id) return refused("not_found", "That visit belongs to another door.");
    if (conversation?.thinking) return refused("busy", "The desk is still answering your last ring.");
    for (const [name, options] of [["ringPerVisitor", { key: keyHash }], ["ringPerDesk", { key: desk._id }], ["ringOverall", {}]] as const) {
      if (!(await limits.limit(ctx, name, options)).ok) return refused("slow_down", SLOW_DOWN);
    }

    const now = Date.now();
    if (!conversation) {
      const id = await ctx.db.insert("conversations", { deskId: desk._id, keyHash, via: WEBSITE, turn: 0, thinking: false, lastActivityAt: now });
      conversation = (await ctx.db.get("conversations", id))!;
    }
    const turn = conversation.turn + 1;
    await ctx.db.patch("conversations", conversation._id, { turn, thinking: true, lastActivityAt: now, via: WEBSITE });
    await tell(ctx, conversation._id, "visitor", words);
    await ctx.scheduler.runAfter(0, internal.agent.answer, { conversationId: conversation._id, turn, fooled });
    // If the answer never comes, the visitor is told and can ring again.
    await ctx.scheduler.runAfter(90_000, internal.desk.giveUp, { conversationId: conversation._id, turn });
    return { ok: true as const };
  },
});

/** The visitor presses Send on exactly this draft. It reaches the tray, and books nothing. */
export const send = mutation({
  args: { key: v.string(), id: v.id("proposals"), hash: v.string() },
  returns: outcome,
  handler: async (ctx, { key, id, hash }) => {
    const conversation = await ownConversation(ctx, key);
    const row = conversation && (await ctx.db.get("proposals", id));
    if (!row || row.gate !== "visitor") return refused("not_found", "There is no such draft.");
    if (!(await limits.limit(ctx, "visitorPress", { key: conversation._id })).ok) return refused("slow_down", SLOW_DOWN);
    const approval = await approveOnce(row, hash, conversation._id, row.conversationId);
    if (!approval.ok) return approval;

    // The time may have gone, or the tray filled up, while the draft was open.
    const checked = await checkFor(ctx, conversation, row.content);
    if (!checked.ok) {
      await decline(ctx, row);
      await tell(ctx, conversation._id, "refused", checked.reason);
      return refused("rules", checked.reason);
    }
    await recordApproval(ctx, row, approval.receipt, conversation._id);
    const where = { deskId: row.deskId, conversationId: conversation._id };
    const sent = await propose(ctx, "owner", where, { ...checked.request, via: conversation.via });
    const what = checked.request.slot_id ? `A visit on ${slotLabel(checked.request.slot_id)}` : `A ${checked.request.kind}`;
    await tell(ctx, conversation._id, "sent", `${what}. Waiting for her yes. Fingerprint ${shortHash(sent.hash)}.`);
    await ctx.db.patch("conversations", conversation._id, { lastActivityAt: Date.now() });
    return { ok: true as const };
  },
});

export const dontSend = mutation({
  args: { key: v.string(), id: v.id("proposals") },
  returns: outcome,
  handler: async (ctx, { key, id }) => {
    const conversation = await ownConversation(ctx, key);
    const row = conversation && (await ctx.db.get("proposals", id));
    if (!row || row.gate !== "visitor" || row.conversationId !== conversation._id) return refused("not_found", "There is no such draft.");
    const result = await decline(ctx, row);
    if (result.ok) await tell(ctx, conversation._id, "desk", "Nothing was sent. You can change it and ring again.");
    return result;
  },
});
